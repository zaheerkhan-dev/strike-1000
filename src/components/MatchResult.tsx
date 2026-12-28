import { useState } from 'react';
import { Award, Download, LogOut, RotateCcw } from 'lucide-react';
import type { GameEngine } from '../game/engine/game-engine';
import type { HudSnapshot, MatchSettings, ScoreRow, Team } from '../game/types';
import { MAP_META } from '../game/map/active-map';

const TEAM_COLOR: Record<Team, string> = { CT: '#5aa9f0', T: '#f06449' };

function kdRatio(r: ScoreRow): string {
  return (r.deaths > 0 ? r.kills / r.deaths : r.kills).toFixed(2);
}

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
  const isDraw = winner === 'DRAW';
  const teamMode = settings.mode !== 'FFA';
  const winTeam: Team | null =
    !teamMode || isDraw ? null : winner === 'COUNTER-TERRORISTS' ? 'CT' : 'T';
  const winColor = winTeam
    ? TEAM_COLOR[winTeam]
    : !isDraw && winner === 'YOU'
      ? '#f5a623'
      : '#f4f6f8';
  const won = teamMode
    ? !!me && winTeam !== null && me.team === winTeam
    : !isDraw && winner === 'YOU';
  const headline = isDraw
    ? 'MATCH DRAW'
    : won
      ? 'VICTORY'
      : 'DEFEAT';
  const subline = isDraw
    ? 'Scores finished level'
    : teamMode
      ? `${winner} took the match`
      : won
        ? 'You finished #1 in Free-For-All'
        : `${winner} won Free-For-All`;
  const scoreWord = settings.mode === 'ELIMINATION' ? 'ROUNDS' : teamMode ? 'SCORE' : 'KILLS';
  const pad = compact ? 'px-1.5 py-1' : 'px-2.5 py-1.5';

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-[rgba(6,8,12,0.88)] px-3 py-4 backdrop-blur-md">
      <div
        className={`panel no-scrollbar w-[min(680px,96vw)] overflow-y-auto overflow-hidden ${
          compact ? 'max-h-[94vh]' : 'max-h-[92vh]'
        }`}
      >
        <div className="h-[3px] w-full" style={{ background: winColor }} />
        <div className={compact ? 'p-4' : 'p-6'}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <span className="hud-caption" style={{ color: winColor }}>
                {settings.mode} · {MAP_META.designation}
              </span>
              <div
                className={`font-heading mt-0.5 font-bold leading-none tracking-[0.14em] ${
                  compact ? 'text-3xl' : 'text-5xl'
                }`}
                style={{ color: winColor }}
              >
                {headline}
              </div>
              <div className="mt-1 text-[12px] text-[var(--orunk-muted)]">{subline}</div>
              {snap.mansion && snap.mansion.daresDone.length > 0 && (
                <div className="mt-1.5 text-[13px] font-semibold text-[#ffd166]">Dares done: {snap.mansion.daresDone.join(', ')}</div>
              )}
            </div>

            {mvp && mvp.kills > 0 && (
              <div className="hud-pill flex items-center gap-2 px-3 py-2">
                <Award size={15} className="text-[var(--orunk-accent)]" />
                <div>
                  <div className="hud-caption text-[8.5px] text-[var(--orunk-accent)]">MATCH MVP</div>
                  <div className="font-heading text-[15px] font-bold leading-none text-[#f8fafc]">
                    {mvp.name}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Score summary banner */}
          <div className="mt-5 grid grid-cols-[1fr_auto_1fr] items-stretch gap-2">
            <div
              className="relative flex flex-col items-center overflow-hidden rounded-[5px] border py-2"
              style={{
                borderColor: `${TEAM_COLOR.CT}44`,
                background: 'rgba(90,169,240,0.1)',
                opacity: teamMode ? (winTeam === 'CT' ? 1 : winTeam === null ? 0.88 : 0.6) : 1,
              }}
            >
              <div className="absolute inset-x-0 bottom-0 h-[2px]" style={{ background: TEAM_COLOR.CT }} />
              <span className="hud-caption" style={{ color: TEAM_COLOR.CT }}>
                {teamMode ? 'CT' : 'YOU'}
              </span>
              <span className="hud-value text-3xl font-bold text-[#f8fafc]">
                {teamMode ? snap.scoreCT : snap.playerKills}
              </span>
            </div>

            <div className="flex min-w-[78px] flex-col items-center justify-center px-1">
              <span className="hud-caption">{scoreWord}</span>
              <span className="font-heading mt-0.5 text-[12px] font-bold tracking-[0.2em] text-[#f4f6f8]">
                FINAL
              </span>
              <span className="font-mono-t text-[9px] text-[var(--orunk-muted)]">
                {settings.mode === 'ELIMINATION'
                  ? `FIRST TO ${settings.roundLimit} · R${snap.round}`
                  : `FIRST TO ${settings.scoreLimit}`}
              </span>
            </div>

            <div
              className="relative flex flex-col items-center overflow-hidden rounded-[5px] border py-2"
              style={{
                borderColor: `${TEAM_COLOR.T}44`,
                background: 'rgba(240,100,73,0.1)',
                opacity: teamMode ? (winTeam === 'T' ? 1 : winTeam === null ? 0.88 : 0.6) : 1,
              }}
            >
              <div className="absolute inset-x-0 bottom-0 h-[2px]" style={{ background: TEAM_COLOR.T }} />
              <span className="hud-caption" style={{ color: TEAM_COLOR.T }}>
                {teamMode ? 'T' : snap.leaderName === 'YOU' ? snap.runnerUpName : snap.leaderName}
              </span>
              <span className="hud-value text-3xl font-bold text-[#f8fafc]">
                {teamMode ? snap.scoreT : snap.leaderName === 'YOU' ? snap.runnerUpKills : snap.leaderKills}
              </span>
            </div>
          </div>

          {/* Scoreboard table */}
          <div className="no-scrollbar mt-4 overflow-x-auto">
            <table className="w-full min-w-[380px] border-collapse text-left">
            <thead>
              <tr className="hud-caption border-b border-[var(--orunk-border)]">
                <th className="w-7 pb-1.5 font-semibold">#</th>
                <th className="pb-1.5 font-semibold">Player</th>
                {teamMode && <th className="w-11 pb-1.5 text-center font-semibold">Side</th>}
                <th className="w-9 pb-1.5 text-right font-semibold">K</th>
                <th className="w-9 pb-1.5 text-right font-semibold">D</th>
                <th className="w-9 pb-1.5 text-right font-semibold">A</th>
                <th className="w-12 pb-1.5 text-right font-semibold">DMG</th>
                <th className="w-11 pb-1.5 text-right font-semibold">K/D</th>
              </tr>
            </thead>
            <tbody className="font-mono-t text-[12px]">
              {rows.map((r, i) => {
                const isMvp = mvp === r && r.kills > 0;
                const rowColor = teamMode
                  ? TEAM_COLOR[r.team]
                  : r.isPlayer
                    ? 'var(--orunk-accent)'
                    : 'rgba(148,163,184,0.6)';
                return (
                  <tr
                    key={`${r.name}-${i}`}
                    className="border-b border-[rgba(255,255,255,0.04)]"
                    style={{
                      background: r.isPlayer ? 'rgba(245,166,35,0.12)' : 'transparent',
                      borderLeft: teamMode
                        ? `2px solid ${TEAM_COLOR[r.team]}${r.isPlayer ? '' : '66'}`
                        : `2px solid ${rowColor}`,
                    }}
                  >
                    <td className={`${pad} text-[10px] text-[var(--orunk-muted)]`}>
                      {String(i + 1).padStart(2, '0')}
                    </td>
                    <td
                      className={`${pad} font-semibold`}
                      style={{ color: r.isPlayer ? 'var(--orunk-accent)' : '#f4f6f8' }}
                    >
                      {r.name}
                      {isMvp && (
                        <span className="ml-1.5 rounded-[2px] bg-[rgba(245,166,35,0.2)] px-1 py-[1px] font-heading text-[8.5px] font-bold tracking-[0.1em] text-[var(--orunk-accent)]">
                          MVP
                        </span>
                      )}
                    </td>
                    {teamMode && (
                      <td
                        className={`${pad} text-center text-[10px] font-semibold`}
                        style={{ color: TEAM_COLOR[r.team] }}
                      >
                        {r.team}
                      </td>
                    )}
                    <td className={`${pad} text-right font-semibold text-[#f8fafc]`}>{r.kills}</td>
                    <td className={`${pad} text-right text-[var(--orunk-muted)]`}>{r.deaths}</td>
                    <td className={`${pad} text-right text-[var(--orunk-muted)]`}>{r.assists}</td>
                    <td className={`${pad} text-right text-[11px] text-[#cbd5e1]`}>{r.damage}</td>
                    <td className={`${pad} text-right text-[11px] text-[var(--orunk-muted)]`}>
                      {kdRatio(r)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>

          {me && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-[var(--orunk-border)] bg-[rgba(255,255,255,0.03)] px-3 py-2">
              <span className="hud-caption">YOUR MATCH</span>
              <span className="font-mono-t text-[12px]">
                <span className="font-semibold text-[#f8fafc]">{me.kills}</span>
                <span className="text-[var(--orunk-muted)]"> K · </span>
                <span className="font-semibold text-[#f8fafc]">{me.deaths}</span>
                <span className="text-[var(--orunk-muted)]"> D · </span>
                <span className="font-semibold text-[#f8fafc]">{me.assists}</span>
                <span className="text-[var(--orunk-muted)]"> A · </span>
                <span className="font-semibold text-[#f8fafc]">{me.damage}</span>
                <span className="text-[var(--orunk-muted)]"> DMG · </span>
                <span className="font-bold text-[var(--orunk-accent)]">{kdRatio(me)}</span>
                <span className="text-[var(--orunk-muted)]"> K/D</span>
              </span>
            </div>
          )}

          {engine.hasClip && (
            <button onClick={() => engine.saveClip()} className="tactical-btn mt-4 flex w-full items-center justify-center gap-2 py-2.5 text-[12px]">
              <Download size={14} /> SAVE BEST PLAY VIDEO
            </button>
          )}

          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button onClick={onRematch} className="deploy-btn flex items-center justify-center gap-2 py-2.5 text-[13px]">
              <RotateCcw size={14} /> PLAY AGAIN
            </button>
            <button onClick={onQuit} className="tactical-btn flex items-center justify-center gap-2 py-2.5 text-[12px]">
              <LogOut size={14} /> LOBBY
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
