/**
 * Shared Lobby & PauseMenu settings primitives + reusable `SettingsPanel`.
 *
 * Clean, zero-noise controls (`Row`, `Segmented`, `Stepper`, `Slider`) shared
 * between the Lobby Settings modal, Match Setup drawer, and in-match `PauseMenu`.
 */
import { useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Gamepad2,
  Sliders,
  Smartphone,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { isTouchDevice } from '../../game/input/touch-input';
import { MAX_BOTS } from '../../game/constants';
import type { BotDifficulty, MatchMode, MatchSettings, WeaponId } from '../../game/types';
import { KNIFE, WEAPON_ORDER, WEAPONS } from '../../game/weapons/weapon-specs';
import { SKINS, SKIN_ORDER, type SkinDef } from '../../game/renderer/skins';
import { MobileSettings } from '../MobileSettings';

export function SettingRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <div className="font-heading text-[12.5px] font-semibold uppercase tracking-[0.09em] text-[#f4f6f8]">
          {label}
        </div>
        {hint && <div className="mt-0.5 text-[11px] leading-tight text-[var(--orunk-muted)]">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: { label: string; value: T }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex overflow-hidden rounded-[4px] border border-[var(--orunk-border-strong)] bg-[rgba(0,0,0,0.34)]">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          aria-pressed={o.value === value}
          data-active={o.value === value}
          onClick={() => onChange(o.value)}
          className="tactical-btn min-h-[30px] rounded-none border-0 border-r border-[rgba(255,255,255,0.06)] px-2.5 py-1.5 text-[10.5px] last:border-r-0"
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Stepper({
  value,
  min,
  max,
  step = 1,
  onChange,
  suffix,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  suffix?: string;
}) {
  return (
    <div className="flex items-center overflow-hidden rounded-[4px] border border-[var(--orunk-border-strong)] bg-[rgba(0,0,0,0.34)]">
      <button
        type="button"
        className="tactical-btn min-h-[30px] rounded-none border-0 px-2.5 py-1.5"
        onClick={() => onChange(Math.max(min, value - step))}
        disabled={value <= min}
        aria-label="decrease"
      >
        <ChevronLeft size={13} />
      </button>
      <span className="font-mono-t min-w-[50px] px-1 text-center text-[11.5px] font-semibold text-[#f4f6f8]">
        {value}
        {suffix ?? ''}
      </span>
      <button
        type="button"
        className="tactical-btn min-h-[30px] rounded-none border-0 px-2.5 py-1.5"
        onClick={() => onChange(Math.min(max, value + step))}
        disabled={value >= max}
        aria-label="increase"
      >
        <ChevronRight size={13} />
      </button>
    </div>
  );
}

export function Slider({
  value,
  min,
  max,
  step,
  onChange,
  format,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  format: (v: number) => string;
}) {
  const pct = ((value - min) / Math.max(1e-6, max - min)) * 100;
  return (
    <div className="flex items-center gap-2.5">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-[120px]"
        style={{
          background: `linear-gradient(90deg, var(--orunk-accent) ${pct}%, rgba(255,255,255,0.14) ${pct}%)`,
        }}
      />
      <span className="font-mono-t w-11 text-right text-[11px] font-semibold text-[var(--orunk-accent)]">
        {format(value)}
      </span>
    </div>
  );
}

export function skinTriPalette(skin: SkinDef): [string, string, string] {
  if (skin.zones) {
    const toCss = (c: readonly [number, number, number]): string => `rgb(${c[0]},${c[1]},${c[2]})`;
    return [toCss(skin.zones[0]), toCss(skin.zones[1]), toCss(skin.zones[2])];
  }
  const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;
  return [hex(skin.proc.metal), hex(skin.proc.wood), hex(skin.proc.steel)];
}

export const DESKTOP_BINDS: readonly [string, string][] = [
  ['WASD', 'Move'],
  ['CTRL / C', 'Crouch'],
  ['SPACE', 'Jump'],
  ['SHIFT', 'Silent Walk'],
  ['LMB / RMB', 'Fire / ADS'],
  ['1–6', 'Guns'],
  ['Q', 'Knife, and back'],
  ['7–9 / G', 'Grenades'],
  ['B', 'Fire Bomb'],
  ['R', 'Reload'],
  ['V', 'Suppressor'],
  ['TAB / ESC', 'Scoreboard / Menu'],
];

export const TOUCH_BINDS: readonly [string, string][] = [
  ['STICK', 'Move'],
  ['DRAG', 'Aim'],
  ['FIRE', 'Shoot'],
  ['ZOOM', 'ADS / Scope'],
  ['CROUCH', 'Duck'],
  ['JUMP', 'Hop'],
  ['RELOAD', 'Reload'],
  ['KNIFE', 'Knife, and back'],
];

const levels: { label: string; value: BotDifficulty }[] = [
  { label: 'EASY', value: 'low' },
  { label: 'MED', value: 'medium' },
  { label: 'HARD', value: 'high' },
  { label: 'PRO', value: 'expert' },
];

export function BotControls({ settings, onChange }: {
  settings: MatchSettings;
  onChange: (next: MatchSettings) => void;
}) {
  const { mode, allyBots, enemyBots, botCount } = settings;
  const ffa = mode === 'FFA';
  const total = ffa ? botCount : allyBots + enemyBots;
  function group(label: string, count: 'allyBots' | 'enemyBots' | 'botCount',
    difficulty: 'allyDifficulty' | 'enemyDifficulty' | 'difficulty', min: number, max: number) {
    return (
      <div role="group" aria-label={label} className="pb-3">
        <SettingRow label={label} hint={count === 'allyBots' ? 'Set to 0 to play solo' : undefined}>
          <Stepper value={settings[count]} min={min} max={max}
            onChange={(v) => onChange({ ...settings, [count]: v })} />
        </SettingRow>
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="text-[11px] text-[var(--orunk-muted)]">Difficulty</span>
          <Segmented options={levels} value={settings[difficulty]}
            onChange={(v) => onChange({ ...settings, [difficulty]: v })} />
        </div>
      </div>
    );
  }
  return (
    <>
      <div aria-live="polite" className="py-2 text-xs text-[var(--orunk-accent)]">
        {ffa ? `${total + 1} players` : `${allyBots + 1}v${enemyBots} including you`} · {total}/{MAX_BOTS} bots
      </div>
      {ffa ? group('Bots', 'botCount', 'difficulty', 1, MAX_BOTS) : (
        <>
          {group('Friendly bots', 'allyBots', 'allyDifficulty', 0, MAX_BOTS - enemyBots)}
          {group('Enemy bots', 'enemyBots', 'enemyDifficulty', 1, MAX_BOTS - allyBots)}
        </>
      )}
    </>
  );
}

/* ------------------------------------------- PauseMenu-compatible panel */

type PauseSettingsTab = 'match' | 'controls' | 'system' | 'mobile';

export function EventSettings({
  settings,
  onChange,
  paused = false,
}: {
  settings: MatchSettings;
  onChange: (s: MatchSettings) => void;
  paused?: boolean;
}) {
  if (settings.map !== 'long-second') return null;
  return (
    <>
      <SettingRow
        label="Nuclear event"
        hint={paused ? 'Changing this restarts the match' : 'Siren, detonation and frozen mansion'}
      >
        <Segmented<'on' | 'off'>
          value={settings.nuclearEvent ? 'on' : 'off'}
          onChange={(v) =>
            onChange({
              ...settings,
              nuclearEvent: v === 'on',
              silly: v === 'off' && settings.silly !== 'stopwatch' ? 'off' : settings.silly,
            })
          }
          options={[
            { label: 'ON', value: 'on' },
            { label: 'OFF', value: 'off' },
          ]}
        />
      </SettingRow>
      <SettingRow
        label="Time machine"
        hint={settings.nuclearEvent ? 'Available after the blast' : 'Available from the start'}
      >
        <Segmented<'on' | 'off'>
          value={settings.timeMachine ? 'on' : 'off'}
          onChange={(v) => onChange({ ...settings, timeMachine: v === 'on' })}
          options={[
            { label: 'ON', value: 'on' },
            { label: 'OFF', value: 'off' },
          ]}
        />
      </SettingRow>
    </>
  );
}

/**
 * Compact tabbed settings panel used inside the in-match `PauseMenu`.
 * Preserves live in-match weapon finish, optic, aim, graphics, audio & touch controls.
 */
export function SettingsPanel({
  settings,
  onChange,
  onCustomizeControls,
  onSelectPreset,
  layoutPreset,
}: {
  settings: MatchSettings;
  onChange: (s: MatchSettings) => void;
  onCustomizeControls?: () => void;
  onSelectPreset?: (presetId: string) => void;
  layoutPreset?: string;
}) {
  const [tab, setTab] = useState<PauseSettingsTab>('controls');
  const set = <K extends keyof MatchSettings>(k: K, v: MatchSettings[K]): void =>
    onChange({ ...settings, [k]: v });
  const showTouchOption = settings.touchControls || isTouchDevice();

  const tabs: { id: PauseSettingsTab; label: string; icon: React.ReactNode }[] = [
    { id: 'controls', label: 'Controls', icon: <Crosshair size={12} /> },
    { id: 'system', label: 'Video & Audio', icon: <Sliders size={12} /> },
    { id: 'match', label: 'Match', icon: <Gamepad2 size={12} /> },
    ...(settings.touchControls
      ? [{ id: 'mobile' as PauseSettingsTab, label: 'Touch', icon: <Smartphone size={12} /> }]
      : []),
  ];

  const activeTab: PauseSettingsTab = tab === 'mobile' && !settings.touchControls ? 'controls' : tab;

  return (
    <div>
      <div className="no-scrollbar mb-2 flex items-center gap-1 overflow-x-auto border-b border-[var(--orunk-border)]">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            data-active={activeTab === t.id}
            onClick={() => setTab(t.id)}
            className="lobby-tab flex shrink-0 items-center gap-1.5 whitespace-nowrap"
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {activeTab === 'controls' && (
        <div className="divide-y divide-[rgba(255,255,255,0.05)]">
          {!settings.touchControls && (
            <SettingRow label="Mouse Sensitivity">
              <Slider
                value={settings.sensitivity}
                min={0.4}
                max={6}
                step={0.1}
                onChange={(v) => set('sensitivity', v)}
                format={(v) => v.toFixed(1)}
              />
            </SettingRow>
          )}
          <SettingRow label="Scope / ADS Sensitivity" hint="Speed multiplier while zoomed">
            <Slider
              value={settings.zoomSensRatio}
              min={0.4}
              max={1.6}
              step={0.05}
              onChange={(v) => set('zoomSensRatio', v)}
              format={(v) => v.toFixed(2)}
            />
          </SettingRow>
          <SettingRow label="Field of View" hint="Camera view angle (75° – 105°)">
            <Slider
              value={settings.baseFov}
              min={75}
              max={105}
              step={1}
              onChange={(v) => set('baseFov', v)}
              format={(v) => `${Math.round(v)}°`}
            />
          </SettingRow>
          {showTouchOption && (
            <SettingRow label="Touch Controls" hint="On-screen joystick & mobile action pads">
              <Segmented<'on' | 'off'>
                value={settings.touchControls ? 'on' : 'off'}
                onChange={(v) => set('touchControls', v === 'on')}
                options={[
                  { label: 'ON', value: 'on' },
                  { label: 'OFF', value: 'off' },
                ]}
              />
            </SettingRow>
          )}
        </div>
      )}

      {activeTab === 'system' && (
        <div className="divide-y divide-[rgba(255,255,255,0.05)]">
          <SettingRow label="Graphics Quality" hint="Lighting detail, texture sharpness & effects">
            <Segmented<'turbo' | 'balanced' | 'high' | 'ultra'>
              value={settings.graphics}
              onChange={(v) => set('graphics', v)}
              options={[
                { label: 'LOW', value: 'turbo' },
                { label: 'MED', value: 'balanced' },
                { label: 'HIGH', value: 'high' },
                { label: 'ULTRA', value: 'ultra' },
              ]}
            />
          </SettingRow>
          <SettingRow label="Music">
            <Slider value={settings.music} min={0} max={1} step={0.05} onChange={(v) => set('music', v)} format={(v) => `${Math.round(v * 100)}%`} />
          </SettingRow>
          <SettingRow label="Master Volume">
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="tactical-btn p-1.5"
                onClick={() => set('muted', !settings.muted)}
                aria-label="mute"
              >
                {settings.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
              </button>
              <Slider
                value={settings.volume}
                min={0}
                max={1}
                step={0.05}
                onChange={(v) => set('volume', v)}
                format={(v) => `${Math.round(v * 100)}%`}
              />
            </div>
          </SettingRow>
          <SettingRow label="Reduced effects" hint="Softer explosion flash, no screen shake">
            <Segmented<'on' | 'off'>
              value={settings.reducedFx ? 'on' : 'off'}
              onChange={(v) => set('reducedFx', v === 'on')}
              options={[
                { label: 'ON', value: 'on' },
                { label: 'OFF', value: 'off' },
              ]}
            />
          </SettingRow>
          {!settings.touchControls && (
            <SettingRow label="Full Screen" hint="Stops Ctrl+W and other browser shortcuts from closing the game">
              <Segmented<'on' | 'off'>
                value={(settings.fullScreen ?? true) ? 'on' : 'off'}
                onChange={(v) => set('fullScreen', v === 'on')}
                options={[
                  { label: 'ON', value: 'on' },
                  { label: 'OFF', value: 'off' },
                ]}
              />
            </SettingRow>
          )}
          <SettingRow label="Calm HUD" hint="Hides dares and event messages">
            <Segmented<'on' | 'off'>
              value={settings.calmHud ? 'on' : 'off'}
              onChange={(v) => set('calmHud', v === 'on')}
              options={[
                { label: 'ON', value: 'on' },
                { label: 'OFF', value: 'off' },
              ]}
            />
          </SettingRow>
          <SettingRow label="Show FPS" hint="Display a small frame rate counter in match">
            <Segmented<'on' | 'off'>
              value={(settings.showPerf ?? false) ? 'on' : 'off'}
              onChange={(v) => set('showPerf', v === 'on')}
              options={[
                { label: 'ON', value: 'on' },
                { label: 'OFF', value: 'off' },
              ]}
            />
          </SettingRow>
        </div>
      )}

      {activeTab === 'match' && (
        <div className="divide-y divide-[rgba(255,255,255,0.05)]">
          <EventSettings settings={settings} onChange={onChange} paused />
          <SettingRow label="Mode">
            <Segmented<MatchMode>
              value={settings.mode}
              onChange={(v) => set('mode', v)}
              options={[
                { label: 'TDM', value: 'TDM' },
                { label: 'ELIM', value: 'ELIMINATION' },
                { label: 'FFA', value: 'FFA' },
              ]}
            />
          </SettingRow>
          <BotControls settings={settings} onChange={onChange} />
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
          <SettingRow
            label="All Weapons"
            hint={`Off locks everyone to ${WEAPONS[settings.startWeapon].short}`}
          >
            <Segmented<'on' | 'off'>
              value={settings.allWeapons ? 'on' : 'off'}
              onChange={(v) => set('allWeapons', v === 'on')}
              options={[
                { label: 'ON', value: 'on' },
                { label: 'OFF', value: 'off' },
              ]}
            />
          </SettingRow>
          {!settings.allWeapons && (
            <SettingRow label="Locked Weapon" hint={WEAPONS[settings.startWeapon].name}>
              <div className="flex gap-1">
                {WEAPON_ORDER.filter((id) => id !== KNIFE).map((id) => (
                  <button
                    key={id}
                    type="button"
                    data-active={settings.startWeapon === id}
                    onClick={() => set('startWeapon', id)}
                    className="tactical-btn px-2 py-1 text-[10.5px]"
                    title={WEAPONS[id].name}
                  >
                    {id}
                  </button>
                ))}
              </div>
            </SettingRow>
          )}
          <SettingRow label="Rifle Optics" hint="Toggle red-dot sights live">
            <div className="flex gap-1.5">
              <button
                type="button"
                data-active={settings.m4Optic ?? true}
                onClick={() => set('m4Optic', !(settings.m4Optic ?? true))}
                className="tactical-btn px-2.5 py-1 text-[10px]"
              >
                M4 DOT
              </button>
              <button
                type="button"
                data-active={settings.akOptic ?? false}
                onClick={() => set('akOptic', !(settings.akOptic ?? false))}
                className="tactical-btn px-2.5 py-1 text-[10px]"
              >
                AK DOT
              </button>
            </div>
          </SettingRow>
          <SettingRow label="Weapon Finish" hint={SKINS[settings.skin]?.name ?? 'FACTORY'}>
            <div className="flex flex-wrap justify-end gap-1">
              {SKIN_ORDER.map((id) => (
                <button
                  key={id}
                  type="button"
                  data-active={settings.skin === id}
                  onClick={() => set('skin', id)}
                  className="tactical-btn p-1"
                  title={SKINS[id].name}
                  aria-label={SKINS[id].name}
                >
                  <span
                    className="block h-3.5 w-3.5 rounded-[2px] border border-[rgba(0,0,0,0.45)]"
                    style={{ backgroundColor: `#${SKINS[id].swatch.toString(16).padStart(6, '0')}` }}
                  />
                </button>
              ))}
            </div>
          </SettingRow>
        </div>
      )}

      {activeTab === 'mobile' && settings.touchControls && (
        <div className="pt-1">
          <MobileSettings
            settings={settings}
            onChange={onChange}
            onCustomizeControls={onCustomizeControls}
            onSelectPreset={onSelectPreset}
            layoutPreset={layoutPreset}
          />
        </div>
      )}
    </div>
  );
}
