import { useState } from 'react';
import type { GameEngine } from '../game/engine/game-engine';
import type { HudSnapshot, MatchSettings, ScoreRow, Team } from '../game/types';
import { MAP_META } from '../game/map/map-1000';

const TEAM_COLOR: Record<Team, string> = { CT: '#8fc0e8', T: '#e8a08f' };

/** Deaths are the denominator — an untouched run reads as the kill count. */
function kdRatio(r: ScoreRow): string {
  return (r.deaths > 0 ? r.kills / r.deaths : r.kills).toFixed(2);
}

/**
 * Post-match summary. `endMatch()` pauses the engine in the same tick it reports
 * the winner, so one snapshot on mount is the frozen final board — nothing has
 * to be threaded through the `onMatchOver` payload.
 */
export function MatchResult({
  engine,
  winner,
  settings,
  compact = false,
  onRematch,
  onQuit,
}: {
  engine: GameEngine;
  winner: string;
  settings: MatchSettings;
  compact?: boolean;
  onRematch: () => void;
  onQuit: () => void;
}) {
  const [snap] = useState<HudSnapshot>(() => engine.getSnapshot(true));

  const rows = snap.scoreboard;
  const me = rows.find((r) => r.isPlayer);
  const mvp = rows[0];
  /* Rounds can run out level, so the result is not always a win for someone. */
  const isDraw = winner === 'DRAW';
  const teamMode = settings.mode !== 'FFA';
  const winTeam: Team | null =
    !teamMode || isDraw ? null : winner === 'COUNTER-TERRORISTS' ? 'CT' : 'T';
  const winColor = winTeam
    ? TEAM_COLOR[winTeam]
    : !isDraw && winner === 'YOU'
      ? 'var(--orunk-accent)'
      : '#e8dcc6';
  const won = teamMode
    ? !!me && winTeam !== null && me.team === winTeam
    : !isDraw && winner === 'YOU';
  const headline = isDraw
    ? 'MATCH DRAWN'
    : teamMode
      ? `${winner} WIN`
      : `${winner} ${winner === 'YOU' ? 'WIN' : 'WINS'}`;
  const outcome = isDraw
    ? 'THE MATCH ENDED LEVEL'
    : teamMode
      ? won
        ? 'YOUR TEAM TOOK THE MATCH'
        : 'YOUR TEAM LOST THE MATCH'
      : won
        ? 'YOU FINISHED #1 IN FREE-FOR-ALL'
        : `${winner} TOOK FREE-FOR-ALL`;
  const scoreWord = settings.mode === 'ELIMINATION' ? 'ROUNDS' : teamMode ? 'SCORE' : 'KILLS';
  const pad = compact ? 'px-1.5 py-1' : 'px-2 py-[5px]';

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-[rgba(6,5,4,0.90)] px-3 py-4">
      <div
        className={`panel w-[min(660px,96vw)] overflow-y-auto ${
          compact ? 'max-h-[94vh] p-3' : 'max-h-[92vh] p-5'
        }`}
      >
        <div
          className="h-[2px] w-full"
          style={{ background: `linear-gradient(90deg, ${winColor}, rgba(0,0,0,0))` }}
        />

        <div className="mt-3 flex items-start justify-between gap-3">
          <span className="hud-caption text-[var(--orunk-accent)]">MATCH COMPLETE</span>
          <span className="hud-caption text-right text-[9px]">
            {settings.mode} · {MAP_META.sheet} · {MAP_META.designation}
          </span>
        </div>

        <div
          className={`font-heading mt-1 leading-none tracking-[0.14em] ${
            compact ? 'text-2xl' : 'text-3xl sm:text-4xl'
          }`}
          style={{ color: winColor }}
        >
          {headline}
        </div>

        <div
          className="hud-caption mt-1.5"
          style={{ color: won ? 'var(--orunk-accent)' : 'var(--orunk-muted)' }}
        >
          {outcome}
        </div>

        {/* ------------------------------------------------------ final score */}
        <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-stretch gap-1.5">
          <div
            className="flex flex-col items-center border py-1.5"
            style={{
              borderColor: `${TEAM_COLOR.CT}55`,
              background: 'rgba(91,155,213,0.10)',
              opacity: teamMode ? (winTeam === 'CT' ? 1 : winTeam === null ? 0.85 : 0.62) : 1,
            }}
          >
            <span className="hud-caption" style={{ color: TEAM_COLOR.CT }}>
              {teamMode ? 'CT' : 'YOU'}
            </span>
            <span className="hud-value text-2xl font-bold" style={{ color: '#cfe6fa' }}>
              {teamMode ? snap.scoreCT : snap.playerKills}
            </span>
          </div>

          <div className="flex min-w-[74px] flex-col items-center justify-center px-1">
            <span className="hud-caption">{scoreWord}</span>
            <span className="font-heading mt-0.5 text-[10px] tracking-[0.24em] text-[var(--orunk-fg)]">
              FINAL
            </span>
            <span className="hud-caption mt-0.5 text-[8px] opacity-70">
              {settings.mode === 'ELIMINATION' ? `ROUND ${snap.round}` : `LIMIT ${settings.scoreLimit}`}
            </span>
          </div>

          <div
            className="flex flex-col items-center border py-1.5"
            style={{
              borderColor: `${TEAM_COLOR.T}55`,
              background: 'rgba(224,103,74,0.10)',
              opacity: teamMode ? (winTeam === 'T' ? 1 : winTeam === null ? 0.85 : 0.62) : 1,
            }}
          >
            <span className="hud-caption" style={{ color: TEAM_COLOR.T }}>
              {teamMode ? 'T' : snap.leaderName === 'YOU' ? snap.runnerUpName : snap.leaderName}
            </span>
            <span className="hud-value text-2xl font-bold" style={{ color: '#f7d0c6' }}>
              {teamMode ? snap.scoreT : snap.leaderName === 'YOU' ? snap.runnerUpKills : snap.leaderKills}
            </span>
          </div>
        </div>

        {/* -------------------------------------------------------- scoreboard */}
        <table className="mt-4 w-full border-collapse text-left">
          <thead>
            <tr className="hud-caption">
              <th className="w-6 pb-1 font-normal">#</th>
              <th className="pb-1 font-normal">OPERATOR</th>
              <th className="w-10 pb-1 text-center font-normal">TEAM</th>
              <th className="w-9 pb-1 text-right font-normal">K</th>
              <th className="w-9 pb-1 text-right font-normal">D</th>
              <th className="w-9 pb-1 text-right font-normal">A</th>
              <th className="w-12 pb-1 text-right font-normal">DMG</th>
              <th className="w-11 pb-1 text-right font-normal">K/D</th>
            </tr>
          </thead>
          <tbody className="font-mono-t text-[12px]">
            {rows.map((r, i) => {
              const isMvp = mvp === r && r.kills > 0;
              return (
                <tr
                  key={`${r.name}-${i}`}
                  style={{
                    background: r.isPlayer ? 'rgba(249,115,22,0.10)' : 'transparent',
                    borderLeft: `2px solid ${TEAM_COLOR[r.team]}${r.isPlayer ? '' : '66'}`,
                  }}
                >
                  <td className={`${pad} text-[10px] text-[var(--orunk-muted)]`}>
                    {String(i + 1).padStart(2, '0')}
                  </td>
                  <td
                    className={`${pad} font-semibold`}
                    style={{ color: r.isPlayer ? 'var(--orunk-accent)' : 'var(--orunk-fg)' }}
                  >
                    {r.name}
                    {isMvp && (
                      <span className="hud-caption ml-1.5 text-[8px] text-[#ffd08a]">MVP</span>
                    )}
                  </td>
                  <td
                    className={`${pad} text-center text-[10px]`}
                    style={{ color: TEAM_COLOR[r.team] }}
                  >
                    {r.team}
                  </td>
                  <td className={`${pad} text-right font-semibold text-[var(--orunk-fg)]`}>
                    {r.kills}
                  </td>
                  <td className={`${pad} text-right text-[var(--orunk-muted)]`}>{r.deaths}</td>
                  <td className={`${pad} text-right text-[var(--orunk-muted)]`}>{r.assists}</td>
                  <td className={`${pad} text-right text-[11px] text-[#c8bda8]`}>{r.damage}</td>
                  <td className={`${pad} text-right text-[11px] text-[var(--orunk-muted)]`}>
                    {kdRatio(r)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {/* ------------------------------------------------------ personal line */}
        {me && (
          <div className="mt-3 flex items-center justify-between border-t border-[var(--orunk-border)] pt-2">
            <span className="hud-caption">YOUR MATCH</span>
            <span className="font-mono-t text-[12px]">
              <span className="text-[var(--orunk-fg)]">{me.kills}</span>
              <span className="text-[var(--orunk-muted)]"> K / </span>
              <span className="text-[var(--orunk-fg)]">{me.deaths}</span>
              <span className="text-[var(--orunk-muted)]"> D · </span>
              <span className="text-[var(--orunk-fg)]">{me.assists}</span>
              <span className="text-[var(--orunk-muted)]"> A · </span>
              <span className="text-[var(--orunk-fg)]">{me.damage}</span>
              <span className="text-[var(--orunk-muted)]"> DMG · </span>
              <span className="text-[var(--orunk-accent)]">{kdRatio(me)}</span>
              <span className="text-[var(--orunk-muted)]"> K/D</span>
            </span>
          </div>
        )}

        <div className="mt-3 flex flex-col gap-2">
          <button onClick={onRematch} className="deploy-btn py-2.5 text-[13px]">
            REMATCH
          </button>
          <button onClick={onQuit} className="tactical-btn py-2.5 text-[12px]">
            RETURN TO LOBBY
          </button>
        </div>
      </div>
    </div>
  );
}
