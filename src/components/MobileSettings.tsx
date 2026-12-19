import { Compass, Crosshair, Gauge, Hand, LayoutGrid, Move3d, Vibrate } from 'lucide-react';
import type { AimAssist, GyroMode, MatchSettings, StanceMode, StickMode } from '../game/types';
import { gyro } from '../game/input/gyro';
import { PRESETS, PRESET_ORDER } from '../game/input/touch-layout';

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
            <MRow label="Smoothing" hint="0 = raw and snappy · 1 = heavy">
              <MSlider
                value={settings.gyroSmooth}
                min={0}
                max={1}
                step={0.05}
                onChange={(v) => set('gyroSmooth', v)}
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
        <MRow label="Aim Assist" hint="Soft cone snap — touch only">
          <MSeg<AimAssist>
            value={settings.aimAssist}
            onChange={(v) => set('aimAssist', v)}
            options={[
              { label: 'OFF', value: 'off' },
              { label: 'LOW', value: 'low' },
              { label: 'MED', value: 'medium' },
            ]}
          />
        </MRow>
        <MRow label="Touch Look Sensitivity" hint="Independent of mouse sensitivity">
          <MSlider
            value={settings.touchSens}
            min={0.8}
            max={8}
            step={0.1}
            onChange={(v) => set('touchSens', v)}
            format={(v) => v.toFixed(1)}
          />
        </MRow>
        <MRow label="Flick Acceleration" hint="0 = linear · 1 = strong ramp">
          <MSlider
            value={settings.touchAccel}
            min={0}
            max={1}
            step={0.05}
            onChange={(v) => set('touchAccel', v)}
            format={(v) => v.toFixed(2)}
          />
        </MRow>
      </Section>

      {/* --------------------------------------------------------- movement */}
      <Section icon={<Move3d size={12} />} title="Movement & input">
        <MRow
          label="Joystick"
          hint={
            settings.stickMode === 'floating'
              ? 'Spawns under your thumb anywhere on the left'
              : 'Stays anchored to its slot on the layout'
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
        <MRow label="Fire-Drag Aim" hint="Slide a held fire button to aim while shooting">
          <MSeg<'on' | 'off'>
            value={settings.fireDragAim ? 'on' : 'off'}
            onChange={(v) => set('fireDragAim', v === 'on')}
            options={[
              { label: 'OFF', value: 'off' },
              { label: 'ON', value: 'on' },
            ]}
          />
        </MRow>
      </Section>

      {/* ---------------------------------------------------------- stances */}
      <Section icon={<Hand size={12} />} title="Stance & zoom">
        <MRow label="Crouch Button" hint="Hold to duck, or tap to latch">
          <MSeg<StanceMode>
            value={settings.crouchMode}
            onChange={(v) => set('crouchMode', v)}
            options={[
              { label: 'HOLD', value: 'hold' },
              { label: 'TOGGLE', value: 'toggle' },
            ]}
          />
        </MRow>
        <MRow label="Zoom Button" hint="AWP cycles 3× → 8× → off either way">
          <MSeg<StanceMode>
            value={settings.zoomMode}
            onChange={(v) => set('zoomMode', v)}
            options={[
              { label: 'HOLD', value: 'hold' },
              { label: 'TOGGLE', value: 'toggle' },
            ]}
          />
        </MRow>
        <MRow label="Sprint Aid" hint="1.12× when the stick is pegged forward">
          <MSeg<'on' | 'off'>
            value={settings.sprintAid ? 'on' : 'off'}
            onChange={(v) => set('sprintAid', v === 'on')}
            options={[
              { label: 'OFF', value: 'off' },
              { label: 'SPRINT AID', value: 'on' },
            ]}
          />
        </MRow>
        <MRow label="Haptics" hint="Vibration on fire, hit and death">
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
      <Section icon={<LayoutGrid size={12} />} title="Control layout">
        <MRow label="Active Layout" hint="Presets are starting points — edit freely">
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
        <div className="flex items-start gap-1.5 text-[9px] leading-tight text-[var(--orunk-muted)]">
          <Vibrate size={10} className="mt-0.5 shrink-0" />
          Drag any button in the editor, resize it, fade it or hide it. Your layout is saved on this
          device.
        </div>
      </Section>

      <div className="flex items-center gap-1.5 border-t border-[var(--orunk-border)] pt-2 text-[9px] text-[var(--orunk-muted)]">
        <Gauge size={10} />
        Gyro is additive with thumb drag — they never fight for the camera.
      </div>
    </div>
  );
}
