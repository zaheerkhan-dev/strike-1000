/**
 * Persistent 56px Game Top Navigation Bar (CS2 / PUBG / COD flagship style).
 *
 * Strictly zero badge clutter: Brand Wordmark left · 3 primary game screens center
 * (`PLAY`, `ARMORY`, `OPERATOR`) · clean `SETTINGS` icon button right.
 */
import { Crosshair, Play, Settings, Shield } from 'lucide-react';

export type LobbyScreenId = 'play' | 'armory' | 'operator';

const NAV_ITEMS: readonly { id: LobbyScreenId; label: string; icon: React.ReactNode }[] = [
  { id: 'play', label: 'PLAY', icon: <Play size={13} fill="currentColor" /> },
  { id: 'armory', label: 'ARMORY', icon: <Crosshair size={14} /> },
  { id: 'operator', label: 'OPERATOR', icon: <Shield size={14} /> },
];

export function LobbyTopBar({
  screen,
  onSelectScreen,
  onOpenSettings,
  settingsOpen,
}: {
  screen: LobbyScreenId;
  onSelectScreen: (next: LobbyScreenId) => void;
  onOpenSettings: () => void;
  settingsOpen: boolean;
}) {
  return (
    <header className="lobby-topbar relative z-30 flex h-[56px] shrink-0 items-center justify-between gap-1 px-2.5 sm:gap-2 sm:px-7">
      {/* Left: Crisp Game Title Wordmark */}
      <button
        type="button"
        onClick={() => onSelectScreen('play')}
        className="group flex shrink-0 items-center gap-1.5 text-left focus:outline-none sm:gap-2.5"
      >
        <span className="h-2 w-2 rounded-full bg-[var(--orunk-accent)] shadow-[0_0_12px_rgba(245,166,35,0.9)]" />
        <span className="font-heading text-[19px] font-bold leading-none tracking-[0.07em] text-[#f8fafc] sm:text-[27px] sm:tracking-[0.08em]">
          STRIKE<span className="text-[var(--orunk-accent)]">1000</span>
        </span>
      </button>

      {/* Center: Primary Multi-Screen Game Navigation */}
      <nav aria-label="Main navigation" className="flex h-full min-w-0 items-stretch gap-0.5 sm:gap-2">
        {NAV_ITEMS.map((item) => {
          const active = screen === item.id && !settingsOpen;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`nav-${item.id}`}
              data-active={active}
              onClick={() => onSelectScreen(item.id)}
              className="game-nav-tab flex items-center gap-1.5 px-2 text-[12px] tracking-[0.1em] sm:gap-2 sm:px-5 sm:text-[13px] sm:tracking-[0.16em]"
            >
              <span className={`hidden sm:inline-flex ${active ? 'text-[var(--orunk-accent)]' : 'opacity-70'}`}>
                {item.icon}
              </span>
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Right: Quiet Settings Button */}
      <button
        type="button"
        data-testid="nav-settings"
        data-active={settingsOpen}
        onClick={onOpenSettings}
        aria-label="Settings"
        className="flex min-h-[38px] shrink-0 items-center gap-2 rounded-[5px] border border-[rgba(255,255,255,0.12)] bg-[rgba(12,15,21,0.62)] px-2.5 py-1.5 font-heading text-[12px] font-semibold uppercase tracking-[0.14em] text-[#e2e8f0] transition-colors hover:border-[rgba(245,166,35,0.55)] hover:bg-[rgba(245,166,35,0.12)] hover:text-white data-[active=true]:border-[var(--orunk-accent)] data-[active=true]:bg-[rgba(245,166,35,0.18)] data-[active=true]:text-[var(--orunk-accent)] sm:px-3"
      >
        <Settings size={15} />
        <span className="hidden sm:inline">SETTINGS</span>
      </button>
    </header>
  );
}
