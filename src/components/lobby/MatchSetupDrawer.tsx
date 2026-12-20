/**
 * Slide-Over Match & Map Setup Drawer (opened from the Home Mode Card).
 *
 * Keeps bot count, bot difficulty, score/round limits, and tactical map overview
 * cleanly tucked away until the player wants to customize match rules.
 */
import { useEffect } from 'react';
import { Lock, X } from 'lucide-react';
import { MAX_COMBATANTS } from '../../game/constants';
import { MAP_VAULT_THUMB_URL } from '../../game/assets/ui/lobby-art-data';
import type { BotDifficulty, MatchMode, MatchSettings } from '../../game/types';
import { Radar } from '../Radar';
import { Segmented, SettingRow, Stepper } from './SettingsControls';

const MODE_CARDS: readonly { id: MatchMode; title: string; desc: string }[] = [
  { id: 'TDM', title: 'Team Deathmatch', desc: 'Continuous combat with fast respawns. First squad to target score wins.' },
  { id: 'ELIMINATION', title: 'Elimination', desc: 'One life per round. First squad to reach target round wins takes the match.' },
  { id: 'FFA', title: 'Free-For-All', desc: 'No teams, continuous action. First operator to target score wins.' },
];

export function MatchSetupDrawer({
  settings,
  onChange,
  onClose,
}: {
  settings: MatchSettings;
  onChange: (s: MatchSettings) => void;
  onClose: () => void;
}) {
  const set = <K extends keyof MatchSettings>(k: K, v: MatchSettings[K]): void =>
    onChange({ ...settings, [k]: v });

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const totalPlayers = settings.botCount + 1;
  const teamSummary =
    settings.mode === 'FFA'
      ? `${totalPlayers} Players`
      : `${Math.ceil(totalPlayers / 2)}v${Math.floor(totalPlayers / 2)} (${totalPlayers} Players)`;

  return (
    <div
      data-testid="match-setup-drawer"
      className="fixed inset-0 z-40 flex bg-[rgba(4,6,10,0.62)] backdrop-blur-[4px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="panel flex h-full w-full max-w-[430px] flex-col rounded-none border-y-0 border-l-0 border-r border-[rgba(255,255,255,0.14)]">
        <div className="h-[2px] w-full bg-gradient-to-r from-[var(--orunk-accent)] to-transparent" />
        <div className="flex items-center justify-between border-b border-[var(--orunk-border)] px-5 py-4">
          <div>
            <h2 className="font-heading text-[22px] font-bold uppercase leading-none tracking-[0.09em] text-[#f8fafc]">
              Match Setup
            </h2>
            <p className="mt-1 text-[11.5px] text-[var(--orunk-muted)]">
              Configure mode, bots, and arena rules
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close match setup"
            className="flex h-9 w-9 items-center justify-center rounded-[4px] border border-[var(--orunk-border)] bg-[rgba(255,255,255,0.04)] text-[#cbd5e1] transition-colors hover:border-[rgba(255,255,255,0.28)] hover:text-white sm:h-8 sm:w-8"
          >
            <X size={16} />
          </button>
        </div>

        <div className="no-scrollbar flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* Active Map Showcase + Coming Soon Slot */}
          <div>
            <div className="panel-title mb-2">Arena</div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1fr_118px]">
              <div className="relative overflow-hidden rounded-[6px] border border-[var(--orunk-accent)] bg-[#0b0e14]">
                <img
                  src={MAP_VAULT_THUMB_URL}
                  alt="Sandstone Vault"
                  className="h-[112px] w-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[rgba(7,9,13,0.92)] via-[rgba(7,9,13,0.25)] to-transparent" />
                <div className="absolute bottom-2.5 left-3 right-3">
                  <div className="font-heading text-[18px] font-bold uppercase leading-none tracking-[0.06em] text-white">
                    Sandstone Vault
                  </div>
                  <div className="mt-0.5 text-[10.5px] text-[#cbd5e1]">
                    Close-quarters arena · Breakable masonry cover
                  </div>
                </div>
              </div>

              <div className="flex flex-col items-center justify-center rounded-[6px] border border-[var(--orunk-border)] bg-[rgba(9,12,17,0.85)] p-1.5">
                <div className="h-[96px] w-[96px]">
                  <Radar blips={[]} />
                </div>
              </div>
            </div>

            <div className="mt-2 flex items-center justify-between rounded-[5px] border border-dashed border-[rgba(255,255,255,0.1)] bg-[rgba(255,255,255,0.02)] px-3 py-2 text-[11px] text-[var(--orunk-muted)]">
              <span className="flex items-center gap-2">
                <Lock size={12} className="opacity-70" />
                More arenas coming soon
              </span>
              <span className="font-heading text-[10px] uppercase tracking-[0.12em] opacity-60">
                Locked
              </span>
            </div>
          </div>

          {/* Game Mode Cards */}
          <div>
            <div className="panel-title mb-2">Game Mode</div>
            <div className="grid grid-cols-1 gap-2">
              {MODE_CARDS.map((m) => {
                const active = settings.mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    data-active={active}
                    onClick={() => set('mode', m.id)}
                    className="skin-card flex-row items-center justify-between px-3.5 py-2.5"
                  >
                    <div>
                      <div className="font-heading text-[14px] font-bold uppercase tracking-[0.07em] text-[#f8fafc]">
                        {m.title}
                      </div>
                      <div className="text-[11px] text-[var(--orunk-muted)]">{m.desc}</div>
                    </div>
                    <span
                      className={`h-2.5 w-2.5 shrink-0 rounded-full border ${
                        active
                          ? 'border-[var(--orunk-accent)] bg-[var(--orunk-accent)] shadow-[0_0_8px_rgba(245,166,35,0.8)]'
                          : 'border-[rgba(255,255,255,0.25)] bg-transparent'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Match Rules */}
          <div className="divide-y divide-[rgba(255,255,255,0.06)] rounded-[6px] border border-[var(--orunk-border)] bg-[rgba(0,0,0,0.22)] px-3.5">
            <SettingRow label="Bot Difficulty" hint="AI reaction speed & aim precision">
              <Segmented<BotDifficulty>
                value={settings.difficulty}
                onChange={(v) => set('difficulty', v)}
                options={[
                  { label: 'LOW', value: 'low' },
                  { label: 'MED', value: 'medium' },
                  { label: 'HIGH', value: 'high' },
                  { label: 'PRO', value: 'expert' },
                ]}
              />
            </SettingRow>

            <SettingRow label="AI Bots" hint={teamSummary}>
              <Stepper
                value={settings.botCount}
                min={1}
                max={MAX_COMBATANTS - 1}
                onChange={(v) => set('botCount', v)}
              />
            </SettingRow>

            {settings.mode === 'ELIMINATION' ? (
              <SettingRow label="Rounds to Win" hint="First squad to reach target rounds">
                <Stepper
                  value={settings.roundLimit}
                  min={3}
                  max={30}
                  onChange={(v) => set('roundLimit', v)}
                />
              </SettingRow>
            ) : (
              <SettingRow label="Target Score" hint="Eliminations needed to win">
                <Stepper
                  value={settings.scoreLimit}
                  min={5}
                  max={100}
                  step={5}
                  onChange={(v) => set('scoreLimit', v)}
                />
              </SettingRow>
            )}

            <SettingRow label="All Weapons" hint="Off locks everyone to the starting weapon">
              <Segmented<'on' | 'off'>
                value={settings.allWeapons ? 'on' : 'off'}
                onChange={(v) => set('allWeapons', v === 'on')}
                options={[
                  { label: 'ON', value: 'on' },
                  { label: 'OFF', value: 'off' },
                ]}
              />
            </SettingRow>
          </div>
        </div>

        <div className="border-t border-[var(--orunk-border)] p-4">
          <button
            type="button"
            onClick={onClose}
            className="tactical-btn w-full py-2.5 text-[12px]"
          >
            Done
          </button>
        </div>
      </aside>
    </div>
  );
}
