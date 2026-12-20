import { useEffect, useState } from 'react';
import { LogOut, Move3d, Play, RotateCcw, Settings2 } from 'lucide-react';
import type { MatchSettings } from '../game/types';
import { SettingsPanel } from './Lobby';

export function PauseMenu({
  settings,
  onChange,
  onResume,
  onRestart,
  onQuit,
  onCustomizeControls,
  onSelectPreset,
  layoutPreset,
}: {
  settings: MatchSettings;
  onChange: (s: MatchSettings) => void;
  onResume: () => void;
  onRestart: () => void;
  onQuit: () => void;
  onCustomizeControls?: () => void;
  onSelectPreset?: (presetId: string) => void;
  layoutPreset?: string;
}) {
  const [tab, setTab] = useState<'menu' | 'settings'>('menu');

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (tab === 'settings') setTab('menu');
      else onResume();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tab, onResume]);

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-[rgba(6,8,12,0.78)] p-3 backdrop-blur-md">
      <div className="panel no-scrollbar max-h-[94vh] w-[min(560px,95vw)] overflow-y-auto overflow-hidden">
        <div className="h-[2px] w-full bg-[var(--orunk-accent)]" />
        <div className="flex items-center justify-between border-b border-[var(--orunk-border)] px-5 py-3.5">
          <div>
            <div className="hud-caption text-[var(--orunk-accent)]">MATCH PAUSED</div>
            <div className="font-heading text-2xl font-bold tracking-[0.12em] text-[#f8fafc]">
              STRIKE<span className="text-[var(--orunk-accent)]">1000</span>
            </div>
          </div>
          <div className="flex overflow-hidden rounded-[4px] border border-[var(--orunk-border-strong)] bg-[rgba(0,0,0,0.3)]">
            <button
              type="button"
              data-active={tab === 'menu'}
              onClick={() => setTab('menu')}
              className="tactical-btn rounded-none border-0 px-3.5 py-1.5 text-[10.5px]"
            >
              MENU
            </button>
            <button
              type="button"
              data-active={tab === 'settings'}
              onClick={() => setTab('settings')}
              className="tactical-btn rounded-none border-0 border-l border-[rgba(255,255,255,0.08)] px-3.5 py-1.5 text-[10.5px]"
            >
              SETTINGS
            </button>
          </div>
        </div>

        {tab === 'menu' ? (
          <div className="flex flex-col gap-2.5 p-5">
            <button
              onClick={onResume}
              className="deploy-btn flex items-center justify-center gap-2 py-3 text-[14px]"
            >
              <Play size={14} fill="currentColor" /> RESUME MATCH
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={onRestart}
                className="tactical-btn flex items-center justify-center gap-2 py-2.5 text-[12px]"
              >
                <RotateCcw size={13} /> RESTART
              </button>
              <button
                onClick={() => setTab('settings')}
                className="tactical-btn flex items-center justify-center gap-2 py-2.5 text-[12px]"
              >
                <Settings2 size={13} /> SETTINGS
              </button>
            </div>
            {settings.touchControls && onCustomizeControls && (
              <button
                onClick={onCustomizeControls}
                data-testid="pause-customize"
                className="tactical-btn flex items-center justify-center gap-2 py-2.5 text-[12px]"
              >
                <Move3d size={13} /> CUSTOMIZE TOUCH CONTROLS
              </button>
            )}
            <button
              onClick={onQuit}
              className="tactical-btn flex items-center justify-center gap-2 border-[rgba(240,90,74,0.28)] py-2.5 text-[12px] text-[#f8a596] hover:border-[#f05a4a] hover:bg-[rgba(240,90,74,0.12)]"
            >
              <LogOut size={13} /> EXIT TO LOBBY
            </button>
            <div className="pt-1 text-center text-[10px] text-[var(--orunk-muted)]">
              Skins, optics, target score, sensitivity, FOV, and audio update live. Mode, bots, all-weapons, or starting weapon changes restart the match.
            </div>
          </div>
        ) : (
          <div className="no-scrollbar max-h-[76vh] overflow-y-auto p-5">
            <SettingsPanel
              settings={settings}
              onChange={onChange}
              onCustomizeControls={onCustomizeControls}
              onSelectPreset={onSelectPreset}
              layoutPreset={layoutPreset}
            />
            <button
              onClick={onResume}
              className="deploy-btn mt-4 flex w-full items-center justify-center gap-2 py-2.5 text-[13px]"
            >
              <Play size={13} fill="currentColor" /> BACK TO MATCH
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
