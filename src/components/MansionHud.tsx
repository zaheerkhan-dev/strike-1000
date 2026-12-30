/**
 * HUD of the mansion map: the marker that says where the action is, dares and
 * event lines, breath, the use key, the Stopwatch, and the death screen.
 */
import { abilities, type TemporalHud } from '../game/systems/temporal';
import { useEffect, useRef, type CSSProperties } from 'react';
import type { GameEngine } from '../game/engine/game-engine';
import type { HudSnapshot, WeaponId } from '../game/types';
import { KNIFE, WEAPON_ORDER, WEAPONS } from '../game/weapons/weapon-specs';

const GUNS = WEAPON_ORDER.filter((id) => id !== KNIFE);
const SHADOW: CSSProperties = { textShadow: '0 1px 5px rgba(0,0,0,0.9)' };

/** One mark in the world, moved every frame without re-rendering React. */
export function Marker({ engine }: { engine: GameEngine }) {
  const root = useRef<HTMLDivElement | null>(null);
  const label = useRef<HTMLSpanElement | null>(null);
  const metres = useRef<HTMLSpanElement | null>(null);
  const arrow = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let raf = 0;
    const tick = (): void => {
      raf = requestAnimationFrame(tick);
      const el = root.current;
      if (!el) return;
      const m = engine.getMarker();
      el.style.opacity = m ? '1' : '0';
      if (!m) return;
      el.style.left = `${m.x * 100}%`;
      el.style.top = `${m.y * 100}%`;
      if (label.current && label.current.textContent !== m.label) label.current.textContent = m.label;
      const far = `${m.metres} m`;
      if (metres.current && metres.current.textContent !== far) metres.current.textContent = far;
      if (arrow.current) arrow.current.style.transform = `rotate(${m.edge === null ? 135 : (m.edge * 180) / Math.PI + 45}deg)`;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [engine]);

  return (
    <div
      ref={root}
      data-testid="marker"
      className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1 transition-opacity duration-200"
      style={{ opacity: 0 }}
    >
      <div className="flex items-baseline gap-1.5 whitespace-nowrap" style={SHADOW}>
        <span ref={label} className="font-heading text-[13px] font-bold text-white" />
        <span ref={metres} className="font-mono-t text-[11px] text-[#d9dee6]" />
      </div>
      {/* A corner turned to point: down at the spot, or off the edge of the screen. */}
      <div
        ref={arrow}
        className="h-[11px] w-[11px] border-r-[3px] border-t-[3px] border-[#ffd166]"
        style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.9))' }}
      />
    </div>
  );
}

function Key({ children }: { children: string }) {
  return <span className="rounded-[3px] bg-[rgba(255,255,255,0.16)] px-1.5 py-[1px] font-mono-t text-[11px] font-semibold text-white">{children}</span>;
}

function MachineStatus({ state: s, compact }: { state: TemporalHud; compact: boolean }) {
  const a = abilities[s.index];
  const selecting = s.mode === 'select';
  const live = s.mode === 'warning' || s.mode === 'active';
  const color = live && !s.friendly ? '#efab85' : '#94dfcb';
  const remaining = Math.ceil(s.seconds);
  const title = live || selecting ? a.name : 'Time machine';
  const side = s.friendly ? (s.ffa ? 'Yours' : 'Allied') : 'Enemy';
  const label = live
    ? `${side} · ${s.friendly ? a.ally : a.enemy} · ${s.mode === 'warning' ? 'in ' : ''}${remaining}s`
    : s.mode === 'waiting'
      ? 'Offline until detonation'
      : s.mode === 'busy'
        ? 'In use'
        : s.mode === 'charging'
          ? `Charging · ${remaining}s`
          : selecting
            ? `${s.ffa ? 'You' : 'Allies'} · ${a.ally}    /    Enemies · ${a.enemy}`
            : compact
              ? 'Tap the clock to operate'
              : 'E  ·  Operate';
  return (
    <div
      className="absolute left-1/2 -translate-x-1/2 rounded-md bg-[#0c1518]/80 px-5 py-2 text-center text-[12px] text-stone-100 backdrop-blur-sm"
      style={{ top: compact ? '21%' : '17%', width: 'max-content', maxWidth: '88vw' }}
    >
      <div className="text-[11px] font-semibold uppercase tracking-[0.17em]" style={{ color }}>
        {title}
        {selecting && (s.index === 2 ? ' · Instant' : ` · ${a.duration}s`)}
      </div>
      <div className="mt-0.5 whitespace-pre-wrap">{label}</div>
      {selecting && (
        <div className="mt-1 text-[11px] text-stone-300">
          {compact
            ? 'Next · Clock to engage · Move to cancel'
            : 'Scroll or ← → to choose   ·   E to engage   ·   Move to cancel'}
        </div>
      )}
      {(live || selecting) && (
        <div className="mt-1.5 h-px bg-white/15">
          <div
            style={{
              background: color,
              height: 1,
              width:
                100 * Math.min(1, s.seconds / (selecting ? 0.8 : s.mode === 'warning' ? 2 : a.duration)) + '%',
            }}
          />
        </div>
      )}
    </div>
  );
}

const USES = { machine: 'Operate', door: 'Open', close: 'Close', zip: 'Zip line', drive: 'Drive', crate: 'Open supply crate' } as const;
const LEDGES = { up: 'Climb', over: 'Jump over' } as const;

export function MansionHud({ snap, engine, compact }: { snap: HudSnapshot; engine: GameEngine; compact: boolean }) {
  const m = snap.mansion;
  if (!m) return null;
  const use = m.prompt;
  const { car, ledge } = m;
  return (
    <>
      {m.underwater && snap.alive && (
        <div
          className="absolute inset-0"
          style={{ background: 'radial-gradient(circle at 50% 42%, rgba(28,132,146,0.34), rgba(5,42,58,0.82) 100%)' }}
        />
      )}
      {!m.temporal && <Marker engine={engine} />}
      {m.temporal && <MachineStatus state={m.temporal} compact={compact} />}

      {/* breath: only when it matters */}
      {m.breath < 1 && snap.alive && (
        <div className={`absolute left-1/2 w-[184px] -translate-x-1/2 text-center ${compact ? 'top-[24%]' : 'bottom-[84px]'}`} role="status">
          <span className="text-[12px] font-semibold text-white" style={SHADOW}>{m.breath > 0 ? 'Breath' : 'Out of air. Swim up!'}</span>
          <div className="hud-bar-track mt-1 h-[7px]">
            <div className="hud-bar-fill" style={{ width: `${m.breath * 100}%`, backgroundColor: m.breath < 0.3 ? '#f05a4a' : '#7fe3ee' }} />
          </div>
        </div>
      )}

      {/* events and rewards: one line at a time */}
      {m.line && !m.temporal && (
        <div role="status" className={`absolute left-1/2 -translate-x-1/2 text-center ${compact ? 'top-[64px]' : 'top-[84px]'}`} style={SHADOW}>
          <div className={`font-heading whitespace-nowrap font-bold leading-tight ${compact ? 'text-[15px]' : 'text-[20px]'}`} style={{ color: m.line.reward ? '#ffd166' : '#ffffff' }}>
            {m.line.title}
          </div>
          <div className="whitespace-nowrap text-[13px] text-[#e2e6ec]">{m.line.detail}</div>
        </div>
      )}

      {/* the current dare, under the radar */}
      {m.dare && snap.alive && (
        <div className={`absolute ${compact ? 'left-[126px] top-[62px] max-w-[190px]' : 'left-4 top-[204px] max-w-[230px]'}`} style={SHADOW}>
          <div className="flex items-baseline gap-2">
            <span className="font-heading text-[13px] font-bold text-[#ffd166]">{m.dare.title}</span>
            <span className="font-mono-t text-[11px] text-[#d9dee6]">{m.dare.seconds}</span>
          </div>
          <div className="text-[12px] leading-snug text-[#eef1f5]">{m.dare.detail}</div>
        </div>
      )}

      {m.camping && snap.alive && (
        <div role="status" className="absolute left-1/2 top-[calc(50%+92px)] -translate-x-1/2 whitespace-nowrap text-[13px] font-semibold" style={{ ...SHADOW, color: m.camping === 'seen' ? '#ff8a76' : '#ffd166' }}>
          {m.camping === 'seen' ? 'Enemies know where you are. Move!' : 'Move soon, or enemies will see you'}
        </div>
      )}

      {/* behind the wheel */}
      {car && snap.alive && (
        <div className={`absolute left-1/2 flex -translate-x-1/2 flex-col items-center gap-2 whitespace-nowrap text-white ${compact ? 'bottom-[12%]' : 'bottom-[40px]'}`} style={SHADOW}>
          <div className="flex items-baseline gap-2">
            <span className={`font-heading font-bold leading-none ${compact ? 'text-[30px]' : 'text-[44px]'}`}>{car.kmh}</span>
            <span className="text-[13px] font-semibold text-[#d9dee6]">km/h</span>
          </div>
          <div className="w-[190px]" role="meter" aria-label="Car health" aria-valuemin={0} aria-valuemax={100} aria-valuenow={car.health}>
            <div className="hud-bar-track h-[6px]">
              <div className="hud-bar-fill" style={{ width: `${car.health}%`, backgroundColor: car.health < 30 ? '#f05a4a' : car.health < 55 ? '#ffd166' : '#ffffff' }} />
            </div>
          </div>
          {car.burning && <span className="text-[14px] font-bold text-[#ff8a76]">On fire. Get out!</span>}
          {/* On a phone these are buttons, in `TouchControls`. */}
          {!compact && (
            <div className="flex items-center gap-4 text-[13px] font-semibold">
              <span className="flex items-center gap-1.5"><Key>E</Key>Get out</span>
              <span className="flex items-center gap-1.5"><Key>Space</Key>Handbrake</span>
              <span className="flex items-center gap-1.5"><Key>V</Key>{car.inside ? 'Outside view' : 'Driver view'}</span>
            </div>
          )}
        </div>
      )}

      {/* what the use key does here, and the Stopwatch when it is on your belt */}
      {snap.alive && !car && !compact && (use || ledge || (m.stopwatch && !m.stopwatch.out)) && (
        <div className={`absolute left-1/2 flex -translate-x-1/2 items-center gap-3 whitespace-nowrap text-[13px] font-semibold text-white bottom-[118px]`} style={SHADOW}>
          {use && <span className="flex items-center gap-1.5"><Key>E</Key>{USES[use]}</span>}
          {ledge && !use && <span className="flex items-center gap-1.5"><Key>Space</Key>{LEDGES[ledge]}</span>}
          {use === 'door' && <span className="flex items-center gap-1.5"><Key>F</Key>Kick in</span>}
          {!m.temporal && m.stopwatch && !m.stopwatch.out && m.stopwatch.bolts > 0 && use !== 'door' && (
            <span className="flex items-center gap-1.5"><Key>F</Key>Stopwatch ({m.stopwatch.bolts})</span>
          )}
        </div>
      )}
    </>
  );
}

/** Who got you, and the gun to come back with. */
export function DeathScreen({ snap, engine, compact }: { snap: HudSnapshot; engine: GameEngine; compact: boolean }) {
  const d = snap.death;
  if (snap.alive || snap.roundState !== 'LIVE') return null;
  const waiting = snap.respawnIn < 900;
  if (!waiting && snap.watching) {
    return (
      <div className="absolute inset-x-0 bottom-[14%] z-[14] flex flex-col items-center gap-1 text-center" style={SHADOW}>
        {d && <span className="text-[13px] text-[#e2e6ec]">{d.killer === 'YOURSELF' ? 'You took yourself out' : `${d.killer} got you with ${d.weapon}`}</span>}
        <span className="font-heading text-xl font-bold text-white">Watching {snap.watching}</span>
        <button type="button" onClick={() => engine.watchNext()} className="pointer-events-auto min-h-[40px] px-3 text-[13px] font-semibold text-[#ffd166]">
          {compact ? 'Next teammate' : 'Click or Space for the next teammate'}
        </button>
      </div>
    );
  }
  return (
    <div className="absolute inset-0 z-[14] flex flex-col items-center justify-center gap-4 bg-[rgba(6,8,12,0.5)]">
      {d && (
        <div className="text-center">
          <div className="font-heading text-2xl font-bold text-white sm:text-3xl">
            {d.killer === 'YOURSELF' ? 'You took yourself out' : `${d.killer} got you`}
          </div>
          <div className="mt-1 text-[14px] text-[#dfe4ea]">
            {d.health === null ? d.weapon : d.health > 0 ? `${d.weapon}, with ${d.health} health left` : `${d.weapon}. They died too.`}
          </div>
        </div>
      )}
      {waiting ? (
        <>
          <div className="flex gap-1.5" style={{ opacity: d?.ready ? 1 : 0.35, transition: 'opacity 150ms' }}>
            {GUNS.filter((id) => snap.unlockedWeapons.includes(id)).map((id) => {
              const on = d?.nextWeapon === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => engine.pickNextWeapon(id)}
                  className={`pointer-events-auto flex min-h-[48px] flex-col items-center justify-center rounded-[5px] border ${compact ? 'min-w-[56px] px-2' : 'min-w-[84px] px-3'}`}
                  style={{ borderColor: on ? '#ffd166' : 'rgba(255,255,255,0.2)', background: on ? 'rgba(255,209,102,0.18)' : 'rgba(9,12,17,0.7)' }}
                >
                  <span className="font-heading text-[13px] font-bold text-white">{WEAPONS[id].short}</span>
                  {!compact && <span className="font-mono-t text-[11px] text-[#cbd2db]">{WEAPONS[id].slot}</span>}
                </button>
              );
            })}
          </div>
          <div className="text-[14px] font-semibold text-[#ffd166]">Back in {Math.max(1, Math.ceil(snap.respawnIn))}</div>
        </>
      ) : (
        <div className="text-[14px] font-semibold text-[#ffd166]">Waiting for the next round</div>
      )}
    </div>
  );
}
