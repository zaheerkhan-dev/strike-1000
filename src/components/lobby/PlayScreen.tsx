/**
 * Screen 1 — Flagship `PLAY` Home Screen (CS2 / PUBG / COD Main Lobby).
 *
 * 80% unobstructed full-bleed CT key art with subtle breathing motion and
 * GPU-composited rising embers, zero scrollbars, compact bottom-left Map & Mode
 * card (+ slide-over Match Setup), and one unmistakable bottom-right `PLAY` CTA.
 */
import { ChevronRight, Crosshair, Play, SlidersHorizontal } from 'lucide-react';
import { LOBBY_KEYART_URL } from '../../game/assets/ui/lobby-art-data';
import { mapCard } from '../../game/map/map-list';
import { SKINS } from '../../game/renderer/skins';
import type { MatchMode, MatchSettings } from '../../game/types';
import { WEAPONS } from '../../game/weapons/weapon-specs';
import { skinTriPalette } from './SettingsControls';

const MODE_LABELS: Record<MatchMode, string> = {
  TDM: 'Team Deathmatch',
  ELIMINATION: 'Elimination',
  FFA: 'Free-For-All',
};

const DIFF_LABELS: Record<MatchSettings['difficulty'], string> = {
  low: 'Easy',
  medium: 'Medium',
  high: 'Hard',
  expert: 'Pro',
};

/** Pre-baked GPU ember specs (pure CSS transforms — 0% JS per-frame cost). */
const EMBERS: readonly { left: string; delay: string; dur: string; size: number }[] = [
  { left: '14%', delay: '0s', dur: '7.5s', size: 3 },
  { left: '28%', delay: '-2.4s', dur: '9.2s', size: 2 },
  { left: '44%', delay: '-5.1s', dur: '8.1s', size: 3 },
  { left: '63%', delay: '-1.2s', dur: '6.8s', size: 2 },
  { left: '78%', delay: '-3.8s', dur: '8.9s', size: 3 },
  { left: '89%', delay: '-6.0s', dur: '7.4s', size: 2 },
];

export function PlayScreen({
  settings,
  onChange,
  onDeploy,
  onOpenMatchSetup,
  onOpenArmory,
}: {
  settings: MatchSettings;
  onChange: (s: MatchSettings) => void;
  onDeploy: () => void;
  onOpenMatchSetup: () => void;
  onOpenArmory: () => void;
}) {
  const weapon = WEAPONS[settings.startWeapon];
  const skin = SKINS[settings.skin] ?? SKINS.factory;
  const [c0, c1, c2] = skinTriPalette(skin);

  const squadTag = settings.mode === 'FFA'
    ? `${settings.botCount + 1} Players · ${DIFF_LABELS[settings.difficulty]}`
    : `${settings.allyBots + 1}v${settings.enemyBots} · ${settings.allyBots ? DIFF_LABELS[settings.allyDifficulty] : 'Solo'} vs ${DIFF_LABELS[settings.enemyDifficulty]}`;

  const hasOptic =
    (settings.startWeapon === 2 && (settings.m4Optic ?? true)) ||
    (settings.startWeapon === 1 && (settings.akOptic ?? false));

  return (
    <main className="relative flex flex-1 flex-col justify-end overflow-hidden">
      {/* Full-Bleed Key Art + Cinematic Edge Scrims */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <img
          src={LOBBY_KEYART_URL}
          alt=""
          className="lobby-keyart-img h-full w-full object-cover object-[62%_22%] sm:object-[58%_22%]"
        />
        {/* Left & bottom atmospheric scrims keep floating controls ultra-legible while preserving hero CT */}
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(90deg, rgba(7,9,13,0.82) 0%, rgba(7,9,13,0.36) 36%, rgba(7,9,13,0.06) 66%, rgba(7,9,13,0.32) 100%)',
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(7,9,13,0.55) 0%, transparent 22%, transparent 62%, rgba(7,9,13,0.92) 100%)',
          }}
        />
        {/* Subtle rising fire embers matching the arena braziers */}
        {EMBERS.map((e, idx) => (
          <span
            key={idx}
            className="lobby-ember"
            style={{
              left: e.left,
              width: e.size,
              height: e.size,
              animationDelay: e.delay,
              animationDuration: e.dur,
            }}
          />
        ))}
      </div>

      {/* Bottom Interactive Dock — Clean Left Mode Card + Single Right Flagship PLAY CTA */}
      <div className="relative z-10 flex w-full flex-col gap-3 px-4 pb-4 sm:flex-row sm:items-end sm:justify-between sm:px-7 sm:pb-6">
        {/* Bottom-Left: Compact Map & Mode Card */}
        <section
          aria-label="Match mode and arena"
          className="glass-dock w-full max-w-[366px] overflow-hidden rounded-[8px]"
        >
          <button
            type="button"
            data-testid="open-match-setup"
            onClick={onOpenMatchSetup}
            className="group flex w-full items-center gap-3 p-2.5 text-left transition-colors hover:bg-[rgba(255,255,255,0.04)]"
          >
            <div className="relative h-[58px] w-[96px] shrink-0 overflow-hidden rounded-[5px] border border-[rgba(255,255,255,0.14)]">
              <img
                src={mapCard(settings.map).thumb}
                alt={mapCard(settings.map).name}
                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
              />
            </div>

            <div className="min-w-0 flex-1">
              <div className="font-heading text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--orunk-accent)]">
                {MODE_LABELS[settings.mode]}
              </div>
              <div className="font-heading truncate text-[20px] font-bold uppercase leading-tight tracking-[0.05em] text-[#f8fafc]">
                {mapCard(settings.map).name}
              </div>
              <div className="mt-0.5 text-[11px] text-[#a6b1c2]">
                {squadTag} ·{' '}
                {settings.mode === 'ELIMINATION' ? `First to ${settings.roundLimit}` : `${settings.scoreLimit} Pts`}
              </div>
            </div>

            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border border-[rgba(255,255,255,0.1)] bg-[rgba(255,255,255,0.04)] text-[#cbd5e1] transition-colors group-hover:border-[rgba(245,166,35,0.5)] group-hover:text-[var(--orunk-accent)]">
              <SlidersHorizontal size={14} />
            </div>
          </button>

          {/* Fast 1-Click Mode Switcher Strip */}
          <div className="grid grid-cols-3 border-t border-[rgba(255,255,255,0.08)] bg-[rgba(5,7,11,0.52)]">
            {(
              [
                ['TDM', 'TDM'],
                ['ELIMINATION', 'ELIM'],
                ['FFA', 'FFA'],
              ] as [MatchMode, string][]
            ).map(([mode, short]) => {
              const active = settings.mode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  data-active={active}
                  onClick={() => onChange({ ...settings, mode })}
                  className="min-h-[40px] border-r border-[rgba(255,255,255,0.06)] py-2 font-heading text-[11.5px] font-semibold uppercase tracking-[0.14em] text-[#94a3b8] transition-colors last:border-r-0 hover:bg-[rgba(255,255,255,0.04)] hover:text-white data-[active=true]:bg-[rgba(245,166,35,0.16)] data-[active=true]:text-[var(--orunk-accent)] sm:min-h-0"
                >
                  {short}
                </button>
              );
            })}
          </div>
        </section>

        {/* Bottom-Right: Clickable Active Kit Chip + ONE Unmistakable Flagship PLAY Button */}
        <div className="flex flex-col items-stretch gap-2.5 sm:items-end">
          <button
            type="button"
            data-testid="quick-armory"
            onClick={onOpenArmory}
            className="glass-dock group flex items-center justify-between gap-3 rounded-[6px] px-3.5 py-2 text-left transition-colors hover:border-[rgba(245,166,35,0.45)] sm:min-w-[260px]"
          >
            <div className="flex items-center gap-2.5">
              <Crosshair size={14} className="shrink-0 text-[var(--orunk-accent)]" />
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-heading text-[14px] font-bold uppercase leading-none tracking-[0.06em] text-[#f8fafc]">
                    {weapon.short}
                  </span>
                  <span className="flex h-2.5 w-8 overflow-hidden rounded-[2px] border border-[rgba(0,0,0,0.4)]">
                    <span className="flex-[2]" style={{ backgroundColor: c0 }} />
                    <span className="flex-[1.5]" style={{ backgroundColor: c1 }} />
                    <span className="flex-1" style={{ backgroundColor: c2 }} />
                  </span>
                  <span className="text-[11px] font-medium text-[#cbd5e1]">{skin.name}</span>
                </div>
                <div className="mt-0.5 text-[10.5px] text-[var(--orunk-muted)]">
                  {hasOptic ? 'Red-Dot Mounted' : 'Iron Sights'} ·{' '}
                  {settings.allWeapons ? 'Full Arsenal' : 'Single Weapon'}
                </div>
              </div>
            </div>
            <ChevronRight
              size={15}
              className="shrink-0 text-[var(--orunk-muted)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--orunk-accent)]"
            />
          </button>

          <button
            type="button"
            onClick={onDeploy}
            data-testid="deploy"
            className="deploy-btn flex h-[54px] items-center justify-center gap-2.5 px-10 text-[18px] sm:min-w-[260px]"
          >
            <Play size={17} fill="currentColor" />
            <span>PLAY</span>
          </button>
        </div>
      </div>
    </main>
  );
}
