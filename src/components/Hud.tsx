import { useEffect, useRef, useState } from 'react';
import { Crosshair, Heart, Shield } from 'lucide-react';
import type { GameEngine } from '../game/engine/game-engine';
import type { HudSnapshot } from '../game/types';
import { Radar } from './Radar';
import { WEAPONS } from '../game/weapons/weapon-specs';
import { TOUCH_TAP_SLOP } from '../game/constants';

const WEAPON_KEYS = [1, 2, 3, 4, 5] as const;

function fmtTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function Hud({ engine, compact = false }: { engine: GameEngine; compact?: boolean }) {
  const [snap, setSnap] = useState<HudSnapshot>(() => engine.getSnapshot());
  const [showBoard, setShowBoard] = useState(false);
  /** Where the radar tap started — a drag must not open the scoreboard. */
  const radarTap = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const id = window.setInterval(() => setSnap(engine.getSnapshot()), 1000 / 15);
    return () => window.clearInterval(id);
  }, [engine]);

  useEffect(() => {
    const down = (e: KeyboardEvent): void => {
      if (e.code === 'Tab') {
        e.preventDefault();
        setShowBoard(true);
      }
    };
    const up = (e: KeyboardEvent): void => {
      if (e.code === 'Tab') {
        e.preventDefault();
        setShowBoard(false);
      }
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  const gap = Math.max(4, Math.min(46, 4 + snap.spread * 620));
  const sniperScoped = snap.weapon === 5 && snap.scoped > 0;
  const rifleAds = snap.weapon !== 5 && snap.scoped > 0;
  const lowHp = snap.health <= 35;
  const radarSize = compact ? 96 : 156;
  const isFfa = snap.mode === 'FFA';

  /* Round clock. LIVE counts down; the break shows the next round starting;
     a finished match shows neither. */
  const roundLabel =
    snap.roundState === 'LIVE'
      ? compact
        ? 'TIME'
        : 'ROUND TIME'
      : snap.roundState === 'ROUND_OVER'
        ? 'NEXT ROUND'
        : 'MATCH OVER';
  const roundClock =
    snap.roundState === 'LIVE'
      ? fmtTime(snap.roundTime)
      : snap.roundState === 'ROUND_OVER'
        ? `${Math.max(1, Math.ceil(snap.roundOverIn))}`
        : '—';
  const clockLow = snap.roundState === 'LIVE' && snap.roundTime <= 10;

  /* ------------------------------------------------------------- blocks */
  const radarBlock = (
    <button
      type="button"
      className="hud-plate block p-1.5 text-left"
      /* A drag that merely starts on the radar must fall through to aiming, so
         only a press that stays put toggles the scoreboard. */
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
      {!compact && (
        <div className="mb-1 flex items-center justify-between px-0.5">
          <span className="hud-caption">BP-01 / $1000$</span>
          <span className="hud-caption text-[var(--orunk-accent)]">LIVE</span>
        </div>
      )}
      <div
        className="overflow-hidden border border-[rgba(249,115,22,0.18)]"
        style={{ width: radarSize, height: radarSize }}
      >
        <Radar blips={snap.radar} ffa={isFfa} />
      </div>
      {compact && (
        <div className="mt-1 flex items-center justify-between px-0.5">
          <span className="hud-caption text-[8px]">BP-01</span>
          <span className="hud-caption text-[8px] text-[var(--orunk-accent)]">K/D</span>
        </div>
      )}
    </button>
  );

  const healthBlock = (
    <div className={`hud-plate flex items-end ${compact ? 'gap-2 px-2 py-1' : 'gap-4 px-3 py-2'}`}>
      <div className="flex items-center gap-1.5">
        <Heart
          size={compact ? 11 : 16}
          className={snap.health <= 35 ? 'text-[#ff5b3a]' : 'text-[var(--orunk-accent)]'}
        />
        <div>
          {!compact && <div className="hud-caption">HEALTH</div>}
          <div
            className={`hud-value font-bold ${compact ? 'text-base' : 'text-3xl'}`}
            style={{ color: snap.health <= 35 ? '#ff6b4a' : 'var(--orunk-fg)' }}
          >
            {snap.health}
          </div>
        </div>
      </div>
      <div className={`bg-[var(--orunk-border)] ${compact ? 'mb-0.5 h-4 w-px' : 'mb-1 h-8 w-px'}`} />
      <div className="flex items-center gap-1.5">
        <Shield size={compact ? 11 : 16} className="text-[#8fa8c0]" />
        <div>
          {!compact && <div className="hud-caption">ARMOR</div>}
          <div className={`hud-value font-bold text-[#c3d3e2] ${compact ? 'text-base' : 'text-3xl'}`}>
            {snap.armor}
          </div>
        </div>
      </div>
    </div>
  );

  const ammoBlock = (
    <div className="flex flex-col items-end">
      <div className={`hud-plate flex items-end ${compact ? 'gap-2 px-2 py-1' : 'gap-3 px-3 py-2'}`}>
        <div className="flex flex-col items-end">
          <div className="flex items-center gap-2">
            <span className="hud-caption">{snap.weaponName}</span>
            {snap.silenced && <span className="hud-caption text-[var(--orunk-accent)]">SUPP</span>}
            {rifleAds && <span className="hud-caption text-[#cfe6fa]">ADS</span>}
            {snap.boltProgress > 0 && <span className="hud-caption text-[#ffd08a]">BOLT</span>}
          </div>
          <div className="flex items-baseline gap-1">
            <span
              className={`hud-value font-bold ${compact ? 'text-xl' : 'text-4xl'}`}
              style={{ color: snap.mag <= 3 ? '#ff6b4a' : 'var(--orunk-fg)' }}
            >
              {snap.mag}
            </span>
            <span
              className={`hud-value text-[var(--orunk-muted)] ${compact ? 'text-xs' : 'text-lg'}`}
            >
              / {snap.reserve}
            </span>
          </div>
        </div>
        {!compact && (
          <div className="mb-1 flex flex-col gap-0.5">
            {WEAPON_KEYS.map((id) => {
              const unlocked = snap.unlockedWeapons.includes(id);
              return (
                <div
                  key={id}
                  className="flex items-center gap-1"
                  style={{ opacity: snap.weapon === id ? 1 : unlocked ? 0.42 : 0.16 }}
                >
                  <span className="hud-caption w-2 text-[8px]">{id}</span>
                  <span
                    className="text-[9px]"
                    style={{
                      color: snap.weapon === id ? 'var(--orunk-accent)' : 'var(--orunk-muted)',
                      textDecoration: unlocked ? 'none' : 'line-through',
                    }}
                  >
                    {WEAPONS[id].short}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
      {snap.reloading && (
        <div className="mt-1 h-[3px] w-full overflow-hidden bg-[rgba(255,255,255,0.12)]">
          <div
            className="h-full bg-[var(--orunk-accent)]"
            style={{ width: `${Math.round(snap.reloadProgress * 100)}%` }}
          />
        </div>
      )}
    </div>
  );

  const feedBlock = (
    <>
      {!compact && (
        <div className="hud-plate mb-1 flex w-full items-center justify-between px-2 py-1">
          <span className="hud-caption">FPS</span>
          <span className="hud-value text-xs text-[var(--orunk-accent)]">
            {snap.fps} · {snap.frameMs.toFixed(1)}ms
          </span>
        </div>
      )}
      {snap.killfeed.slice(compact ? -3 : -5).map((k) => (
        <div
          key={k.id}
          className="feed-row hud-plate flex w-full items-center gap-1.5 px-2 py-1 text-[11px]"
        >
          <span
            style={{ color: k.killerTeam === 'CT' ? '#8fc0e8' : '#e8a08f' }}
            className="font-semibold"
          >
            {k.killer}
          </span>
          <span className="text-[var(--orunk-muted)]">▸</span>
          {k.headshot ? (
            <Crosshair size={11} className="text-[var(--orunk-accent)]" />
          ) : (
            <span className="text-[10px] text-[var(--orunk-muted)]">{k.weapon}</span>
          )}
          <span
            style={{ color: k.victimTeam === 'CT' ? '#8fc0e8' : '#e8a08f' }}
            className="font-semibold"
          >
            {k.victim}
          </span>
        </div>
      ))}
    </>
  );

  const scoreBlock = (
    <div className="hud-plate flex items-stretch">
      <div
        className={`flex flex-col items-center justify-center bg-[rgba(91,155,213,0.14)] ${
          compact ? 'w-12 px-1.5 py-1' : 'w-20 px-3 py-1.5'
        }`}
      >
        <span className="hud-caption text-[#8fc0e8]">{isFfa ? 'YOU' : 'CT'}</span>
        <span className={`hud-value font-bold text-[#cfe6fa] ${compact ? 'text-base' : 'text-2xl'}`}>
          {isFfa ? snap.playerKills : snap.scoreCT}
        </span>
      </div>
      <div
        className={`flex flex-col items-center justify-center ${
          compact ? 'w-[62px] px-1 py-1' : 'w-24 px-3 py-1.5'
        }`}
      >
        <span className="hud-caption">{roundLabel}</span>
        <span
          className={`hud-value font-semibold ${compact ? 'text-sm' : 'text-lg'}`}
          style={{ color: clockLow ? '#ff6b4a' : 'var(--orunk-fg)' }}
        >
          {roundClock}
        </span>
        <span className="hud-caption mt-0.5 text-[9px] opacity-70">
          R{snap.round} / {snap.roundLimit}
        </span>
      </div>
      <div
        className={`flex flex-col items-center justify-center bg-[rgba(224,103,74,0.14)] ${
          compact ? 'w-12 px-1.5 py-1' : 'w-20 px-3 py-1.5'
        }`}
      >
        <span className="hud-caption max-w-full truncate text-[#e8a08f]">
          {isFfa ? 'LEAD' : 'T'}
        </span>
        <span className={`hud-value font-bold text-[#f7d0c6] ${compact ? 'text-base' : 'text-2xl'}`}>
          {isFfa ? snap.leaderKills : snap.scoreT}
        </span>
      </div>
    </div>
  );

  return (
    <div className="hud-layer">
      {/* -------------------------------------------------- damage vignette */}
      {(lowHp || snap.hurtFlash > 0) && snap.alive && (
        <div
          className="absolute inset-0"
          style={{
            background: `radial-gradient(circle at 50% 50%, transparent ${snap.hurtFlash > 0 ? '38%' : '45%'}, rgba(175,24,12,${Math.min(
              0.68,
              (lowHp ? 0.42 : 0) + snap.hurtFlash * 1.15,
            ).toFixed(2)}) 100%)`,
          }}
        />
      )}

      {/* --------------------------------------------------------- damage arcs */}
      {snap.damage.length > 0 && (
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
                stroke="#ff5b3a"
                strokeWidth="3.4"
                strokeLinecap="round"
                opacity="0.85"
              />
            </g>
          ))}
        </svg>
      )}

      {/* ------------------------------------------------------------- scope (AWP ONLY) */}
      {sniperScoped && snap.alive && (
        <div className="absolute inset-0">
          <div className="scope-mask" />
          <div className="absolute left-1/2 top-1/2 h-px w-[72vmin] -translate-x-1/2 -translate-y-1/2 bg-[rgba(10,10,10,0.85)]" />
          <div className="absolute left-1/2 top-1/2 h-[72vmin] w-px -translate-x-1/2 -translate-y-1/2 bg-[rgba(10,10,10,0.85)]" />
          <div className="absolute left-1/2 top-1/2 h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2">
            <div className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-[#e8dcc6]" />
            <div className="absolute left-0 top-1/2 h-px w-full -translate-y-1/2 bg-[#e8dcc6]" />
          </div>
          {[-18, -12, -6, 6, 12, 18].map((d) => (
            <div key={`mx${d}`}>
              <div
                className="absolute left-1/2 top-1/2 h-[2px] w-[2px] rounded-full bg-[#e8dcc6]"
                style={{ transform: `translate(calc(-50% + ${d * 0.9}vmin), -50%)` }}
              />
              <div
                className="absolute left-1/2 top-1/2 h-[2px] w-[2px] rounded-full bg-[#e8dcc6]"
                style={{ transform: `translate(-50%, calc(-50% + ${d * 0.9}vmin))` }}
              />
            </div>
          ))}
          <div className="absolute bottom-[calc(50%+38vmin)] left-1/2 -translate-x-1/2">
            <span className="hud-caption text-[#e8dcc6]">
              {snap.scoped === 1 ? '3× ZOOM' : '8× ZOOM'}
            </span>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------- crosshair */}
      {!sniperScoped && snap.alive && (
        <div className="absolute left-1/2 top-1/2 h-0 w-0">
          <div className="crosshair-line" style={{ width: 2, height: 9, left: -1, top: -gap - 9 }} />
          <div className="crosshair-line" style={{ width: 2, height: 9, left: -1, top: gap }} />
          <div className="crosshair-line" style={{ width: 9, height: 2, top: -1, left: -gap - 9 }} />
          <div className="crosshair-line" style={{ width: 9, height: 2, top: -1, left: gap }} />
          <div
            className="absolute rounded-full bg-[rgba(255,244,226,0.85)]"
            style={{ width: 2, height: 2, left: -1, top: -1 }}
          />
        </div>
      )}

      {/* ------------------------------------------------------- kill confirm */}
      {snap.killConfirm > 0 && snap.alive && (
        <div
          className="absolute left-1/2 top-[calc(50%+26px)] -translate-x-1/2"
          style={{ opacity: Math.min(1, snap.killConfirm * 3.5) }}
        >
          <span
            className="hud-caption tracking-[0.22em]"
            style={{ color: snap.headshot > 0 ? '#ff6b4a' : 'var(--orunk-accent)' }}
          >
            {snap.headshot > 0 ? 'HEADSHOT +1' : 'ELIMINATION +1'}
          </span>
        </div>
      )}

      {/* ------------------------------------------------------- hit marker */}
      {snap.hitmarker > 0 && (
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
                background: snap.headshot > 0 ? '#ff4d3d' : '#fff4e2',
                clipPath: 'polygon(0 0,100% 0,100% 38%,0 38%)',
              }}
            />
            <div
              className="absolute left-1/2 top-0 h-full w-[2px] -translate-x-1/2"
              style={{
                background: snap.headshot > 0 ? '#ff4d3d' : '#fff4e2',
                clipPath: 'polygon(0 62%,100% 62%,100% 100%,0 100%)',
              }}
            />
            <div
              className="absolute top-1/2 left-0 h-[2px] w-full -translate-y-1/2"
              style={{
                background: snap.headshot > 0 ? '#ff4d3d' : '#fff4e2',
                clipPath: 'polygon(0 0,38% 0,38% 100%,0 100%)',
              }}
            />
            <div
              className="absolute top-1/2 left-0 h-[2px] w-full -translate-y-1/2"
              style={{
                background: snap.headshot > 0 ? '#ff4d3d' : '#fff4e2',
                clipPath: 'polygon(62% 0,100% 0,100% 100%,62% 100%)',
              }}
            />
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------ layout */}
      {compact ? (
        <>
          <div
            className="absolute left-2 top-2 z-20 flex flex-col items-start gap-1.5"
            style={{ pointerEvents: 'none' }}
          >
            {radarBlock}
            {healthBlock}
          </div>
          <div className="absolute right-2 top-[56px] flex w-[158px] flex-col items-end gap-1">
            {ammoBlock}
            {feedBlock}
          </div>
        </>
      ) : (
        <>
          <div className="absolute left-3 top-3">{radarBlock}</div>
          <div className="absolute bottom-3 left-3">{healthBlock}</div>
          <div className="absolute bottom-3 right-3">{ammoBlock}</div>
          <div className="absolute right-3 top-3 flex w-[260px] flex-col items-end gap-1">
            {feedBlock}
          </div>
        </>
      )}

      {/* ------------------------------------------------------- score / timer */}
      <div
        className={
          compact
            ? 'absolute left-1/2 top-2 -translate-x-1/2'
            : 'absolute left-1/2 top-3 -translate-x-1/2'
        }
      >
        {scoreBlock}
      </div>

      {/* ------------------------------------------------------- round banner */}
      {snap.roundState === 'ROUND_OVER' && snap.roundBanner && (
        <div className="absolute left-1/2 top-[22%] -translate-x-1/2">
          <div className="hud-plate border border-[var(--orunk-accent)] px-5 py-2.5 text-center">
            <div className="hud-caption text-[var(--orunk-accent)]">
              NEXT ROUND IN {Math.max(1, Math.ceil(snap.roundOverIn))}
            </div>
            <div className="font-heading mt-0.5 whitespace-nowrap text-lg tracking-[0.18em] text-[var(--orunk-fg)] sm:text-2xl">
              {snap.roundBanner}
            </div>
          </div>
        </div>
      )}

      {/* ----------------------------------------------------------- dead UI */}
      {!snap.alive && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[rgba(8,6,5,0.45)]">
          <div className="hud-caption text-[#ff6b4a]">ELIMINATED</div>
          <div className="font-heading mt-1 text-3xl tracking-[0.2em] text-[var(--orunk-fg)] sm:text-4xl">
            {snap.respawnIn < 900 ? `RESPAWN ${Math.ceil(snap.respawnIn)}` : 'SPECTATING'}
          </div>
        </div>
      )}

      {/* -------------------------------------------------------- scoreboard */}
      {showBoard && (
        <div
          className="absolute inset-0 flex items-center justify-center bg-[rgba(6,5,4,0.72)]"
          style={{ pointerEvents: 'auto' }}
          onClick={compact ? () => setShowBoard(false) : undefined}
        >
          <div
            className={`panel ${compact ? 'max-h-[92vh] overflow-y-auto p-3' : 'p-4'} w-[min(760px,94vw)]`}
          >
            <div className="mb-3 flex items-center justify-between border-b border-[var(--orunk-border)] pb-2">
              <span className="font-heading text-base tracking-[0.2em] text-[var(--orunk-fg)] sm:text-lg">
                $1000$ — SCOREBOARD
              </span>
              <span className="hud-caption">
                {isFfa
                  ? `FFA · YOU ${snap.playerKills} · LEAD ${snap.leaderName} (${snap.leaderKills}) · ROUND ${snap.round}`
                  : `CT ${snap.scoreCT} · T ${snap.scoreT} · ROUND ${snap.round}`}
              </span>
            </div>
            <table className="w-full text-left text-[12px]">
              <thead>
                <tr className="hud-caption">
                  <th className="pb-1 font-normal">OPERATOR</th>
                  <th className="pb-1 font-normal">TEAM</th>
                  <th className="pb-1 text-right font-normal">K</th>
                  <th className="pb-1 text-right font-normal">D</th>
                  <th className="pb-1 text-right font-normal">A</th>
                  <th className="pb-1 text-right font-normal">DMG</th>
                  <th className="pb-1 text-right font-normal">PING</th>
                </tr>
              </thead>
              <tbody className="font-mono-t">
                {snap.scoreboard.map((r) => (
                  <tr
                    key={r.name}
                    className="border-t border-[rgba(255,255,255,0.05)]"
                    style={{
                      background: r.isPlayer ? 'rgba(249,115,22,0.10)' : 'transparent',
                      opacity: r.alive ? 1 : 0.45,
                    }}
                  >
                    <td
                      className="py-1 font-semibold"
                      style={{ color: r.isPlayer ? 'var(--orunk-accent)' : 'var(--orunk-fg)' }}
                    >
                      {r.name}
                    </td>
                    <td
                      className="py-1 text-[11px]"
                      style={{ color: r.team === 'CT' ? '#8fc0e8' : '#e8a08f' }}
                    >
                      {r.team}
                    </td>
                    <td className="py-1 text-right">{r.kills}</td>
                    <td className="py-1 text-right text-[var(--orunk-muted)]">{r.deaths}</td>
                    <td className="py-1 text-right text-[var(--orunk-muted)]">{r.assists}</td>
                    <td className="py-1 text-right text-[var(--orunk-muted)]">{r.damage}</td>
                    <td className="py-1 text-right text-[var(--orunk-muted)]">{r.ping}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-3 flex items-center justify-between border-t border-[var(--orunk-border)] pt-2">
              <span className="hud-caption">
                {compact ? 'TAP ANYWHERE TO CLOSE' : 'TAB TO CLOSE · ESC FOR MENU'}
              </span>
              {!compact && (
                <span className="hud-caption">1–5 SWAP · R RELOAD · Q LAST · V SUPPRESSOR</span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
