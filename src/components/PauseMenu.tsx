import { useState } from 'react';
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
}) {  const [tab, setTab] = useState<'menu' | 'settings'>('menu');

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-[rgba(6,5,4,0.82)] p-3 backdrop-blur-sm">
      <div className="panel no-scrollbar max-h-[94vh] w-[min(560px,94vw)] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-[var(--orunk-border)] px-4 py-3">
          <div>
            <div className="hud-caption text-[var(--orunk-accent)]">MATCH PAUSED</div>
            <div className="font-heading text-2xl tracking-[0.14em] text-[var(--orunk-fg)]">
              $1000$ — TACTICAL MENU
            </div>
          </div>
          <div className="flex overflow-hidden rounded-[2px] border border-[var(--orunk-border-strong)]">
            <button
              type="button"
              data-active={tab === 'menu'}
              onClick={() => setTab('menu')}
              className="tactical-btn border-0 px-3 py-1.5 text-[10px]"
            >
              MENU
            </button>
            <button
              type="button"
              data-active={tab === 'settings'}
              onClick={() => setTab('settings')}
              className="tactical-btn border-0 border-l border-[var(--orunk-border)] px-3 py-1.5 text-[10px]"
            >
              SETTINGS
            </button>
          </div>
        </div>

        {tab === 'menu' ? (
          <div className="flex flex-col gap-2 p-4">
            <button
              onClick={onResume}
              className="deploy-btn flex items-center justify-center gap-2 py-3 text-[14px]"
            >
              <Play size={14} /> RESUME MATCH
            </button>
            <button
              onClick={onRestart}
              className="tactical-btn flex items-center justify-center gap-2 py-2.5 text-[12px]"
            >
              <RotateCcw size={13} /> RESTART MATCH
            </button>
            <button
              onClick={() => setTab('settings')}
              className="tactical-btn flex items-center justify-center gap-2 py-2.5 text-[12px]"
            >
              <Settings2 size={13} /> MATCH SETTINGS
            </button>
            {settings.touchControls && onCustomizeControls && (
              <button
                onClick={onCustomizeControls}
                data-testid="pause-customize"
                className="tactical-btn flex items-center justify-center gap-2 py-2.5 text-[12px]"
              >
                <Move3d size={13} /> CUSTOMIZE CONTROLS
              </button>
            )}
            <button
              onClick={onQuit}
              className="tactical-btn flex items-center justify-center gap-2 py-2.5 text-[12px] text-[#e8a08f]"
            >
              <LogOut size={13} /> EXIT TO LOBBY
            </button>
            <div className="mt-2 border-t border-[var(--orunk-border)] pt-2 text-center text-[9px] tracking-[0.16em] text-[var(--orunk-muted)]">
              CHANGING DIFFICULTY, BOT COUNT OR MODE RESTARTS THE MATCH
            </div>
          </div>
        ) : (
          <div className="max-h-[76vh] overflow-y-auto p-4 no-scrollbar">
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
              <Play size={13} /> BACK TO MATCH
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
