import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Flame,
  Gauge,
  Map as MapIcon,
  MousePointer2,
  Play,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { MAX_COMBATANTS } from '../game/constants';
import { ARENA, BRICK_SOLIDS, MAP_META, TORCHES } from '../game/map/map-1000';
import type { BotDifficulty, MatchMode, MatchSettings, WeaponId } from '../game/types';
import { WEAPONS } from '../game/weapons/weapon-specs';
import { SKINS, SKIN_ORDER } from '../game/renderer/skins';
import { MobileSettings } from './MobileSettings';

/* --------------------------------------------------------------- pieces */
function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-[7px]">
      <div className="min-w-0">
        <div className="font-heading text-[11px] uppercase tracking-[0.14em] text-[var(--orunk-fg)]">
          {label}
        </div>
        {hint && <div className="text-[10px] leading-tight text-[var(--orunk-muted)]">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Segmented<T extends string | number>({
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
          key={String(o.value)}
          type="button"
          data-active={o.value === value}
          onClick={() => onChange(o.value)}
          className="tactical-btn border-0 border-r border-[var(--orunk-border)] px-2.5 py-1 text-[10px] last:border-r-0"
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Stepper({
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
    <div className="flex items-center overflow-hidden rounded-[2px] border border-[var(--orunk-border-strong)]">
      <button
        type="button"
        className="tactical-btn border-0 px-2 py-1"
        onClick={() => onChange(Math.max(min, value - step))}
        aria-label="decrease"
      >
        <ChevronLeft size={12} />
      </button>
      <span className="font-mono-t min-w-[52px] px-1 text-center text-[11px] text-[var(--orunk-fg)]">
        {value}
        {suffix ?? ''}
      </span>
      <button
        type="button"
        className="tactical-btn border-0 px-2 py-1"
        onClick={() => onChange(Math.min(max, value + step))}
        aria-label="increase"
      >
        <ChevronRight size={12} />
      </button>
    </div>
  );
}

function Slider({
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
    <div className="flex items-center gap-2">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-[110px]"
      />
      <span className="font-mono-t w-10 text-right text-[10px] text-[var(--orunk-accent)]">
        {format(value)}
      </span>
    </div>
  );
}

/* --------------------------------------------------------- settings body */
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
  const set = <K extends keyof MatchSettings>(k: K, v: MatchSettings[K]): void =>
    onChange({ ...settings, [k]: v });

  return (
    <div className="divide-y divide-[rgba(255,255,255,0.05)]">
      <div className="pb-2">
        <Row label="Bot Difficulty" hint="Reaction · aim jitter · tactics">
          <Segmented<BotDifficulty>
            value={settings.difficulty}
            onChange={(v) => set('difficulty', v)}
            options={[
              { label: 'LOW', value: 'low' },
              { label: 'MED', value: 'medium' },
              { label: 'HIGH', value: 'high' },
              { label: 'EXPERT', value: 'expert' },
            ]}
          />
        </Row>
        <Row label="Bot Count" hint="1 – 19 bots · 20 combatants total">
          <Stepper
            value={settings.botCount}
            min={1}
            max={MAX_COMBATANTS - 1}
            onChange={(v) => set('botCount', v)}
          />
        </Row>
        <Row label="Match Mode">
          <Segmented<MatchMode>
            value={settings.mode}
            onChange={(v) => set('mode', v)}
            options={[
              { label: 'TDM', value: 'TDM' },
              { label: 'ELIM', value: 'ELIMINATION' },
              { label: 'FFA', value: 'FFA' },
            ]}
          />
        </Row>
        {settings.mode === 'ELIMINATION' ? (
          <Row label="Round Limit" hint="First team to this many rounds">
            <Stepper
              value={settings.roundLimit}
              min={3}
              max={30}
              onChange={(v) => set('roundLimit', v)}
            />
          </Row>
        ) : (
          <Row label="Target Score" hint="Kills required to win">
            <Stepper
              value={settings.scoreLimit}
              min={5}
              max={100}
              step={5}
              onChange={(v) => set('scoreLimit', v)}
            />
          </Row>
        )}
        <Row label="All Weapons Unlocked" hint="Off = only the starting weapon">
          <Segmented<'on' | 'off'>
            value={settings.allWeapons ? 'on' : 'off'}
            onChange={(v) => set('allWeapons', v === 'on')}
            options={[
              { label: 'ON', value: 'on' },
              { label: 'OFF', value: 'off' },
            ]}
          />
        </Row>
        <Row
          label="Weapon Finish"
          hint={`${SKINS[settings.skin]?.name ?? 'FACTORY'} · 7 PBR Zone Skins`}
        >
          <div className="flex flex-wrap justify-end gap-1">
            {SKIN_ORDER.map((id) => (
              <button
                key={id}
                type="button"
                data-active={settings.skin === id}
                onClick={() => set('skin', id)}
                className="tactical-btn px-1.5 py-1"
                title={SKINS[id].name}
                aria-label={SKINS[id].name}
              >
                <span
                  className="block h-3 w-3 border border-[rgba(0,0,0,0.55)]"
                  style={{ backgroundColor: `#${SKINS[id].swatch.toString(16).padStart(6, '0')}` }}
                />
              </button>
            ))}
          </div>
        </Row>
        <Row label="Rifle Optics" hint="Toggle optional red-dot sights live">
          <div className="flex gap-1.5">
            <button
              type="button"
              data-active={settings.m4Optic ?? true}
              onClick={() => set('m4Optic', !(settings.m4Optic ?? true))}
              className="tactical-btn px-2 py-1 text-[10px]"
            >
              M4 DOT
            </button>
            <button
              type="button"
              data-active={settings.akOptic ?? false}
              onClick={() => set('akOptic', !(settings.akOptic ?? false))}
              className="tactical-btn px-2 py-1 text-[10px]"
            >
              AK DOT
            </button>
          </div>
        </Row>
        <Row label="Starting Weapon">
          <div className="flex gap-1">
            {([1, 2, 3, 4, 5] as WeaponId[]).map((id) => (
              <button
                key={id}
                type="button"
                data-active={settings.startWeapon === id}
                onClick={() => set('startWeapon', id)}
                className="tactical-btn px-2 py-1 text-[10px]"
                title={WEAPONS[id].name}
              >
                {id}
              </button>
            ))}
          </div>
        </Row>
      </div>

      <div className="py-2">
        <Row label="Mouse Sensitivity">
          <Slider
            value={settings.sensitivity}
            min={0.4}
            max={6}
            step={0.1}
            onChange={(v) => set('sensitivity', v)}
            format={(v) => v.toFixed(1)}
          />
        </Row>
        <Row label="Zoom Sensitivity Ratio" hint="CS 1.6 zoom_sensitivity_ratio">
          <Slider
            value={settings.zoomSensRatio}
            min={0.4}
            max={1.6}
            step={0.05}
            onChange={(v) => set('zoomSensRatio', v)}
            format={(v) => v.toFixed(2)}
          />
        </Row>
        <Row label="Base FOV" hint="75 – 105 degrees">
          <Slider
            value={settings.baseFov}
            min={75}
            max={105}
            step={1}
            onChange={(v) => set('baseFov', v)}
            format={(v) => `${Math.round(v)}°`}
          />
        </Row>
      </div>

      <div className="pt-2">
        <Row label="Audio Volume">
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="tactical-btn px-2 py-1"
              onClick={() => set('muted', !settings.muted)}
              aria-label="mute"
            >
              {settings.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
            </button>
            <Slider
              value={settings.volume}
              min={0}
              max={1}
              step={0.05}
              onChange={(v) => set('volume', v)}
              format={(v) => `${Math.round(v * 100)}`}
            />
          </div>
        </Row>
        <Row label="Graphics Preset" hint="Lights · DPR · anisotropy · smoke & brazier range">
          <Segmented<'ultra' | 'high' | 'balanced' | 'turbo'>
            value={settings.graphics}
            onChange={(v) => set('graphics', v)}
            options={[
              { label: 'ULTRA', value: 'ultra' },
              { label: 'HIGH', value: 'high' },
              { label: 'BAL', value: 'balanced' },
              { label: 'TURBO', value: 'turbo' },
            ]}
          />
        </Row>
        <Row label="Dynamic Resolution" hint="Auto-scales DPR to defend smooth 60 FPS">
          <Segmented<'on' | 'off'>
            value={(settings.dynamicRes ?? true) ? 'on' : 'off'}
            onChange={(v) => set('dynamicRes', v === 'on')}
            options={[
              { label: 'ON', value: 'on' },
              { label: 'OFF', value: 'off' },
            ]}
          />
        </Row>
        <Row label="Perf Telemetry HUD" hint="Live FPS · ms · draw calls · tris · DPR · lights">
          <Segmented<'on' | 'off'>
            value={(settings.showPerf ?? false) ? 'on' : 'off'}
            onChange={(v) => set('showPerf', v === 'on')}
            options={[
              { label: 'ON', value: 'on' },
              { label: 'OFF', value: 'off' },
            ]}
          />
        </Row>
        <Row label="Touch Controls" hint="On-screen stick + action buttons">
          <Segmented<'on' | 'off'>
            value={settings.touchControls ? 'on' : 'off'}
            onChange={(v) => set('touchControls', v === 'on')}
            options={[
              { label: 'ON', value: 'on' },
              { label: 'OFF', value: 'off' },
            ]}
          />
        </Row>
        {settings.touchControls && (
          <div className="pt-3">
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
    </div>
  );
}

/* ---------------------------------------------------------------- lobby */
const CONTROLS: [string, string][] = [
  ['WASD', 'Move · counter-strafe to stop'],
  ['CTRL / C', `Crouch below ${MAP_META.brickHeight.toFixed(2)} m brick`],
  ['SPACE', 'Jump (hard ceiling clamp)'],
  ['SHIFT', 'Walk — silent, tighter'],
  ['LMB / RMB', 'Fire / precision zoom'],
  ['1–5 · WHEEL', 'Weapon select'],
  ['Q', 'Quick-switch last weapon'],
  ['V', 'M4A1 suppressor'],
  ['R', 'Reload'],
  ['TAB / ESC', 'Scoreboard / menu'],
];

const TOUCH_CONTROLS: [string, string][] = [
  ['LEFT STICK', 'Move — analog speed, counter-strafe'],
  ['DRAG', 'Aim / look around'],
  ['FIRE', 'Hold for auto · tap for semi'],
  ['ZOOM', 'Tap to scope (AWP cycles 3× → 8×)'],
  ['CROUCH', `Toggle — duck below ${MAP_META.brickHeight.toFixed(2)} m brick`],
  ['JUMP', 'Ceiling-clamped hop'],
  ['RELOAD', 'Magazine change'],
  ['1–5 SLOTS', 'Weapon select'],
  ['LAST', 'Quick-switch previous weapon'],
  ['MENU', 'Pause · settings · scoreboard'],
];

export function Lobby({
  settings,
  onChange,
  onDeploy,
  onCustomizeControls,
  onSelectPreset,
  layoutPreset,
}: {
  settings: MatchSettings;
  onChange: (s: MatchSettings) => void;
  onDeploy: () => void;
  onCustomizeControls?: () => void;
  onSelectPreset?: (presetId: string) => void;
  layoutPreset?: string;
}) {
  return (
    <div className="lobby-shell blueprint-grid fixed inset-0 overflow-y-auto no-scrollbar">
      <div className="mx-auto flex min-h-full w-full max-w-[1180px] flex-col px-4 py-5 sm:px-8 sm:py-7">
        {/* header */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--orunk-border)] pb-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-block h-[6px] w-[6px] bg-[var(--orunk-accent)] torch-glow" />
              <span className="hud-caption text-[var(--orunk-accent)]">
                COUNTER-STRIKE 1.6 · CLASSIC LAN EDITION
              </span>
            </div>
            <h1 className="font-heading mt-1 text-[34px] leading-[0.9] font-bold tracking-[0.06em] text-[var(--orunk-fg)] sm:text-[46px] lg:text-[62px]">
              STRIKE<span className="text-[var(--orunk-accent)]">1000</span>
            </h1>
            <p className="mt-1 max-w-xl text-[12px] leading-relaxed text-[var(--orunk-muted)]">
              Subterranean combat arena <span className="text-[var(--orunk-fg)]">fy_$1000$</span> —{' '}
              {MAP_META.width.toFixed(1)} × {MAP_META.depth.toFixed(1)} m cruciform vault,{' '}
              {MAP_META.ceiling.toFixed(2)} m stone slab ceiling, 4 core pillars + 2 flank piers,{' '}
              {TORCHES.length} torch-lit corridors and {MAP_META.brickHeight.toFixed(2)} m red-brick
              crouch cover.
            </p>
          </div>
          <div className="flex flex-col items-start gap-2 sm:items-end">
            <div className="flex flex-wrap gap-2">
              {[
                { icon: <MapIcon size={12} />, text: MAP_META.sheet },
                { icon: <Flame size={12} />, text: `${TORCHES.length} TORCHES` },
                { icon: <Gauge size={12} />, text: '60 Hz FIXED' },
                { icon: <Crosshair size={12} />, text: '5 WEAPONS' },
              ].map((c) => (
                <span
                  key={c.text}
                  className="flex items-center gap-1.5 border border-[var(--orunk-border)] bg-[var(--orunk-surface)] px-2 py-1 text-[9px] tracking-[0.14em] text-[var(--orunk-muted)]"
                >
                  <span className="text-[var(--orunk-accent)]">{c.icon}</span>
                  {c.text}
                </span>
              ))}
            </div>
            <button
              onClick={onDeploy}
              data-testid="deploy"
              className="deploy-btn px-9 py-3 text-[15px] font-semibold"
            >
              <span className="flex items-center gap-2">
                <Play size={14} /> DEPLOY
              </span>
            </button>
          </div>
        </div>

        {/* body */}
        <div className="mt-5 grid flex-1 grid-cols-1 gap-5 lg:grid-cols-[1fr_360px]">
          {/* left column */}
          <div className="flex flex-col gap-4">
            <div className="panel p-4">
              <div className="mb-3 flex items-center gap-2">
                <MapIcon size={13} className="text-[var(--orunk-accent)]" />
                <span className="panel-title">Map intel — fy_$1000$</span>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  ['FOOTPRINT', `${MAP_META.width.toFixed(1)} × ${MAP_META.depth.toFixed(1)} m`],
                  ['CEILING', `${MAP_META.ceiling.toFixed(2)} m`],
                  ['PILLARS', '4 + 2 flank'],
                  ['BRICK COVER', `${BRICK_SOLIDS.length} × ${MAP_META.brickHeight.toFixed(2)} m`],
                ].map(([k, v]) => (
                  <div key={k} className="border border-[var(--orunk-border)] bg-[rgba(0,0,0,0.25)] p-2">
                    <div className="hud-caption">{k}</div>
                    <div className="font-mono-t mt-0.5 text-[12px] text-[var(--orunk-fg)]">{v}</div>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-[11px] leading-relaxed text-[var(--orunk-muted)]">
                CT spawns north, T spawns south, {MAX_COMBATANTS} slots per side. The central 2×2
                ashlar block frames a{' '}
                {((ARENA.coreHalf - ARENA.corePillar) * 2).toFixed(1)} m cross-corridor; flank piers
                guard the west and east sniper alcoves holding the AWP spawns, and every cross-pass
                wing carries a six-weapon armoury rack. Crouch behind brick to break line of sight —
                standing eye height 1.68 m clears the {MAP_META.brickHeight.toFixed(2)} m wall,
                crouching at 1.04 m does not.
              </p>
            </div>

            <div className="panel p-4">
              <div className="mb-2 flex items-center gap-2">
                <MousePointer2 size={13} className="text-[var(--orunk-accent)]" />
                <span className="panel-title">
                  {settings.touchControls ? 'Touch controls' : 'Controls'}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
                {(settings.touchControls ? TOUCH_CONTROLS : CONTROLS).map(([k, v]) => (
                  <div
                    key={k}
                    className="flex items-center justify-between border-b border-[rgba(255,255,255,0.04)] py-[5px]"
                  >
                    <span className="font-mono-t text-[10px] tracking-wider text-[var(--orunk-accent)]">
                      {k}
                    </span>
                    <span className="text-[10px] text-[var(--orunk-muted)]">{v}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="panel p-4">
              <div className="mb-2 flex items-center gap-2">
                <Crosshair size={13} className="text-[var(--orunk-accent)]" />
                <span className="panel-title">Arsenal</span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {([1, 2, 3, 4, 5] as WeaponId[]).map((id) => {
                  const w = WEAPONS[id];
                  return (
                    <div
                      key={id}
                      className="flex items-center justify-between border border-[var(--orunk-border)] bg-[rgba(0,0,0,0.22)] px-2 py-1.5"
                    >
                      <div>
                        <div className="font-heading text-[11px] tracking-[0.1em] text-[var(--orunk-fg)]">
                          {id}. {w.name}
                        </div>
                        <div className="font-mono-t text-[9px] text-[var(--orunk-muted)]">
                          {w.damage} DMG · {w.rpm} RPM · {w.mag}/{w.reserve}
                        </div>
                      </div>
                      <div className="font-mono-t text-right text-[9px] text-[var(--orunk-accent)]">
                        {w.zoomFovs.length > 1
                          ? `${w.zoomFovs.map((z) => `${Math.round(75 / z)}×`).join(' / ')} SCOPE`
                          : `${(75 / w.zoomFovs[0]).toFixed(1)}× ADS`}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* right column */}
          <div className="panel h-fit p-4">
            <div className="mb-1 flex items-center justify-between">
              <span className="panel-title">Match settings</span>
              <span className="hud-caption">ESC IN-GAME</span>
            </div>
            <SettingsPanel
              settings={settings}
              onChange={onChange}
              onCustomizeControls={onCustomizeControls}
              onSelectPreset={onSelectPreset}
              layoutPreset={layoutPreset}
            />
            <button onClick={onDeploy} className="deploy-btn mt-4 w-full py-2.5 text-[13px]">
              DEPLOY TO $1000$
            </button>
            <div className="mt-2 text-center text-[9px] tracking-[0.16em] text-[var(--orunk-muted)]">
              {settings.touchControls
                ? 'TAP THE VIEWPORT TO DEPLOY'
                : 'CLICK THE VIEWPORT TO CAPTURE MOUSE'}
            </div>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--orunk-border)] pt-3">
          <span className="hud-caption">
            SHEET {MAP_META.sheet} · {MAP_META.width.toFixed(1)} × {MAP_META.depth.toFixed(1)} m ·
            CEILING {MAP_META.ceiling.toFixed(2)} m SECTION A-A
          </span>
          <span className="hud-caption">
            WEBGL PBR · BREAKABLE MASONRY · VERLET RAGDOLLS · SYNTH AUDIO
          </span>
        </div>
      </div>
    </div>
  );
}
