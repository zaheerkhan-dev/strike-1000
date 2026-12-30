/**
 * Dedicated Lobby Settings Modal (`Controls & Keybinds`, `Video`, `Audio`, `Mobile`).
 *
 * Keeps all sliders, toggles, and keybinds completely off the Home screen while
 * remaining 1 click (or ESC) away.
 */
import { useEffect, useState } from 'react';
import { Crosshair, RotateCcw, Sliders, Smartphone, Volume2, VolumeX, X } from 'lucide-react';
import { isTouchDevice } from '../../game/input/touch-input';
import { DEFAULT_SETTINGS, type MatchSettings } from '../../game/types';
import { MobileSettings } from '../MobileSettings';
import {
  DESKTOP_BINDS,
  Segmented,
  SettingRow,
  Slider,
  TOUCH_BINDS,
  EventSettings,
} from './SettingsControls';

type ModalTab = 'controls' | 'system' | 'mobile';

export function SettingsModal({
  settings,
  onChange,
  onClose,
  onCustomizeControls,
  onSelectPreset,
  layoutPreset,
  suppressEscape = false,
}: {
  settings: MatchSettings;
  onChange: (s: MatchSettings) => void;
  onClose: () => void;
  onCustomizeControls?: () => void;
  onSelectPreset?: (presetId: string) => void;
  layoutPreset?: string;
  suppressEscape?: boolean;
}) {
  const [tab, setTab] = useState<ModalTab>('controls');
  const set = <K extends keyof MatchSettings>(k: K, v: MatchSettings[K]): void =>
    onChange({ ...settings, [k]: v });

  useEffect(() => {
    if (suppressEscape) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, suppressEscape]);

  const showTouchOption = settings.touchControls || isTouchDevice();

  const resetToDefaults = (): void => {
    onChange({
      ...settings,
      sensitivity: DEFAULT_SETTINGS.sensitivity,
      zoomSensRatio: DEFAULT_SETTINGS.zoomSensRatio,
      baseFov: DEFAULT_SETTINGS.baseFov,
      graphics: DEFAULT_SETTINGS.graphics,
      volume: DEFAULT_SETTINGS.volume,
      music: DEFAULT_SETTINGS.music,
      muted: DEFAULT_SETTINGS.muted,
      showPerf: DEFAULT_SETTINGS.showPerf,
      reducedFx: DEFAULT_SETTINGS.reducedFx,
      calmHud: DEFAULT_SETTINGS.calmHud,
      nuclearEvent: true,
      timeMachine: true,
      fullScreen: DEFAULT_SETTINGS.fullScreen,
      gyro: DEFAULT_SETTINGS.gyro,
      gyroSens: DEFAULT_SETTINGS.gyroSens,
      gyroSensScope: DEFAULT_SETTINGS.gyroSensScope,
      aimAssist: showTouchOption ? 'medium' : DEFAULT_SETTINGS.aimAssist,
      autoFire: false,
      touchFov: DEFAULT_SETTINGS.touchFov,
      touchAccel: showTouchOption ? 0.6 : DEFAULT_SETTINGS.touchAccel,
      touchSens: showTouchOption ? 3 : DEFAULT_SETTINGS.touchSens,
      crouchMode: DEFAULT_SETTINGS.crouchMode,
      zoomMode: DEFAULT_SETTINGS.zoomMode,
      stickMode: showTouchOption ? 'floating' : DEFAULT_SETTINGS.stickMode,
      haptics: DEFAULT_SETTINGS.haptics,
    });
  };

  const tabs: { id: ModalTab; label: string; icon: React.ReactNode }[] = [
    { id: 'controls', label: 'Controls', icon: <Crosshair size={14} /> },
    { id: 'system', label: 'Video & Audio', icon: <Sliders size={14} /> },
    ...(settings.touchControls
      ? [{ id: 'mobile' as ModalTab, label: 'Touch', icon: <Smartphone size={14} /> }]
      : []),
  ];

  const activeTab: ModalTab = tab === 'mobile' && !settings.touchControls ? 'controls' : tab;
  const binds = settings.touchControls ? TOUCH_BINDS : DESKTOP_BINDS;

  return (
    <div
      data-testid="settings-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(5,7,11,0.78)] p-3 backdrop-blur-md sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="panel flex max-h-[88vh] w-full max-w-[760px] flex-col overflow-hidden border-[rgba(255,255,255,0.14)]">
        {/* Top Accent Line & Modal Header */}
        <div className="h-[2px] w-full bg-gradient-to-r from-[var(--orunk-accent)] via-[#ffd27a] to-transparent" />
        <div className="flex items-center justify-between border-b border-[var(--orunk-border)] px-5 py-3.5">
          <div className="flex items-center gap-3">
            <h2 className="font-heading text-[22px] font-bold uppercase tracking-[0.1em] text-[#f8fafc]">
              Settings
            </h2>
            <span className="text-[11px] text-[var(--orunk-muted)]">Saved automatically</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="flex h-9 w-9 items-center justify-center rounded-[4px] border border-[var(--orunk-border)] bg-[rgba(255,255,255,0.04)] text-[#cbd5e1] transition-colors hover:border-[rgba(255,255,255,0.28)] hover:text-white sm:h-8 sm:w-8"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body: Left Rail Tabs + Right Scrollable Content */}
        <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] sm:grid-cols-[188px_1fr] sm:grid-rows-1">
          <aside className="no-scrollbar flex gap-1 overflow-x-auto border-b border-[var(--orunk-border)] bg-[rgba(0,0,0,0.22)] p-2.5 sm:flex-col sm:border-b-0 sm:border-r">
            {tabs.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  data-active={active}
                  onClick={() => setTab(t.id)}
                  className="flex shrink-0 items-center gap-2.5 rounded-[5px] px-3 py-2.5 text-left font-heading text-[12.5px] font-semibold uppercase tracking-[0.1em] text-[var(--orunk-muted)] transition-colors hover:bg-[rgba(255,255,255,0.05)] hover:text-[#f8fafc] data-[active=true]:bg-[rgba(245,166,35,0.14)] data-[active=true]:text-[var(--orunk-accent)]"
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              );
            })}
          </aside>

          <div className="no-scrollbar min-h-0 overflow-y-auto px-5 py-4">
            {activeTab === 'controls' && (
              <div className="space-y-5">
                <div className="divide-y divide-[rgba(255,255,255,0.05)]">
                  {!settings.touchControls && (
                    <SettingRow label="Mouse Sensitivity" hint="Look speed while aiming">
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

                {/* Clean Keybind Reference */}
                <div className="rounded-[6px] border border-[var(--orunk-border)] bg-[rgba(0,0,0,0.24)] p-3.5">
                  <div className="panel-title mb-2.5">
                    {settings.touchControls ? 'Touch Controls' : 'Keybinds'}
                  </div>
                  <div className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
                    {binds.map(([key, action]) => (
                      <div key={key} className="flex items-center justify-between gap-2 text-[11.5px]">
                        <span className="text-[var(--orunk-muted)]">{action}</span>
                        <span className="keycap">{key}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'system' && (
              <div className="divide-y divide-[rgba(255,255,255,0.05)]">
                <SettingRow
                  label="Graphics Quality"
                  hint="Lighting detail, texture sharpness & effects"
                >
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
                <SettingRow label="Music" hint="The party song on The Long Second">
                  <Slider value={settings.music} min={0} max={1} step={0.05} onChange={(v) => set('music', v)} format={(v) => `${Math.round(v * 100)}%`} />
                </SettingRow>
                <SettingRow label="Master Volume" hint="Weapons, footsteps & effects">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      className="tactical-btn p-2"
                      onClick={() => set('muted', !settings.muted)}
                      aria-label="Toggle mute"
                    >
                      {settings.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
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
                <EventSettings settings={settings} onChange={onChange} />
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

            {activeTab === 'mobile' && settings.touchControls && (
              <MobileSettings
                settings={settings}
                onChange={onChange}
                onCustomizeControls={onCustomizeControls}
                onSelectPreset={onSelectPreset}
                layoutPreset={layoutPreset}
              />
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[var(--orunk-border)] bg-[rgba(0,0,0,0.2)] px-5 py-3">
          <button
            type="button"
            onClick={resetToDefaults}
            className="tactical-btn flex items-center gap-1.5 px-3 py-1.5 text-[11px] text-[#cbd5e1]"
          >
            <RotateCcw size={12} />
            Reset Defaults
          </button>
          <button
            type="button"
            onClick={onClose}
            className="tactical-btn px-5 py-1.5 text-[11px]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
