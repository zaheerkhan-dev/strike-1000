/**
 * Thumb controls: one stick, one arc of buttons, gun slots along the bottom.
 *
 * Pictures only. Every button carries its name for screen readers, never on the
 * glass. Buttons for doors, cars and crates live here too, because the layer that
 * turns drags into aiming covers the screen, and only what lies above it in this
 * component can be pressed.
 */
import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bomb,
  CableCar,
  Car,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleParking,
  Cloud,
  Compass,
  Crosshair,
  DoorClosed,
  DoorOpen,
  Flame,
  Footprints,
  LogOut,
  PackageOpen,
  Pause,
  SwitchCamera,
  Timer,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type { GameEngine } from '../game/engine/game-engine';
import type { GrenadeKind, MatchSettings, TouchState, WeaponId } from '../game/types';
import { BladeIcon, BulletIcon, CrouchIcon, GunIcon, JumpIcon, KickIcon, ReloadIcon, RunIcon, type IconProps } from './TouchIcons';
import { KNIFE, WEAPON_ORDER, WEAPONS } from '../game/weapons/weapon-specs';
import { readStick } from '../game/input/touch-input';
import { gyro } from '../game/input/gyro';
import { actionMeta, type GlyphKey } from '../game/input/touch-actions';
import { FIRE_DRAG_SLOP, TOUCH_TAP_SLOP } from '../game/constants';
import {
  STICK_BASE,
  USE_SIZE,
  USE_SPOT,
  padSize,
  screenScale,
  type TouchActionId,
  type TouchButtonDef,
  type TouchLayout,
} from '../game/input/touch-layout';

type Icon = ComponentType<IconProps>;

const GUNS: WeaponId[] = WEAPON_ORDER.filter((id) => id !== KNIFE);
const NADES: Record<GrenadeKind, { icon: Icon; name: string }> = {
  he: { icon: Bomb, name: 'Frag grenade' },
  flash: { icon: Zap, name: 'Stun grenade' },
  smoke: { icon: Cloud, name: 'Smoke grenade' },
  fire: { icon: Flame, name: 'Fire bomb' },
};
const USES: Record<NonNullable<TouchState['use']>, { icon: Icon; name: string }> = {
  door: { icon: DoorOpen, name: 'Open the door' },
  close: { icon: DoorClosed, name: 'Close the door' },
  zip: { icon: CableCar, name: 'Take the zip line' },
  drive: { icon: Car, name: 'Drive' },
  machine: { icon: Timer, name: 'Operate the time machine' },
  crate: { icon: PackageOpen, name: 'Open the supply crate' },
};

export const GLYPHS: Record<GlyphKey, Icon> = {
  bullet: BulletIcon,
  crosshair: Crosshair,
  jump: JumpIcon,
  crouch: CrouchIcon,
  reload: ReloadIcon,
  volumeX: VolumeX,
  footprints: Footprints,
  compass: Compass,
  pause: Pause,
  grid: Crosshair,
  flame: Bomb,
  knife: BladeIcon,
};

/** `left/top` percentages of the safe frame, centred on the anchor point. */
export function anchorStyle(x: number, y: number): React.CSSProperties {
  return { left: `${x * 100}%`, top: `${y * 100}%`, transform: 'translate(-50%,-50%)' };
}

/* --------------------------------------------------------------- buttons */
interface PadProps {
  id: string;
  x: number;
  y: number;
  size: number;
  icon: Icon;
  /** For screen readers. Nothing is written on the button. */
  name: string;
  tone?: string;
  opacity?: number;
  active?: boolean;
  /** Asks to be pressed. */
  urgent?: boolean;
  /** A small number in the corner. */
  count?: number | string;
  onDown?: () => void;
  onUp?: () => void;
  onTap?: () => void;
  /** Fired once the thumb has slid past the drag slop — used for fire-drag aim. */
  onDrag?: (dx: number, dy: number) => void;
}

function Pad({ id, x, y, size, icon: Glyph, name, tone = 'default', opacity = 1, active = false, urgent = false, count, onDown, onUp, onTap, onDrag }: PadProps) {
  const [held, setHeld] = useState(false);
  const pointer = useRef(-1);
  const last = useRef({ x: 0, y: 0 });
  const travel = useRef(0);
  const release = useRef(onUp);
  release.current = onUp;

  // A button that goes away under a thumb must not stay pressed.
  useEffect(() => () => {
    if (pointer.current !== -1) release.current?.();
  }, []);

  const letGo = (e: React.PointerEvent): boolean => {
    if (e.pointerId !== pointer.current) return false;
    pointer.current = -1;
    setHeld(false);
    onUp?.();
    return true;
  };

  return (
    <button
      type="button"
      aria-label={name}
      data-urgent={urgent}
      data-held={held}
      data-active={active}
      data-tone={tone}
      data-action={id}
      className="touch-pad absolute select-none"
      style={{ ...anchorStyle(x, y), width: size, height: size, opacity, pointerEvents: 'auto', touchAction: 'none' }}
      onPointerDown={(e) => {
        // The first finger on the glass while we think one is down: its lift got lost, so start afresh.
        if (pointer.current !== -1 && !e.isPrimary) return;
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
        e.stopPropagation();
        /* Only a press that stayed put counts as a tap — sliding a thumb across
           a pad on the way to another must not trigger it. */
        if (letGo(e) && travel.current <= TOUCH_TAP_SLOP) onTap?.();
      }}
      onPointerCancel={letGo}
      onLostPointerCapture={letGo}
      onContextMenu={(e) => e.preventDefault()}
    >
      <Glyph size={Math.round(size * 0.5)} />
      {count !== undefined && <span className="touch-pad-count">{count}</span>}
    </button>
  );
}

/* ------------------------------------------------------------- gun slots */
/** Two guns and the knife. Tap one to take it; tap the gun you hold to see all of them. */
function GunSlots({ def, engine, ts, scale, allWeapons, startWeapon }: {
  def: TouchButtonDef;
  engine: GameEngine;
  ts: TouchState;
  scale: number;
  allWeapons: boolean;
  startWeapon: WeaponId;
}) {
  const [open, setOpen] = useState(false);
  /** Guns keep their slot when you swap, so the same place is always the same gun. */
  const slots = useRef<(WeaponId | null)[]>([ts.gun, ts.other]);
  const [a, b] = slots.current;
  if (ts.gun !== a && ts.gun !== b) slots.current = ts.other !== null && ts.other === a ? [a, ts.gun] : [ts.gun, ts.other];
  else if (ts.gun === a && b !== ts.other) slots.current = [a, ts.other];
  else if (ts.gun === b && a !== ts.other) slots.current = [ts.other ?? b, ts.other === null ? null : b];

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
  const busy = ts.activeGrenade !== null;
  const knife = ts.weapon === KNIFE;
  return (
    <div
      className="absolute flex flex-col items-center"
      style={{ ...anchorStyle(def.x, def.y), transform: `translate(-50%,-50%) scale(${def.size * scale})`, opacity: def.opacity, pointerEvents: 'auto' }}
    >
      {open && (
        <div className="touch-rack absolute bottom-full mb-2">
          {GUNS.map((id) => (
            <button
              key={id}
              type="button"
              disabled={!(allWeapons || ts.weapon === id || id === startWeapon)}
              data-active={ts.weapon === id && !busy}
              aria-label={WEAPONS[id].name}
              className="touch-slot select-none"
              {...press(() => {
                engine.touchSelectWeapon(id);
                setOpen(false);
              })}
            >
              <GunIcon id={id} width={48} />
            </button>
          ))}
        </div>
      )}
      <div className="touch-rack">
        {slots.current.map((id, i) => {
          if (id === null) return null;
          const on = ts.weapon === id && !busy;
          return (
            <button
              key={i}
              type="button"
              className="touch-slot select-none"
              data-active={on}
              aria-label={on ? `${WEAPONS[id].name}, ${ts.mag} rounds. Tap for all guns` : WEAPONS[id].name}
              {...press(() => {
                if (on) setOpen((v) => !v);
                else {
                  setOpen(false);
                  engine.touchSelectWeapon(id);
                }
              })}
            >
              <GunIcon id={id} width={on ? 50 : 46} />
              {on && (
                <span className="touch-ammo" data-low={ts.mag <= Math.ceil(WEAPONS[id].mag * 0.2)}>
                  {ts.mag}
                  <small>/{ts.reserve}</small>
                </span>
              )}
              {on && ts.reloading && <i className="touch-reload" style={{ animationDuration: `${Math.max(0.1, ts.reloadTime)}s` }} />}
            </button>
          );
        })}
        <button type="button" className="touch-slot touch-slot-small select-none" data-active={knife && !busy} aria-label="Knife" {...press(() => engine.touchKnife())}>
          <BladeIcon size={26} />
        </button>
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
const same = (a: TouchState, b: TouchState): boolean => {
  for (const k of Object.keys(b) as (keyof TouchState)[]) if (k !== 'grenades' && a[k] !== b[k]) return false;
  const g = a.grenades;
  const h = b.grenades;
  return g.he === h.he && g.flash === h.flash && g.smoke === h.smoke && g.fire === h.fire;
};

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
  const knobRef = useRef<HTMLDivElement | null>(null);
  const joyPointer = useRef<number | null>(null);
  const joyCentre = useRef({ x: 0, y: 0, r: 1 });
  /** Where the thumb is, so that it still counts when you come back to life. */
  const joyThumb = useRef({ x: 0, y: 0 });
  /** Thumb pushed up to the runner: let go now and you keep running. */
  const runReady = useRef(false);
  const [running, setRunning] = useState(false);
  const scale = useScreenScale();

  const lookPointer = useRef<number | null>(null);
  const lookLast = useRef({ x: 0, y: 0 });

  const crouchRef = useRef(false);
  const wheel = useRef({ gas: 0, steer: 0 });
  const [ts, setTs] = useState<TouchState>(() => {
    const s = engine.getTouchState();
    return { ...s, grenades: { ...s.grenades } };
  });

  const stickPx = STICK_BASE * layout.stick.size * scale;
  const stickOnRight = layout.stick.x > 0.5;
  const floating = settings.stickMode === 'floating';

  /* low-rate, dirty-checked readout so the overlay never re-renders per frame */
  useEffect(() => {
    const id = window.setInterval(() => {
      const s = engine.getTouchState();
      crouchRef.current = s.crouching;
      setTs((prev) => (same(prev, s) ? prev : { ...s, grenades: { ...s.grenades } }));
    }, 100);
    return () => window.clearInterval(id);
  }, [engine]);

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
      engine.setTouchCrouch(v);
    },
    [engine],
  );

  /* ------------------------------------------------------------- joystick */
  const showRun = useCallback((state: 'off' | 'near' | 'on'): void => {
    if (stickRef.current) stickRef.current.dataset.run = state;
  }, []);

  /** Put the stick back where it lives, or under the thumb. */
  const placeStick = useCallback((at: { x: number; y: number } | null) => {
    const base = stickRef.current;
    const root = rootRef.current;
    if (!base || !root) return;
    const r = root.getBoundingClientRect();
    // Never half off the screen, however close to the edge the thumb lands.
    const half = stickPx / 2;
    const inside = (v: number, size: number): number => Math.max(half, Math.min(size - half, v));
    base.style.left = at ? `${inside(at.x - r.left, r.width)}px` : `${layout.stick.x * 100}%`;
    base.style.top = at ? `${inside(at.y - r.top, r.height)}px` : `${layout.stick.y * 100}%`;
    base.dataset.held = String(at !== null);
  }, [layout.stick.x, layout.stick.y, stickPx]);

  const dropStick = useCallback(() => {
    joyPointer.current = null;
    runReady.current = false;
    if (knobRef.current) knobRef.current.style.transform = 'translate(0px, 0px)';
    placeStick(null);
  }, [placeStick]);

  const dropRef = useRef(dropStick);
  dropRef.current = dropStick;
  // Getting in or out of a car ends whatever the left thumb was doing.
  useEffect(() => {
    dropRef.current();
    wheel.current = { gas: 0, steer: 0 };
    engine.clearTouchMove();
  }, [ts.driving, engine]);

  const moveStick = (clientX: number, clientY: number): void => {
    joyThumb.current = { x: clientX, y: clientY };
    const c = joyCentre.current;
    const dx = clientX - c.x;
    const dy = clientY - c.y;
    // Up to where the runner stands, above the ring.
    runReady.current = -dy > c.r * 1.75 && Math.abs(dx) < -dy * 0.7;
    showRun(runReady.current ? 'on' : -dy > c.r * 0.85 ? 'near' : 'off');
    const v = readStick(dx, dy, c.r);
    // screen-space +y points down; forward is -y
    engine.setTouchMove(v.x, -v.y);
    // The knob stays under the thumb, whatever speed that comes to.
    const far = Math.hypot(dx, dy);
    const k = far > c.r ? c.r / far : 1;
    if (knobRef.current) knobRef.current.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
  };

  // Dying does not lift the thumb. Whoever keeps it down walks on the moment they are back.
  const moveRef = useRef(moveStick);
  moveRef.current = moveStick;
  useEffect(() => {
    setRunning(false);
    setCrouchState(false);
    if (joyPointer.current !== null) moveRef.current(joyThumb.current.x, joyThumb.current.y);
    else {
      engine.clearTouchMove();
      showRun('off');
    }
  }, [ts.alive, engine, setCrouchState, showRun]);

  const onStickDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (joyPointer.current !== null && !e.isPrimary) return;
    e.preventDefault();
    e.stopPropagation();
    joyPointer.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* capture unsupported */
    }
    setRunning(false);
    const r = stickPx * 0.42;
    const root = rootRef.current?.getBoundingClientRect();
    if (floating || !root) {
      // The place the thumb lands on becomes the middle, so touching down never makes you take a step.
      joyCentre.current = { x: e.clientX, y: e.clientY, r };
      placeStick(joyCentre.current);
    } else {
      joyCentre.current = { x: root.left + root.width * layout.stick.x, y: root.top + root.height * layout.stick.y, r };
      if (stickRef.current) stickRef.current.dataset.held = 'true';
    }
    moveStick(e.clientX, e.clientY);
  };

  const onStickMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.pointerId !== joyPointer.current) return;
    e.preventDefault();
    moveStick(e.clientX, e.clientY);
  };

  const onStickUp = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.pointerId !== joyPointer.current) return;
    const keep = runReady.current;
    dropStick();
    if (keep) engine.setTouchMove(0, 1);
    else engine.clearTouchMove();
    setRunning(keep);
    showRun(keep ? 'on' : 'off');
  };

  const steer = (part: Partial<{ gas: number; steer: number }>): void => {
    Object.assign(wheel.current, part);
    engine.setTouchMove(wheel.current.steer, wheel.current.gas);
  };

  /* ------------------------------------------------------------------ look */
  const onLookDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (lookPointer.current !== null && !e.isPrimary) return;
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
  const drag = (dx: number, dy: number): void => engine.addTouchLook(dx, dy);
  const gyroOn = settings.gyro !== 'off';
  const nade = ts.activeGrenade;
  const knife = ts.weapon === KNIFE && !nade;
  const nades = ts.grenades.he + ts.grenades.flash + ts.grenades.smoke + ts.grenades.fire;
  const nextNade = (['he', 'flash', 'smoke', 'fire'] as const).find((k) => ts.grenades[k] > 0) ?? 'he';

  /** What a button does with this in your hands; null when it has nothing to do. */
  const actionFor = (id: TouchActionId): (Omit<PadProps, 'id' | 'x' | 'y' | 'size' | 'icon' | 'name'> & { icon?: Icon; name?: string }) | null => {
    switch (id) {
      case 'pause':
        return { onTap: onPause };
      case 'gyroRecenter':
        return gyroOn ? { onTap: () => gyro.recenter() } : null;
      default:
        if (!ts.alive || ts.driving) return null;
    }
    switch (id) {
      case 'fire':
      case 'fireLeft':
        return {
          icon: nade ? NADES[nade].icon : knife ? BladeIcon : BulletIcon,
          name: nade ? 'Throw' : knife ? 'Slash' : 'Fire',
          onDown: () => engine.touchFireDown(),
          onUp: () => engine.touchFireUp(),
          onDrag: settings.fireDragAim ? drag : undefined,
        };
      case 'zoom':
        return { active: ts.scoped > 0, name: nade ? 'Throw softly' : knife ? 'Stab' : 'Aim', onDown: () => engine.touchZoomDown(), onUp: () => engine.touchZoomUp() };
      case 'crouch':
        return settings.crouchMode === 'hold'
          ? { active: ts.crouching, onDown: () => setCrouchState(true), onUp: () => setCrouchState(false) }
          : { active: ts.crouching, onDown: () => setCrouchState(!crouchRef.current) };
      case 'walk':
        return { active: ts.walking, onDown: () => engine.setTouchWalk(true), onUp: () => engine.setTouchWalk(false) };
      case 'jump':
        return { active: ts.ledge, name: ts.ledge ? 'Climb' : 'Jump', onDown: () => engine.touchJump() };
      case 'reload':
        return knife || nade ? null : {
          active: ts.reloading,
          urgent: ts.mag <= Math.ceil(WEAPONS[ts.weapon].mag * 0.2) && ts.reserve > 0 && !ts.reloading,
          onDown: () => engine.touchReload(),
        };
      case 'lastWeapon':
        return { active: knife, onDown: () => engine.touchKnife() };
      case 'suppressor':
        return ts.weapon === 2 && !nade ? { active: ts.silenced, onTap: () => engine.touchToggleSuppressor() } : null;
      case 'grenade':
        if (ts.priming) return { icon: X, name: 'Cancel throw', active: true, onDown: () => engine.cancelGrenade() };
        return nades === 0 ? null : {
          icon: NADES[nade ?? nextNade].icon,
          name: nade ? `${NADES[nade].name}. Tap for the next kind` : 'Grenades',
          active: nade !== null,
          count: nade ? ts.grenades[nade] : nades,
          onDown: () => engine.touchCycleGrenade(),
        };
      default:
        return null;
    }
  };

  /** On the side of the aiming thumb, whichever that is. */
  const side = (x: number): number => (stickOnRight ? 1 - x : x);
  const spot = (n: 0 | 1) => ({ x: side(USE_SPOT[n].x), y: USE_SPOT[n].y, size: Math.round(USE_SIZE * scale) });
  const big = Math.round(74 * scale);

  const here: ReactNode = ts.alive && !ts.driving && (
    <>
      {ts.use && <Pad key={`use-${ts.use}`} id="use" {...spot(0)} tone="use" icon={USES[ts.use].icon} name={USES[ts.use].name} onDown={() => engine.useThing()} onDrag={drag} />}
      {ts.use === 'door' && <Pad id="kick" {...spot(1)} tone="use" icon={KickIcon} name="Kick the door in" onDown={() => engine.kickOrStopwatch()} onDrag={drag} />}
      {ts.use === 'machine' && <Pad id="kick" {...spot(1)} tone="use" icon={ChevronRight} name="Next ability" count="Next" onDown={() => engine.turnDial(1)} onDrag={drag} />}
      {ts.use !== 'machine' && ts.use !== 'door' && ts.watch > 0 && <Pad id="stopwatch" {...spot(1)} tone="use" icon={Timer} name="Stopwatch" count={ts.watch} onDown={() => engine.toggleStopwatch()} onDrag={drag} />}
    </>
  );

  const car: ReactNode = ts.alive && ts.driving && (
    <>
      <Pad id="gas" x={side(0.1)} y={0.52} size={big} icon={ArrowUp} name="Drive forward" onDown={() => steer({ gas: 1 })} onUp={() => steer({ gas: 0 })} />
      <Pad id="brake" x={side(0.1)} y={0.8} size={big} icon={ArrowDown} name="Brake and reverse" onDown={() => steer({ gas: -1 })} onUp={() => steer({ gas: 0 })} />
      <Pad id="handbrake" x={side(0.215)} y={0.82} size={Math.round(56 * scale)} icon={CircleParking} name="Handbrake" onDown={() => setCrouchState(true)} onUp={() => setCrouchState(false)} />
      <Pad id="left" x={side(stickOnRight ? 0.94 : 0.81)} y={0.72} size={big} icon={ArrowLeft} name="Steer left" onDown={() => steer({ steer: -1 })} onUp={() => steer({ steer: 0 })} />
      <Pad id="right" x={side(stickOnRight ? 0.81 : 0.94)} y={0.72} size={big} icon={ArrowRight} name="Steer right" onDown={() => steer({ steer: 1 })} onUp={() => steer({ steer: 0 })} />
      <Pad id="exit" x={side(0.95)} y={0.38} size={Math.round(56 * scale)} tone="use" icon={LogOut} name="Get out" onDown={() => engine.useThing()} />
      <Pad id="view" x={side(0.86)} y={0.38} size={Math.round(48 * scale)} icon={SwitchCamera} name="Change the view" active={ts.inside} onDown={() => engine.toggleCarView()} />
    </>
  );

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

      {/* Joystick. It stays through death: a touch belongs to whatever it first landed on, so a
          thumb put down before a new stick appears would do nothing until it was lifted. */}
      {!ts.driving && (
        <>
          <div
            data-testid="stick-zone"
            className="absolute"
            style={{
              ...(floating
                ? { left: stickOnRight ? '60%' : 0, top: '36%', width: '40%', height: '64%' }
                : { ...anchorStyle(layout.stick.x, layout.stick.y), width: stickPx * 1.15, height: stickPx * 1.15 }),
              pointerEvents: 'auto',
              touchAction: 'none',
            }}
            onPointerDown={onStickDown}
            onPointerMove={onStickMove}
            onPointerUp={onStickUp}
            onPointerCancel={onStickUp}
            onLostPointerCapture={onStickUp}
          />
          <div
            ref={stickRef}
            data-testid="stick"
            data-run="off"
            data-held="false"
            className="joystick absolute"
            style={{ ...anchorStyle(layout.stick.x, layout.stick.y), width: stickPx, height: stickPx }}
          >
            <Stick knob={knobRef} size={stickPx} running={running} />
          </div>
        </>
      )}

      <TargetPlate engine={engine} />

      {/* ----------------------------------------------------- action pads */}
      {layout.buttons.map((def) => {
        if (!def.visible) return null;
        if (def.id === 'weaponStrip') {
          return ts.alive && !ts.driving && (
            <GunSlots key={def.id} def={def} engine={engine} ts={ts} scale={scale} allWeapons={settings.allWeapons} startWeapon={settings.startWeapon} />
          );
        }
        const act = actionFor(def.id);
        if (!act) return null;
        const meta = actionMeta(def.id);
        /* Every button by the aiming thumb can also be dragged to look, so a press never costs you your aim. */
        const aims = def.id !== 'pause' && def.id !== 'gyroRecenter' && def.x > 0.5 !== stickOnRight;
        return (
          <Pad
            key={def.id}
            id={def.id}
            x={def.x}
            y={def.y}
            size={padSize(def.id, def, scale)}
            opacity={def.opacity}
            tone={meta.tone}
            onDrag={aims ? drag : undefined}
            {...act}
            icon={act.icon ?? GLYPHS[meta.glyph]}
            name={act.name ?? meta.label.toLowerCase()}
          />
        );
      })}
      {here}
      {car}
    </div>
  );
}

/** The stick itself: a ring with four marks, a knob, and the runner above it. */
export function Stick({ knob, size, running = false }: { knob?: React.Ref<HTMLDivElement>; size: number; running?: boolean }) {
  const mark = Math.round(size * 0.14);
  return (
    <div className="joystick-base">
      <span className="joystick-runner" data-on={running}><RunIcon size={Math.round(size * 0.2)} /></span>
      <ChevronUp size={mark} className="joystick-mark" style={{ top: '4%', left: '50%', translate: '-50% 0' }} />
      <ChevronDown size={mark} className="joystick-mark" style={{ bottom: '4%', left: '50%', translate: '-50% 0' }} />
      <ChevronLeft size={mark} className="joystick-mark" style={{ left: '4%', top: '50%', translate: '0 -50%' }} />
      <ChevronRight size={mark} className="joystick-mark" style={{ right: '4%', top: '50%', translate: '0 -50%' }} />
      <div ref={knob} className="joystick-knob" />
    </div>
  );
}
