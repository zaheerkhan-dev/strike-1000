import { Compass, Crosshair, Hand, LayoutGrid, Move3d } from 'lucide-react';
import type { AimAssist, GyroMode, MatchSettings, StanceMode, StickMode } from '../game/types';
import { gyro } from '../game/input/gyro';
import { PRESETS, PRESET_ORDER } from '../game/input/touch-layout';
import { TOUCH_FOV_MAX, TOUCH_FOV_MIN } from '../game/constants';

/* ------------------------------------------------------------ primitives */
/* Deliberately chunkier than the lobby's desktop rows: these are read and
   tapped with a thumb, on a phone, mid-session. */

function Section({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="border-t border-[var(--orunk-border)] pt-2.5 first:border-0 first:pt-0">
      <div className="mb-1.5 flex items-center gap-1.5">
        <span className="text-[var(--orunk-accent)]">{icon}</span>
        <span className="panel-title">{title}</span>
      </div>
      <div className="flex flex-col gap-1.5">{children}</div>
    </div>
  );
}

function MRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-[38px] items-center justify-between gap-2">
      <div className="min-w-0 flex-1">
        <div className="font-heading text-[10.5px] uppercase tracking-[0.12em] text-[var(--orunk-fg)]">
          {label}
        </div>
        {hint && <div className="text-[9px] leading-tight text-[var(--orunk-muted)]">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function MSeg<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { label: string; value: T }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex overflow-hidden rounded-[2px] border border-[var(--orunk-border-strong)]">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          data-active={o.value === value}
          onClick={() => onChange(o.value)}
          className="tactical-btn border-0 border-r border-[var(--orunk-border)] px-2.5 py-1.5 text-[10px] last:border-r-0"
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function MSlider({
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
  return (
    <div className="flex items-center gap-1.5">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-[104px] touch-slider"
      />
      <span className="font-mono-t w-9 text-right text-[10px] text-[var(--orunk-accent)]">
        {format(value)}
      </span>
    </div>
  );
}

/* ---------------------------------------------------------------- panel */
export function MobileSettings({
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
  const set = <K extends keyof MatchSettings>(k: K, v: MatchSettings[K]): void =>
    onChange({ ...settings, [k]: v });

  const gyroSupported = gyro.isSupported();
  const gyroStatus = gyro.getStatus();
  const presetLabel =
    layoutPreset && PRESETS[layoutPreset] ? PRESETS[layoutPreset].label : 'CUSTOM';

  return (
    <div className="flex flex-col gap-3">
      {/* ------------------------------------------------------------ gyro */}
      <Section icon={<Compass size={12} />} title="Gyroscope">
        <MRow
          label="Gyro Aim"
          hint={
            !gyroSupported
              ? 'No motion sensor exposed by this browser'
              : gyroStatus === 'denied'
                ? 'Permission denied — re-enable in browser settings'
                : 'Off · always on · only while scoped'
          }
        >
          <MSeg<GyroMode>
            value={settings.gyro}
            onChange={(v) => {
              // Request iOS sensor permission synchronously inside the user gesture
              if (settings.gyro === 'off' && v !== 'off') void gyro.requestPermission();
              set('gyro', v);
            }}
            options={[
              { label: 'OFF', value: 'off' },
              { label: 'ALWAYS', value: 'always' },
              { label: 'SCOPE', value: 'scope' },
            ]}
          />
        </MRow>

        {settings.gyro !== 'off' && (
          <>
            <MRow label="Hip Gyro Sensitivity" hint="Stacks on top of touch look">
              <MSlider
                value={settings.gyroSens}
                min={0.2}
                max={3}
                step={0.05}
                onChange={(v) => set('gyroSens', v)}
                format={(v) => v.toFixed(2)}
              />
            </MRow>
            <MRow label="Scoped Gyro Sensitivity" hint="Applies while zoomed">
              <MSlider
                value={settings.gyroSensScope}
                min={0.1}
                max={3}
                step={0.05}
                onChange={(v) => set('gyroSensScope', v)}
                format={(v) => v.toFixed(2)}
              />
            </MRow>
            <MRow label="Recenter" hint="Re-zero to where you are aiming now">
              <button
                type="button"
                className="tactical-btn px-3 py-1.5 text-[10px]"
                onClick={() => gyro.recenter()}
              >
                ZERO GYRO
              </button>
            </MRow>
          </>
        )}
      </Section>

      {/* ----------------------------------------------------------- aiming */}
      <Section icon={<Crosshair size={12} />} title="Aiming">
        <MRow label="Aim Assist" hint="Slows and follows when you aim near an enemy">
          <MSeg<AimAssist>
            value={settings.aimAssist}
            onChange={(v) => set('aimAssist', v)}
            options={[
              { label: 'OFF', value: 'off' },
              { label: 'SOFT', value: 'low' },
              { label: 'STRONG', value: 'medium' },
            ]}
          />
        </MRow>
        <MRow label="Auto Fire" hint="Shoots by itself when you aim at an enemy">
          <MSeg<'on' | 'off'>
            value={settings.autoFire ? 'on' : 'off'}
            onChange={(v) => set('autoFire', v === 'on')}
            options={[
              { label: 'OFF', value: 'off' },
              { label: 'ON', value: 'on' },
            ]}
          />
        </MRow>
        <MRow label="View Width" hint="Lower = enemies look bigger and closer">
          <MSlider
            value={settings.touchFov}
            min={TOUCH_FOV_MIN}
            max={TOUCH_FOV_MAX}
            step={1}
            onChange={(v) => set('touchFov', v)}
            format={(v) => `${Math.round(v)}°`}
          />
        </MRow>
        <MRow label="Touch Sensitivity" hint="Drag-to-aim look speed">
          <MSlider
            value={settings.touchSens}
            min={0.8}
            max={8}
            step={0.1}
            onChange={(v) => set('touchSens', v)}
            format={(v) => v.toFixed(1)}
          />
        </MRow>
      </Section>

      {/* ---------------------------------------------------------- controls */}
      <Section icon={<Hand size={12} />} title="Touch Controls">
        <MRow
          label="Joystick"
          hint={
            settings.stickMode === 'floating'
              ? 'Spawns under your thumb on the left side'
              : 'Stays anchored in one spot'
          }
        >
          <MSeg<StickMode>
            value={settings.stickMode}
            onChange={(v) => set('stickMode', v)}
            options={[
              { label: 'FIXED', value: 'fixed' },
              { label: 'FLOAT', value: 'floating' },
            ]}
          />
        </MRow>
        <MRow label="Crouch Button" hint="Hold to duck, or tap to toggle">
          <MSeg<StanceMode>
            value={settings.crouchMode}
            onChange={(v) => set('crouchMode', v)}
            options={[
              { label: 'HOLD', value: 'hold' },
              { label: 'TOGGLE', value: 'toggle' },
            ]}
          />
        </MRow>
        <MRow label="Zoom Button" hint="AWP always cycles 3× → 8× → off">
          <MSeg<StanceMode>
            value={settings.zoomMode}
            onChange={(v) => set('zoomMode', v)}
            options={[
              { label: 'HOLD', value: 'hold' },
              { label: 'TOGGLE', value: 'toggle' },
            ]}
          />
        </MRow>
        <MRow label="Vibration" hint="Haptic feedback on fire and hit">
          <MSeg<'on' | 'off'>
            value={settings.haptics ? 'on' : 'off'}
            onChange={(v) => set('haptics', v === 'on')}
            options={[
              { label: 'OFF', value: 'off' },
              { label: 'ON', value: 'on' },
            ]}
          />
        </MRow>
      </Section>

      {/* ---------------------------------------------------------- layout */}
      <Section icon={<LayoutGrid size={12} />} title="Control Layout">
        <MRow label="Active Layout">
          <span className="font-mono-t text-[10px] text-[var(--orunk-accent)]">{presetLabel}</span>
        </MRow>
        <div className="grid grid-cols-2 gap-1">
          {PRESET_ORDER.map((id) => (
            <button
              key={id}
              type="button"
              data-active={layoutPreset === id}
              className="tactical-btn px-2 py-1.5 text-[9.5px]"
              title={PRESETS[id].note}
              onClick={() => (onSelectPreset ? onSelectPreset(id) : onCustomizeControls?.())}
            >
              {PRESETS[id].label}
            </button>
          ))}
        </div>
        <button
          type="button"
          data-testid="open-layout-editor"
          onClick={() => onCustomizeControls?.()}
          className="deploy-btn mt-1 flex w-full items-center justify-center gap-2 py-2 text-[11px]"
        >
          <Move3d size={12} /> CUSTOMIZE CONTROLS
        </button>
      </Section>
    </div>
  );
}
