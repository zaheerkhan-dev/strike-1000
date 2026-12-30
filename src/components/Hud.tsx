import { useEffect, useRef, useState } from 'react';
import { Crosshair, Heart, Shield } from 'lucide-react';
import type { GameEngine } from '../game/engine/game-engine';
import type { GrenadeKind, HudSnapshot } from '../game/types';
import { DeathScreen, MansionHud } from './MansionHud';
import { Radar } from './Radar';
import { KNIFE, WEAPON_ORDER, WEAPONS } from '../game/weapons/weapon-specs';
import { KnifeIcon } from './KnifeIcon';
import { BASE_FOV, TOUCH_TAP_SLOP } from '../game/constants';
import { MAP_META } from '../game/map/active-map';
import { ShotgunIcon } from './ShotgunIcon';

const WEAPON_KEYS = WEAPON_ORDER;
const AWP_ZOOM_LABELS = WEAPONS[5].zoomFovs.map((fov) => `${Math.round(BASE_FOV / fov)}× ZOOM`);

const GRENADE_SLOTS: {
  kind: GrenadeKind;
  keyNum: string;
  label: string;
  fullName: string;
  color: string;
}[] = [
  { kind: 'he', keyNum: '7', label: 'HE', fullName: 'M67 FRAG', color: '#f59e0b' },
  { kind: 'flash', keyNum: '8', label: 'STUN', fullName: 'M84 STUN', color: '#7dd3fc' },
  { kind: 'smoke', keyNum: '9', label: 'SMOKE', fullName: 'M18 SMOKE', color: '#cbd5e1' },
  { kind: 'fire', keyNum: 'B', label: 'FIRE', fullName: 'FIRE BOMB', color: '#ff7a3d' },
];

function fmtTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

const hudRate = (compact: boolean) => compact ? 8 : 12;

function GrenadeReticle({ snap, compact }: { snap: HudSnapshot; compact: boolean }) {
  const size = compact ? 52 : 68;
  if (snap.grenadeThrowing && snap.grenadeFuse === null) return null;
  return (
    <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
      <svg width={size} height={size} viewBox="0 0 64 64" className="block overflow-visible" fill="none">
        {snap.grenadeFuse !== null && (
          <g transform="rotate(-90 32 32)" strokeWidth="4">
            <circle cx="32" cy="32" r="29" stroke="#0009" strokeWidth="6" />
            <circle cx="32" cy="32" r="29" stroke="#ffffff50" />
            <circle
              cx="32" cy="32" r="29" pathLength="1" strokeDasharray="1"
              strokeDashoffset={1 - snap.grenadeFuseProgress}
              stroke={snap.grenadeFuse <= 1 ? '#ff5145' : '#ffbd52'}
              style={{ transition: `stroke-dashoffset ${1000 / hudRate(compact)}ms linear` }}
            />
          </g>
        )}
      </svg>
      <div className="absolute bottom-full left-1/2 mb-1 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded bg-black/70 px-2 py-1 font-heading text-[11px] font-bold tracking-wider text-white">
        {snap.grenadeFuse !== null ? (
          <span className={snap.grenadeFuse <= 1 ? 'text-red-400' : 'text-[#ffbd52]'}>
            {(Math.ceil(snap.grenadeFuse * 10) / 10).toFixed(1)}s
          </span>
        ) : snap.grenadePriming ? 'PRIMING' : (
          <span>HOLD {compact ? 'FIRE' : 'LMB'} · {snap.activeGrenade === 'fire' ? 'LIGHT RAG' : 'PULL THE PIN'}</span>
        )}
        {snap.grenadePriming && (
          <span className="border-l border-white/30 pl-2">
            {compact ? '✕' : snap.grenadePrimeMode === 'under' ? 'LMB' : 'RMB'} CANCEL
          </span>
        )}
      </div>
    </div>
  );
}

export function Hud({ engine, compact = false }: { engine: GameEngine; compact?: boolean }) {
  const [snap, setSnap] = useState<HudSnapshot>(() => engine.getSnapshot(false));
  const [showBoard, setShowBoard] = useState(false);
  const showBoardRef = useRef(false);
  /** Where the radar tap started — a drag must not open the scoreboard. */
  const radarTap = useRef({ x: 0, y: 0 });

  useEffect(() => {
    showBoardRef.current = showBoard;
    if (showBoard) setSnap(engine.getSnapshot(true));
  }, [showBoard, engine]);

  useEffect(() => {
    let wasPaused = engine.isPaused();
    let lastPausedSync = performance.now();
    const id = window.setInterval(() => {
      if (document.hidden) return;
      const isPaused = engine.isPaused();
      if (isPaused) {
        const now = performance.now();
        // Sync once on pause entry, then at a quiet 2 Hz cadence so Pause-menu toggles stay live without 12 Hz churn.
        if (wasPaused && now - lastPausedSync < 500) return;
        lastPausedSync = now;
      }
      wasPaused = isPaused;
      setSnap(engine.getSnapshot(showBoardRef.current));
    }, 1000 / hudRate(compact));
    return () => window.clearInterval(id);
  }, [engine, compact]);

  useEffect(() => {
    const down = (e: KeyboardEvent): void => {
      if (e.code === 'Tab') {
        e.preventDefault();
        if (engine.isPaused()) return;
        setShowBoard(true);
      }
    };
    const up = (e: KeyboardEvent): void => {
      if (e.code === 'Tab') {
        e.preventDefault();
        setShowBoard(false);
      }
    };
    const clearBoard = (): void => setShowBoard(false);
    const onVisibility = (): void => {
      if (document.hidden) setShowBoard(false);
      else setSnap(engine.getSnapshot(showBoardRef.current));
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', clearBoard);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', clearBoard);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [engine]);

  // Pixels per radian: a phone is lower, but its view is much closer in.
  const gap = snap.activeGrenade ? 6 : Math.max(4, Math.min(46, 4 + snap.spread * (compact ? 470 : 620)));
  const sniperScoped = snap.weapon === 5 && snap.scoped > 0;
  const rifleAds = snap.weapon !== 5 && snap.scoped > 0;
  const lowHp = snap.health <= 35;
  const hpPct = Math.max(0, Math.min(100, snap.health));
  const armorPct = Math.max(0, Math.min(100, snap.armor));
  const hpBarColor = hpPct <= 30 ? '#f05a4a' : hpPct <= 55 ? '#f5a623' : '#f4f6f8';
  const radarSize = compact ? 96 : 148;
  const isFfa = snap.mode === 'FFA';

  const roundLabel =
    snap.roundState === 'MATCH_OVER'
      ? 'FINAL'
      : snap.mode === 'ELIMINATION'
        ? snap.roundState === 'ROUND_OVER'
          ? 'NEXT ROUND'
          : `${compact ? `R${snap.round}` : `ROUND ${snap.round}`} · TO ${snap.roundLimit}`
        : compact
          ? `TO ${snap.scoreLimit}`
          : `${snap.mode} · TO ${snap.scoreLimit}`;
  const roundClock =
    snap.roundState === 'LIVE'
      ? fmtTime(snap.roundTime)
      : snap.roundState === 'ROUND_OVER'
        ? `${Math.max(1, Math.ceil(snap.roundOverIn))}`
        : '—';
  const clockLow = snap.roundState === 'LIVE' && snap.roundTime <= 10;

  const activeGrenadeMeta = snap.activeGrenade
    ? GRENADE_SLOTS.find((g) => g.kind === snap.activeGrenade) ?? null
    : null;
  const pickupMeta =
    snap.grenadePickupT > 0 && snap.grenadePickupKind
      ? GRENADE_SLOTS.find((g) => g.kind === snap.grenadePickupKind) ?? null
      : null;

  const curSpec = WEAPONS[snap.weapon];
  // The Stopwatch borrows the ammo area whatever is in your other hand.
  const knifeOut = snap.weapon === KNIFE && !activeGrenadeMeta && snap.weaponName === curSpec.name;
  const magFrac = activeGrenadeMeta
    ? Math.min(1, snap.grenades[activeGrenadeMeta.kind] / 2)
    : Math.max(0, Math.min(1, snap.mag / Math.max(1, curSpec.mag)));

  /* ------------------------------------------------------------- blocks */
  const radarBlock = (
    <button
      type="button"
      className="hud-plate relative block overflow-hidden p-1 text-left"
      onPointerDown={
        compact
          ? (e) => {
              radarTap.current.x = e.clientX;
              radarTap.current.y = e.clientY;
            }
          : undefined
      }
      onPointerUp={
        compact
          ? (e) => {
              const d = Math.hypot(e.clientX - radarTap.current.x, e.clientY - radarTap.current.y);
              if (d <= TOUCH_TAP_SLOP) setShowBoard((v) => !v);
            }
          : undefined
      }
      aria-label={compact ? 'toggle scoreboard' : undefined}
      style={compact ? { pointerEvents: 'auto', touchAction: 'none' } : undefined}
    >
      <div
        className="relative overflow-hidden rounded-[3px] border border-[rgba(255,255,255,0.08)]"
        style={{ width: radarSize, height: radarSize }}
      >
        {snap.mansion?.powerCut ? (
          <div className="flex h-full items-center justify-center bg-[#07090c] text-center text-[11px] font-semibold text-[#8b95a3]">No power</div>
        ) : (
          <Radar blips={snap.radar} ffa={isFfa} alarm={snap.story?.seconds != null} drop={snap.mansion?.drop} />
        )}
        <span className="pointer-events-none absolute left-1/2 top-0.5 -translate-x-1/2 font-mono-t text-[8px] font-bold text-[rgba(244,246,248,0.68)]">
          N
        </span>
      </div>
      {!compact && snap.mansion && (
        <div className="mt-1 text-center text-[12px] font-semibold leading-tight text-[#e6eaf0]">{snap.place}</div>
      )}
      {compact && (
        <div className="mt-0.5 flex items-center justify-between px-1">
          <span className="font-heading text-[8px] font-semibold tracking-[0.12em] text-[var(--orunk-muted)]">
            {snap.place}
          </span>
        </div>
      )}
    </button>
  );

  /* PUBG-style bottom-center Health + Armor horizontal bars on desktop */
  const vitalsDesktop = (
    <div className="hud-plate flex items-center gap-3 px-3.5 py-2">
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <Heart
              size={12}
              className={lowHp ? 'hp-critical text-[#f05a4a]' : 'text-[rgba(244,246,248,0.85)]'}
              fill={lowHp ? '#f05a4a' : 'none'}
            />
            <span
              className={`hud-value text-[20px] font-bold ${lowHp ? 'hp-critical' : ''}`}
              style={{ color: lowHp ? '#f05a4a' : '#f8fafc' }}
            >
              {snap.health}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Shield size={11} className="text-[var(--orunk-ct)]" />
            <span className="hud-value text-[15px] font-semibold text-[#cfe6fa]">
              {snap.armor}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="hud-bar-track h-[7px] w-[184px]">
            <div
              className="hud-bar-fill"
              style={{
                width: `${hpPct}%`,
                backgroundColor: hpBarColor,
                boxShadow: lowHp ? '0 0 10px rgba(240,90,74,0.7)' : 'none',
              }}
            />
          </div>
          <div className="hud-bar-track h-[7px] w-[72px]">
            <div
              className="hud-bar-fill"
              style={{
                width: `${armorPct}%`,
                backgroundColor: '#5aa9f0',
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );

  const vitalsCompact = (
    <div className="flex w-[196px] items-center gap-1.5" style={{ textShadow: '0 1px 4px rgba(0,0,0,0.95)' }}>
      <Heart size={12} className={lowHp ? 'hp-critical text-[#f05a4a]' : 'text-[#f4f6f8]'} />
      <span className="hud-value text-[15px] font-bold leading-none" style={{ color: lowHp ? '#ff6a58' : '#ffffff' }}>
        {snap.health}
      </span>
      <div className="flex flex-1 flex-col gap-[2px]">
        <div className="hud-bar-track h-[6px]">
          <div className="hud-bar-fill" style={{ width: `${hpPct}%`, backgroundColor: hpBarColor }} />
        </div>
        <div className="hud-bar-track h-[3px]">
          <div className="hud-bar-fill" style={{ width: `${armorPct}%`, backgroundColor: '#5aa9f0' }} />
        </div>
      </div>
    </div>
  );

  const ammoBlock = (
    <div className="flex flex-col items-end gap-1.5">
      {/* Utility keycap strip */}
      <div className="flex items-center gap-1">
        {GRENADE_SLOTS.map((slot) => {
          const count = snap.grenades[slot.kind];
          const isActive = snap.activeGrenade === slot.kind;
          const isPicked = pickupMeta?.kind === slot.kind;
          return (
            <div
              key={slot.kind}
              data-testid={`hud-grenade-${slot.kind}`}
              className={`hud-pill flex items-center gap-1 ${compact ? 'px-1.5 py-0.5' : 'px-2 py-1'}`}
              style={{
                opacity: count > 0 || isActive ? 1 : 0.34,
                borderColor:
                  isActive || isPicked ? slot.color : 'rgba(255,255,255,0.09)',
                background: isActive ? 'rgba(24,30,42,0.92)' : undefined,
              }}
            >
              {!compact && (
                <span className="rounded-[2px] bg-[rgba(255,255,255,0.08)] px-1 font-mono-t text-[8px] font-semibold text-[rgba(244,246,248,0.68)]">
                  {slot.keyNum}
                </span>
              )}
              <span
                className="font-heading text-[10px] font-semibold tracking-[0.1em]"
                style={{ color: isActive || count > 0 ? slot.color : 'var(--orunk-muted)' }}
              >
                {slot.label}
              </span>
              <span className="font-mono-t text-[10px] font-bold text-[#f8fafc]">{count}</span>
            </div>
          );
        })}
      </div>

      {/* Weapon + Ammo Dock */}
      <div
        className={`hud-plate relative overflow-hidden ${compact ? 'px-2.5 py-1.5' : 'min-w-[206px] px-3.5 py-2.5'}`}
      >
        <div
          className="absolute bottom-0 right-0 top-0 w-[3px]"
          style={{
            background: activeGrenadeMeta
              ? activeGrenadeMeta.color
              : snap.mag <= 3 && !knifeOut
                ? '#f05a4a'
                : 'rgba(245,166,35,0.85)',
            transformOrigin: 'bottom',
            transform: `scaleY(${magFrac})`,
            transition: 'transform 100ms ease-out',
          }}
        />
        <div className="flex items-end justify-between gap-4">
          <div className="flex flex-col items-start gap-1">
            <div className="flex items-center gap-1.5">
              <span
                className="font-heading text-[12px] font-bold tracking-[0.1em]"
                style={{ color: activeGrenadeMeta ? activeGrenadeMeta.color : '#f4f6f8' }}
              >
                {activeGrenadeMeta ? activeGrenadeMeta.fullName : snap.weaponName}
              </span>
              {!activeGrenadeMeta && snap.silenced && (
                <span className="rounded-[2px] bg-[rgba(245,166,35,0.18)] px-1 py-[1px] font-heading text-[8.5px] font-bold tracking-[0.1em] text-[var(--orunk-accent)]">
                  SUPP
                </span>
              )}
              {!activeGrenadeMeta && rifleAds && (
                <span className="rounded-[2px] bg-[rgba(90,169,240,0.18)] px-1 py-[1px] font-heading text-[8.5px] font-bold tracking-[0.1em] text-[#9ecbf7]">
                  ADS
                </span>
              )}
              {!activeGrenadeMeta && snap.boltProgress > 0 && (
                <span className="rounded-[2px] bg-[rgba(255,208,138,0.18)] px-1 py-[1px] font-heading text-[8.5px] font-bold tracking-[0.1em] text-[#ffd08a]">
                  {snap.weapon === 6 ? 'PUMP' : 'BOLT'}
                </span>
              )}
            </div>
            {knifeOut && (
              <span className="font-heading text-[9px] tracking-[0.12em] text-[var(--orunk-muted)]">
                {compact ? 'FIRE SLASH · ZOOM STAB' : 'LMB SLASH · RMB STAB'}
              </span>
            )}
            {activeGrenadeMeta ? (
              <span className="font-heading text-[9px] tracking-[0.12em] text-[var(--orunk-muted)]">
                {snap.grenadeThrowing ? 'THROWING' : snap.grenadePriming
                  ? snap.grenadePrimeMode === 'under' ? 'RELEASE TO LOB' : 'RELEASE TO THROW'
                  : compact ? 'FIRE THROW · ZOOM LOB' : 'LMB THROW · RMB LOB'}
              </span>
            ) : (
              !compact && (
                <div className="flex items-center gap-1">
                  {WEAPON_KEYS.map((id) => {
                    const unlocked = snap.unlockedWeapons.includes(id);
                    const eq = snap.weapon === id;
                    return (
                      <span
                        key={id}
                        className="rounded-[2px] px-1 py-[1px] font-mono-t text-[8px] font-semibold"
                        style={{
                          opacity: eq ? 1 : unlocked ? 0.55 : 0.2,
                          background: eq ? 'rgba(245,166,35,0.22)' : 'rgba(255,255,255,0.06)',
                          color: eq ? 'var(--orunk-accent)' : '#cbd5e1',
                        }}
                      >
                        {id === KNIFE ? 'Q' : WEAPONS[id].slot} {WEAPONS[id].short}
                      </span>
                    );
                  })}
                </div>
              )
            )}
          </div>

          {knifeOut ? (
            <KnifeIcon width={compact ? 44 : 68} className="mb-1 shrink-0 text-[#f8fafc]" />
          ) : (
          <div className="flex items-baseline gap-1 pr-1">
            <span
              className={`hud-value font-bold ${compact ? 'text-[22px]' : 'text-[38px]'}`}
              style={{
                color: activeGrenadeMeta
                  ? activeGrenadeMeta.color
                  : snap.mag <= 3
                    ? '#f05a4a'
                    : '#f8fafc',
              }}
            >
              {activeGrenadeMeta ? snap.grenades[activeGrenadeMeta.kind] : snap.mag}
            </span>
            <span className={`font-mono-t text-[var(--orunk-muted)] ${compact ? 'text-[11px]' : 'text-[14px]'}`}>
              / {activeGrenadeMeta ? '2' : snap.reserve}
            </span>
          </div>
          )}
        </div>
        {snap.reloading && !activeGrenadeMeta && (
          <div className="mt-1.5 h-[3px] w-full overflow-hidden rounded-full bg-[rgba(255,255,255,0.12)]">
            <div
              className="h-full bg-[var(--orunk-accent)]"
              style={{ width: `${Math.round(snap.reloadProgress * 100)}%` }}
            />
          </div>
        )}
      </div>
    </div>
  );

  const perfPill = snap.perf ? (
    <div
      data-testid="perf-telemetry"
      className="hud-pill flex items-center gap-1.5 px-2.5 py-1 font-mono-t text-[10px]"
    >
      <span
        className="font-semibold"
        style={{
          color:
            snap.perf.fps >= 55
              ? '#3dd68c'
              : snap.perf.fps >= 38
                ? '#f5a623'
                : '#f05a4a',
        }}
      >
        {snap.perf.fps}
      </span>
      <span className="hud-caption text-[8.5px]">FPS</span>
    </div>
  ) : null;

  const feedBlock = (
    <>
      {!compact && perfPill && <div className="mb-1">{perfPill}</div>}
      {snap.killfeed.slice(compact ? -3 : -5).map((k) => {
        const killerColor = isFfa
          ? k.killer === 'YOU'
            ? '#f5a623'
            : '#e2e8f0'
          : k.killerTeam === 'CT'
            ? '#8fc7f8'
            : '#f8a596';
        const victimColor = isFfa
          ? k.victim === 'YOU'
            ? '#f5a623'
            : '#cbd5e1'
          : k.victimTeam === 'CT'
            ? '#8fc7f8'
            : '#f8a596';
        const accentBorder = isFfa
          ? k.killer === 'YOU' || k.victim === 'YOU'
            ? '#f5a623'
            : 'rgba(255,255,255,0.28)'
          : k.killerTeam === 'CT'
            ? '#5aa9f0'
            : '#f06449';
        return (
          <div
            key={k.id}
            className="feed-row hud-pill flex items-center gap-1.5 px-2.5 py-1 text-[11px]"
            style={{ borderLeft: `2px solid ${accentBorder}` }}
          >
            <span
              style={{ color: killerColor }}
              className="font-heading text-[12px] font-semibold tracking-[0.04em]"
            >
              {k.killer}
            </span>
            {k.weapon === WEAPONS[KNIFE].short ? (
              <KnifeIcon width={34} className="text-[rgba(244,246,248,0.85)]" />
            ) : k.headshot ? (
              <Crosshair size={11} className="text-[var(--orunk-accent)]" />
            ) : (
              <span className="flex items-center gap-1 rounded-[2px] bg-[rgba(255,255,255,0.08)] px-1 font-mono-t text-[8.5px] text-[rgba(244,246,248,0.72)]">
                {k.weapon === WEAPONS[6].short && <ShotgunIcon />}
                {k.weapon}
              </span>
            )}
            <span
              style={{ color: victimColor }}
              className="font-heading text-[12px] font-semibold tracking-[0.04em]"
            >
              {k.victim}
            </span>
          </div>
        );
      })}
    </>
  );

  /* Broadcast-style centered match bar (CT | clock | T) */
  const scoreBlock = (
    <div className="hud-plate flex items-stretch overflow-hidden">
      <div
        className={`relative flex flex-col items-center justify-center ${
          compact ? 'w-11 px-1 py-1' : 'w-[72px] px-3 py-1.5'
        }`}
        style={{ background: 'rgba(90,169,240,0.12)' }}
      >
        <div className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--orunk-ct)]" />
        <span className="hud-caption text-[#8fc7f8]">{isFfa ? 'YOU' : 'CT'}</span>
        <span className={`hud-value font-bold text-[#f4f6f8] ${compact ? 'text-[17px]' : 'text-[24px]'}`}>
          {isFfa ? snap.playerKills : snap.scoreCT}
        </span>
      </div>

      <div
        className={`flex flex-col items-center justify-center border-x border-[rgba(255,255,255,0.08)] ${
          compact ? 'min-w-[72px] px-1.5 py-1' : 'min-w-[116px] px-3 py-1.5'
        }`}
      >
        <span
          className={`hud-value font-bold tracking-[0.04em] ${compact ? 'text-[15px]' : 'text-[21px]'}`}
          style={{ color: clockLow ? '#f05a4a' : '#f8fafc' }}
        >
          {roundClock}
        </span>
        <span className="font-heading whitespace-nowrap text-[9px] font-semibold tracking-[0.14em] text-[var(--orunk-muted)]">
          {roundLabel}
        </span>
      </div>

      <div
        className={`relative flex flex-col items-center justify-center ${
          compact ? 'w-11 px-1 py-1' : 'w-[72px] px-3 py-1.5'
        }`}
        style={{ background: 'rgba(240,100,73,0.12)' }}
      >
        <div className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--orunk-t)]" />
        <span className="hud-caption max-w-full truncate text-[#f8a596]">
          {isFfa ? (snap.leaderName === 'YOU' ? '#2 BOT' : 'LEAD') : 'T'}
        </span>
        <span className={`hud-value font-bold text-[#f4f6f8] ${compact ? 'text-[17px]' : 'text-[24px]'}`}>
          {isFfa ? (snap.leaderName === 'YOU' ? snap.runnerUpKills : snap.leaderKills) : snap.scoreT}
        </span>
      </div>
    </div>
  );

  // The closing shot is clear of everything but what the story itself has to say.
  if (snap.cinematic)
    return snap.story ? (
      <div className="hud-layer" data-compact={compact}>
        <div className="absolute inset-x-0 top-[14%] px-4 text-center text-[#f4f6f8] [text-shadow:0_2px_8px_rgba(0,0,0,0.8)]">
          <div className="text-3xl font-bold">{snap.story.title}</div>
          <div className="mt-1 text-base">{snap.story.detail}</div>
        </div>
      </div>
    ) : null;

  return (
    <div className="hud-layer" data-compact={compact}>
      {/* damage vignette */}
      {(lowHp || snap.hurtFlash > 0) && snap.alive && (
        <div
          className="absolute inset-0"
          style={{
            background: `radial-gradient(circle at 50% 50%, transparent ${snap.hurtFlash > 0 ? '38%' : '45%'}, rgba(190,32,20,${Math.min(
              0.68,
              (lowHp ? 0.42 : 0) + snap.hurtFlash * 1.15,
            ).toFixed(2)}) 100%)`,
          }}
        />
      )}

      {/* directional damage arcs */}
      {snap.damage.length > 0 && snap.alive && (
        <svg
          className="absolute inset-0 h-full w-full"
          viewBox="-100 -100 200 200"
          preserveAspectRatio="xMidYMid meet"
        >
          {snap.damage.map((d, i) => (
            <g key={`${d.born}-${i}`} transform={`rotate(${(d.angle * 180) / Math.PI})`}>
              <path
                d="M -22 -40 A 46 46 0 0 1 22 -40"
                fill="none"
                stroke="#f05a4a"
                strokeWidth="3.2"
                strokeLinecap="round"
                opacity="0.88"
              />
            </g>
          ))}
        </svg>
      )}

      {/* AWP scope overlay */}
      {sniperScoped && snap.alive && (
        <div className="absolute inset-0">
          <div className="scope-mask" />
          <div className="absolute left-1/2 top-1/2 h-px w-[72vmin] -translate-x-1/2 -translate-y-1/2 bg-[rgba(10,10,10,0.88)]" />
          <div className="absolute left-1/2 top-1/2 h-[72vmin] w-px -translate-x-1/2 -translate-y-1/2 bg-[rgba(10,10,10,0.88)]" />
          <div className="absolute left-1/2 top-1/2 h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2">
            <div className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-[#f8fafc]" />
            <div className="absolute left-0 top-1/2 h-px w-full -translate-y-1/2 bg-[#f8fafc]" />
          </div>
          {[-18, -12, -6, 6, 12, 18].map((d) => (
            <div key={`mx${d}`}>
              <div
                className="absolute left-1/2 top-1/2 h-[2px] w-[2px] rounded-full bg-[#f8fafc]"
                style={{ transform: `translate(calc(-50% + ${d * 0.9}vmin), -50%)` }}
              />
              <div
                className="absolute left-1/2 top-1/2 h-[2px] w-[2px] rounded-full bg-[#f8fafc]"
                style={{ transform: `translate(-50%, calc(-50% + ${d * 0.9}vmin))` }}
              />
            </div>
          ))}
          <div className="hud-pill absolute bottom-[calc(50%+38vmin)] left-1/2 -translate-x-1/2 px-2.5 py-0.5">
            <span className="hud-caption text-[#f8fafc]">
              {AWP_ZOOM_LABELS[Math.max(0, Math.min(AWP_ZOOM_LABELS.length - 1, snap.scoped - 1))]}
            </span>
          </div>
        </div>
      )}

      {/* dynamic crosshair */}
      {!sniperScoped && snap.alive && !snap.mansion?.car && (
        <div
          className="absolute left-1/2 top-1/2 h-0 w-0 transition-opacity duration-75"
          style={{
            opacity:
              rifleAds && (snap.weapon === 1 || snap.weapon === 2)
                ? 0
                : snap.muzzleBlocked
                  ? 0.28
                  : rifleAds
                    ? 0.35
                    : 1,
          }}
        >
          <div className="crosshair-line" style={{ width: 2, height: 8, left: -1, top: -gap - 8 }} />
          <div className="crosshair-line" style={{ width: 2, height: 8, left: -1, top: gap }} />
          <div className="crosshair-line" style={{ width: 8, height: 2, top: -1, left: -gap - 8 }} />
          <div className="crosshair-line" style={{ width: 8, height: 2, top: -1, left: gap }} />
          <div
            className="absolute rounded-full bg-white"
            style={{ width: 2, height: 2, left: -1, top: -1, boxShadow: '0 0 2px #000' }}
          />
        </div>
      )}

      {snap.alive && snap.activeGrenade && !snap.mansion?.car && (
        <GrenadeReticle snap={snap} compact={compact} />
      )}

      {/* status callouts */}
      {snap.muzzleBlocked && snap.alive && (
        <div className="hud-pill absolute left-1/2 top-[calc(50%+62px)] -translate-x-1/2 whitespace-nowrap px-2.5 py-0.5">
          <span className="hud-caption text-[var(--orunk-accent)]">MUZZLE BLOCKED</span>
        </div>
      )}

      {snap.killConfirm > 0 && snap.alive && (
        <div
          className="absolute left-1/2 top-[calc(50%+26px)] -translate-x-1/2"
          style={{ opacity: Math.min(1, snap.killConfirm * 3.5) }}
        >
          <span
            className="font-heading text-[12px] font-bold tracking-[0.18em]"
            style={{
              color: snap.headshot > 0 ? '#f05a4a' : '#f5a623',
              textShadow: '0 1px 6px rgba(0,0,0,0.9)',
            }}
          >
            {snap.headshot > 0 ? 'HEADSHOT' : 'ELIMINATED'}
            {snap.killCombo > 1 ? ` ×${snap.killCombo}` : ''}
          </span>
        </div>
      )}

      {snap.flashedConfirmT > 0 && snap.flashedCount > 0 && snap.alive && (
        <div
          className="absolute left-1/2 top-[calc(50%+44px)] -translate-x-1/2"
          style={{ opacity: Math.min(1, snap.flashedConfirmT * 2.2) }}
        >
          <span
            className="font-heading text-[11px] font-bold tracking-[0.18em] text-[#7dd3fc]"
            style={{ textShadow: '0 1px 6px rgba(0,0,0,0.9)' }}
          >
            STUNNED ×{snap.flashedCount}
          </span>
        </div>
      )}

      {pickupMeta && snap.alive && (
        <div
          className="absolute bottom-[16%] left-1/2 -translate-x-1/2"
          style={{ opacity: Math.min(1, snap.grenadePickupT * 2.2) }}
        >
          <div className="hud-plate px-3 py-1" style={{ borderColor: pickupMeta.color }}>
            <span className="hud-caption tracking-[0.16em]" style={{ color: pickupMeta.color }}>
              +1 {pickupMeta.fullName}
            </span>
          </div>
        </div>
      )}

      {/* hit marker */}
      {snap.hitmarker > 0 && snap.alive && (
        <div
          className="absolute left-1/2 top-1/2"
          style={{ opacity: Math.min(1, snap.hitmarker * 7), transform: 'translate(-50%,-50%)' }}
        >
          <div
            className="relative"
            style={{ width: 26, height: 26, transform: `scale(${snap.headshot > 0 ? 1.35 : 1})` }}
          >
            <div
              className="absolute left-1/2 top-0 h-full w-[2px] -translate-x-1/2"
              style={{
                background: snap.headshot > 0 ? '#f05a4a' : '#fff',
                clipPath: 'polygon(0 0,100% 0,100% 38%,0 38%)',
              }}
            />
            <div
              className="absolute left-1/2 top-0 h-full w-[2px] -translate-x-1/2"
              style={{
                background: snap.headshot > 0 ? '#f05a4a' : '#fff',
                clipPath: 'polygon(0 62%,100% 62%,100% 100%,0 100%)',
              }}
            />
            <div
              className="absolute left-0 top-1/2 h-[2px] w-full -translate-y-1/2"
              style={{
                background: snap.headshot > 0 ? '#f05a4a' : '#fff',
                clipPath: 'polygon(0 0,38% 0,38% 100%,0 100%)',
              }}
            />
            <div
              className="absolute left-0 top-1/2 h-[2px] w-full -translate-y-1/2"
              style={{
                background: snap.headshot > 0 ? '#f05a4a' : '#fff',
                clipPath: 'polygon(62% 0,100% 0,100% 100%,62% 100%)',
              }}
            />
          </div>
        </div>
      )}

      {/* primary HUD layout */}
      {compact ? (
        <>
          <div
            className="absolute z-20"
            style={{ pointerEvents: 'none', left: 'calc(env(safe-area-inset-left, 0px) + 8px)', top: 'calc(env(safe-area-inset-top, 0px) + 8px)' }}
          >
            {radarBlock}
          </div>
          {/* The gun, its bullets and the grenades live on the touch controls themselves. */}
          <div className="absolute left-1/2 -translate-x-1/2" style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 5px)' }}>
            {vitalsCompact}
          </div>
          <div
            className="absolute flex flex-col items-end gap-1"
            style={{ right: 'calc(env(safe-area-inset-right, 0px) + 62px)', top: 'calc(env(safe-area-inset-top, 0px) + 8px)' }}
          >
            {feedBlock}
          </div>
        </>
      ) : (
        <>
          <div className="absolute left-4 top-4">{radarBlock}</div>
          <div className="absolute bottom-5 left-1/2 -translate-x-1/2">{vitalsDesktop}</div>
          <div className="absolute bottom-5 right-5">{ammoBlock}</div>
          <div className="absolute right-4 top-4 flex flex-col items-end gap-1.5">
            {feedBlock}
          </div>
        </>
      )}

      {/* centered score bar */}
      <div className={compact ? 'absolute left-1/2 top-2 -translate-x-1/2' : 'absolute left-1/2 top-3 -translate-x-1/2'}>
        {scoreBlock}
      </div>

      {/* mobile perf telemetry (docked cleanly below score bar, never overlaps PAUSE/feed) */}
      {compact && perfPill && (
        <div className="absolute left-1/2 top-[56px] -translate-x-1/2">{perfPill}</div>
      )}

      {/* the one line of story: siren countdown, time slips */}
      {snap.story && (
        <div
          data-testid="story"
          role="status"
          className={`absolute left-1/2 -translate-x-1/2 text-center ${compact ? 'top-[64px]' : 'top-[84px]'}`}
        >
          <div
            className="flex items-center gap-3 rounded-[6px] border px-3.5 py-1.5"
            style={{
              background: snap.story.danger ? 'rgba(92,16,10,0.88)' : 'rgba(9,12,17,0.82)',
              borderColor: snap.story.danger ? '#ff6a52' : 'rgba(255,255,255,0.16)',
            }}
          >
            {snap.story.seconds !== null && (
              <div className="hud-value min-w-[1.2em] text-[30px] font-bold leading-none text-white">{snap.story.seconds}</div>
            )}
            <div className={snap.story.seconds !== null ? 'text-left' : 'text-center'}>
              <div className={`font-heading whitespace-nowrap font-bold leading-tight text-white ${compact ? 'text-[15px]' : 'text-[19px]'}`}>
                {snap.story.title}
              </div>
              <div className="whitespace-nowrap text-[12px] leading-tight text-[#e2d8cd]">{snap.story.detail}</div>
            </div>
          </div>
        </div>
      )}

      {/* round end banner (Elimination mode only) */}
      {snap.mode === 'ELIMINATION' && snap.roundState === 'ROUND_OVER' && snap.roundBanner && !snap.story && (
        <div className="absolute left-1/2 top-[22%] -translate-x-1/2">
          <div className="hud-plate overflow-hidden text-center">
            <div className="h-[2px] w-full bg-[var(--orunk-accent)]" />
            <div className="px-6 py-2.5">
              <div className="hud-caption text-[var(--orunk-accent)]">
                {snap.scoreCT >= snap.roundLimit || snap.scoreT >= snap.roundLimit
                  ? `FINISHING MATCH IN ${Math.max(1, Math.ceil(snap.roundOverIn))}`
                  : `NEXT ROUND IN ${Math.max(1, Math.ceil(snap.roundOverIn))}`}
              </div>
              <div className="font-heading mt-0.5 whitespace-nowrap text-xl font-bold tracking-[0.16em] text-[#f8fafc] sm:text-2xl">
                {snap.roundBanner}
              </div>
            </div>
          </div>
        </div>
      )}

      <MansionHud snap={snap} engine={engine} compact={compact} />
      <DeathScreen snap={snap} engine={engine} compact={compact} />

      {/* tab scoreboard */}
      {showBoard && (
        <div
          className="absolute inset-0 z-[25] flex items-center justify-center bg-[rgba(6,8,12,0.74)] backdrop-blur-sm"
          style={{ pointerEvents: 'auto' }}
          onClick={compact ? () => setShowBoard(false) : undefined}
        >
          <div
            className={`panel ${compact ? 'max-h-[92vh] overflow-y-auto p-3.5' : 'p-5'} w-[min(780px,94vw)]`}
          >
            <div className="mb-3 flex items-center justify-between border-b border-[var(--orunk-border)] pb-2.5">
              <div>
                <div className="hud-caption text-[var(--orunk-accent)]">
                  {snap.mode === 'ELIMINATION'
                    ? `ELIMINATION · ROUND ${snap.round} · FIRST TO ${snap.roundLimit}`
                    : `${snap.mode === 'FFA' ? 'FREE-FOR-ALL' : 'TEAM DEATHMATCH'} · FIRST TO ${snap.scoreLimit}`}
                </div>
                <span className="font-heading text-xl font-bold uppercase tracking-[0.14em] text-[#f8fafc]">
                  {MAP_META.name} SCOREBOARD
                </span>
              </div>
              <div className="flex items-center gap-3 font-heading text-lg font-bold">
                {isFfa ? (
                  <span className="text-[var(--orunk-accent)]">
                    YOU {snap.playerKills} · LEAD {snap.leaderKills}
                  </span>
                ) : (
                  <>
                    <span className="text-[var(--orunk-ct)]">CT {snap.scoreCT}</span>
                    <span className="text-[var(--orunk-muted)]">:</span>
                    <span className="text-[var(--orunk-t)]">{snap.scoreT} T</span>
                  </>
                )}
              </div>
            </div>
            <div className="no-scrollbar overflow-x-auto">
              <table className="w-full min-w-[360px] text-left text-[12px]">
                <thead>
                  <tr className="hud-caption border-b border-[var(--orunk-border)]">
                    <th className="pb-1.5 font-semibold">Player</th>
                    <th className="pb-1.5 font-semibold">{isFfa ? 'Rank' : 'Side'}</th>
                    <th className="pb-1.5 text-right font-semibold">K</th>
                    <th className="pb-1.5 text-right font-semibold">D</th>
                    <th className="pb-1.5 text-right font-semibold">A</th>
                    <th className="pb-1.5 text-right font-semibold">DMG</th>
                    <th className="pb-1.5 text-right font-semibold">Ping</th>
                  </tr>
                </thead>
                <tbody className="font-mono-t">
                  {snap.scoreboard.map((r, i) => (
                    <tr
                      key={`${r.name}-${i}`}
                      className="border-b border-[rgba(255,255,255,0.04)]"
                      style={{
                        background: r.isPlayer ? 'rgba(245,166,35,0.12)' : 'transparent',
                        opacity: r.alive ? 1 : 0.46,
                      }}
                    >
                      <td
                        className="py-1.5 font-semibold"
                        style={{ color: r.isPlayer ? 'var(--orunk-accent)' : '#f4f6f8' }}
                      >
                        {r.name}
                      </td>
                      <td
                        className="py-1.5 text-[10.5px] font-semibold"
                        style={{
                          color: isFfa
                            ? r.isPlayer
                              ? 'var(--orunk-accent)'
                              : 'var(--orunk-muted)'
                            : r.team === 'CT'
                              ? '#8fc7f8'
                              : '#f8a596',
                        }}
                      >
                        {isFfa ? `#${i + 1}` : r.team}
                      </td>
                      <td className="py-1.5 text-right font-semibold">{r.kills}</td>
                      <td className="py-1.5 text-right text-[var(--orunk-muted)]">{r.deaths}</td>
                      <td className="py-1.5 text-right text-[var(--orunk-muted)]">{r.assists}</td>
                      <td className="py-1.5 text-right text-[var(--orunk-muted)]">{r.damage}</td>
                      <td className="py-1.5 text-right text-[var(--orunk-muted)]">{r.ping}ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="hud-caption">
                {compact ? 'TAP TO CLOSE' : 'TAB TO CLOSE · ESC MENU'}
              </span>
              {!compact && (
                <div className="flex items-center gap-2 text-[9px] text-[var(--orunk-muted)]">
                  <span><span className="keycap mr-1">1–6</span>GUNS</span>
                  <span><span className="keycap mr-1">Q</span>KNIFE</span>
                  <span><span className="keycap mr-1">7–9 · B</span>GRENADES</span>
                  <span><span className="keycap mr-1">V</span>SUPPRESSOR</span>
                  <span><span className="keycap mr-1">R</span>RELOAD</span>
                  {snap.mansion && <span><span className="keycap mr-1">E</span>USE</span>}
                  {snap.mansion && <span><span className="keycap mr-1">F</span>KICK / STOPWATCH</span>}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
