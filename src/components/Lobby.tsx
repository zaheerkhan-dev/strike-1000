import { useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Flame,
  Gamepad2,
  Map as MapIcon,
  Palette,
  Play,
  Sliders,
  Smartphone,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { BASE_FOV, MAX_COMBATANTS } from '../game/constants';
import { BRICK_SOLIDS, MAP_META, TORCHES } from '../game/map/map-1000';
import type { BotDifficulty, MatchMode, MatchSettings, WeaponId } from '../game/types';
import { WEAPONS } from '../game/weapons/weapon-specs';
import { SKINS, SKIN_ORDER, type SkinDef } from '../game/renderer/skins';
import { MobileSettings } from './MobileSettings';
import { Radar } from './Radar';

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
    <div className="flex items-center justify-between gap-3 py-[8px]">
      <div className="min-w-0">
        <div className="font-heading text-[12px] font-semibold uppercase tracking-[0.1em] text-[#f4f6f8]">
          {label}
        </div>
        {hint && <div className="text-[10.5px] leading-tight text-[var(--orunk-muted)]">{hint}</div>}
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
    <div className="flex overflow-hidden rounded-[4px] border border-[var(--orunk-border-strong)] bg-[rgba(0,0,0,0.28)]">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          data-active={o.value === value}
          onClick={() => onChange(o.value)}
          className="tactical-btn rounded-none border-0 border-r border-[rgba(255,255,255,0.06)] px-2.5 py-1.5 text-[10.5px] last:border-r-0"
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
    <div className="flex items-center overflow-hidden rounded-[4px] border border-[var(--orunk-border-strong)] bg-[rgba(0,0,0,0.28)]">
      <button
        type="button"
        className="tactical-btn rounded-none border-0 px-2 py-1.5"
        onClick={() => onChange(Math.max(min, value - step))}
        aria-label="decrease"
      >
        <ChevronLeft size={13} />
      </button>
      <span className="font-mono-t min-w-[48px] px-1 text-center text-[11.5px] font-semibold text-[#f4f6f8]">
        {value}
        {suffix ?? ''}
      </span>
      <button
        type="button"
        className="tactical-btn rounded-none border-0 px-2 py-1.5"
        onClick={() => onChange(Math.min(max, value + step))}
        aria-label="increase"
      >
        <ChevronRight size={13} />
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
        className="w-[114px]"
        style={{
          background: `linear-gradient(90deg, var(--orunk-accent) ${pct}%, rgba(255,255,255,0.14) ${pct}%)`,
        }}
      />
      <span className="font-mono-t w-10 text-right text-[11px] font-semibold text-[var(--orunk-accent)]">
        {format(value)}
      </span>
    </div>
  );
}

function skinTriPalette(skin: SkinDef): [string, string, string] {
  if (skin.zones) {
    const toCss = (c: readonly [number, number, number]): string => `rgb(${c[0]},${c[1]},${c[2]})`;
    return [toCss(skin.zones[0]), toCss(skin.zones[1]), toCss(skin.zones[2])];
  }
  const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;
  return [hex(skin.proc.metal), hex(skin.proc.wood), hex(skin.proc.steel)];
}

/** Approximate horizontal FOV on a 16:9 display from Three.js vertical FOV. */
function horizFov16x9(vDeg: number): number {
  const vRad = (vDeg * Math.PI) / 180;
  const hRad = 2 * Math.atan(Math.tan(vRad / 2) * (16 / 9));
  return Math.round((hRad * 180) / Math.PI);
}

/* --------------------------------------------------------- settings body */
type SettingsTab = 'match' | 'controls' | 'system' | 'mobile';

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
  const [tab, setTab] = useState<SettingsTab>('match');
  const set = <K extends keyof MatchSettings>(k: K, v: MatchSettings[K]): void =>
    onChange({ ...settings, [k]: v });

  const tabs: { id: SettingsTab; label: string; icon: React.ReactNode }[] = [
    { id: 'match', label: 'Match', icon: <Gamepad2 size={12} /> },
    { id: 'controls', label: 'Aim & FOV', icon: <Crosshair size={12} /> },
    { id: 'system', label: 'Graphics', icon: <Sliders size={12} /> },
    ...(settings.touchControls
      ? [{ id: 'mobile' as SettingsTab, label: 'Touch', icon: <Smartphone size={12} /> }]
      : []),
  ];

  const activeTab: SettingsTab = tab === 'mobile' && !settings.touchControls ? 'match' : tab;

  return (
    <div>
      {/* Clean horizontal tab strip */}
      <div className="mb-2 flex items-center gap-1 border-b border-[var(--orunk-border)]">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            data-active={activeTab === t.id}
            onClick={() => setTab(t.id)}
            className="lobby-tab flex items-center gap-1.5"
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {activeTab === 'match' && (
        <div className="divide-y divide-[rgba(255,255,255,0.05)]">
          <Row label="Mode" hint="Team Deathmatch · Elimination · Free-For-All">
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
          <Row label="Bot Difficulty" hint="Reaction time & aim precision">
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
          </Row>
          <Row label="Bots" hint={`1 – ${MAX_COMBATANTS - 1} AI opponents & allies`}>
            <Stepper
              value={settings.botCount}
              min={1}
              max={MAX_COMBATANTS - 1}
              onChange={(v) => set('botCount', v)}
            />
          </Row>
          {settings.mode === 'ELIMINATION' ? (
            <Row label="Rounds to Win" hint="First team reaching this wins">
              <Stepper
                value={settings.roundLimit}
                min={3}
                max={30}
                onChange={(v) => set('roundLimit', v)}
              />
            </Row>
          ) : (
            <Row label="Target Score" hint="Eliminations needed to win">
              <Stepper
                value={settings.scoreLimit}
                min={5}
                max={100}
                step={5}
                onChange={(v) => set('scoreLimit', v)}
              />
            </Row>
          )}
          <Row label="Starting Weapon" hint={WEAPONS[settings.startWeapon].name}>
            <div className="flex gap-1">
              {([1, 2, 3, 4, 5] as WeaponId[]).map((id) => (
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
          </Row>
          <Row label="All Weapons" hint="Off restricts you to the starting gun">
            <Segmented<'on' | 'off'>
              value={settings.allWeapons ? 'on' : 'off'}
              onChange={(v) => set('allWeapons', v === 'on')}
              options={[
                { label: 'ON', value: 'on' },
                { label: 'OFF', value: 'off' },
              ]}
            />
          </Row>
          <Row label="Rifle Optics" hint="Optional red-dot sights (toggle live)">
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
          </Row>
          <Row label="Weapon Finish" hint={SKINS[settings.skin]?.name ?? 'FACTORY'}>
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
          </Row>
        </div>
      )}

      {activeTab === 'controls' && (
        <div className="divide-y divide-[rgba(255,255,255,0.05)]">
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
          <Row label="ADS / Scope Ratio" hint="Sensitivity multiplier while zoomed">
            <Slider
              value={settings.zoomSensRatio}
              min={0.4}
              max={1.6}
              step={0.05}
              onChange={(v) => set('zoomSensRatio', v)}
              format={(v) => v.toFixed(2)}
            />
          </Row>
          <Row
            label="Base FOV"
            hint={`Vertical ${Math.round(settings.baseFov)}° ≈ ${horizFov16x9(settings.baseFov)}° wide on 16:9`}
          >
            <Slider
              value={settings.baseFov}
              min={75}
              max={105}
              step={1}
              onChange={(v) => set('baseFov', v)}
              format={(v) => `${Math.round(v)}°`}
            />
          </Row>
          <Row label="Touch Controls" hint="On-screen joystick & mobile action pads">
            <Segmented<'on' | 'off'>
              value={settings.touchControls ? 'on' : 'off'}
              onChange={(v) => set('touchControls', v === 'on')}
              options={[
                { label: 'ON', value: 'on' },
                { label: 'OFF', value: 'off' },
              ]}
            />
          </Row>
        </div>
      )}

      {activeTab === 'system' && (
        <div className="divide-y divide-[rgba(255,255,255,0.05)]">
          <Row label="Graphics Quality" hint="Lights, texture sharpness & particle range">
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
          <Row label="Dynamic Resolution" hint="Auto-scales DPR to keep 60+ FPS smooth">
            <Segmented<'on' | 'off'>
              value={(settings.dynamicRes ?? true) ? 'on' : 'off'}
              onChange={(v) => set('dynamicRes', v === 'on')}
              options={[
                { label: 'ON', value: 'on' },
                { label: 'OFF', value: 'off' },
              ]}
            />
          </Row>
          <Row label="Master Audio">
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
          </Row>
          <Row label="Performance Overlay" hint="Shows live FPS, frame ms, draw calls & tris">
            <Segmented<'on' | 'off'>
              value={(settings.showPerf ?? false) ? 'on' : 'off'}
              onChange={(v) => set('showPerf', v === 'on')}
              options={[
                { label: 'ON', value: 'on' },
                { label: 'OFF', value: 'off' },
              ]}
            />
          </Row>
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

/* ---------------------------------------------------------------- lobby */
const DESKTOP_BINDS: [string, string][] = [
  ['WASD', 'Move'],
  ['CTRL / C', 'Crouch'],
  ['SPACE', 'Jump'],
  ['SHIFT', 'Walk'],
  ['LMB / RMB', 'Fire / ADS'],
  ['1–5', 'Weapons'],
  ['6–8 / G', 'Grenades'],
  ['R', 'Reload'],
  ['V', 'Suppressor'],
  ['TAB / ESC', 'Board / Menu'],
];

const TOUCH_BINDS: [string, string][] = [
  ['STICK', 'Move'],
  ['DRAG', 'Aim'],
  ['FIRE', 'Shoot'],
  ['ZOOM', 'ADS / Scope'],
  ['CROUCH', 'Duck'],
  ['JUMP', 'Hop'],
  ['RELOAD', 'Reload'],
  ['LAST', 'Swap'],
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
  const set = <K extends keyof MatchSettings>(k: K, v: MatchSettings[K]): void =>
    onChange({ ...settings, [k]: v });

  return (
    <div className="lobby-shell blueprint-grid fixed inset-0 overflow-y-auto no-scrollbar">
      <div className="mx-auto flex min-h-full w-full max-w-[1220px] flex-col px-4 py-5 sm:px-8 sm:py-6">
        {/* Clean Flagship Top Navigation Bar */}
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--orunk-border)] pb-4">
          <div className="flex items-center gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="h-[6px] w-[6px] rounded-full bg-[var(--orunk-accent)] torch-glow" />
                <span className="hud-caption tracking-[0.2em] text-[var(--orunk-accent)]">
                  TACTICAL ARENA FPS
                </span>
              </div>
              <h1 className="font-heading text-[36px] font-bold leading-[0.88] tracking-[0.05em] text-[#f8fafc] sm:text-[46px]">
                STRIKE<span className="text-[var(--orunk-accent)]">1000</span>
              </h1>
            </div>

            <div className="hidden h-9 w-px bg-[var(--orunk-border)] md:block" />

            <div className="hidden flex-wrap items-center gap-2 md:flex">
              <span className="hud-pill flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-medium text-[#cbd5e1]">
                <MapIcon size={12} className="text-[var(--orunk-accent)]" />
                {MAP_META.designation}
              </span>
              <span className="hud-pill flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-medium text-[#cbd5e1]">
                <Flame size={12} className="text-[var(--orunk-accent)]" />
                {TORCHES.length} Lit Sconces
              </span>
              <span className="hud-pill px-2.5 py-1 text-[10px] font-medium text-[#cbd5e1]">
                {settings.mode} · {settings.botCount + 1} Players
              </span>
            </div>
          </div>

          <button
            onClick={onDeploy}
            data-testid="deploy"
            className="deploy-btn flex items-center gap-2.5 px-8 py-3 text-[16px]"
          >
            <Play size={15} fill="currentColor" /> PLAY NOW
          </button>
        </header>

        {/* Main 2-Column Lobby Grid */}
        <div className="mt-5 grid flex-1 grid-cols-1 gap-5 lg:grid-cols-[1fr_392px]">
          {/* LEFT: Map Preview + Visual Skin Cards + Loadout Arsenal + Keycaps */}
          <div className="flex flex-col gap-4">
            {/* Arena Showcase Card */}
            <div className="panel grid grid-cols-1 gap-4 p-4 sm:grid-cols-[156px_1fr] sm:items-center">
              <div className="mx-auto h-[156px] w-[156px] overflow-hidden rounded-[6px] border border-[var(--orunk-border-strong)] bg-[#090c11] p-1">
                <Radar blips={[]} />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-[3px] bg-[rgba(245,166,35,0.16)] px-2 py-0.5 font-heading text-[10px] font-bold tracking-[0.14em] text-[var(--orunk-accent)]">
                    ACTIVE MAP
                  </span>
                  <span className="text-[11px] text-[var(--orunk-muted)]">
                    {MAP_META.sheet}
                  </span>
                </div>
                <h2 className="font-heading mt-1 text-[28px] font-bold leading-none tracking-[0.06em] text-[#f8fafc]">
                  {MAP_META.designation}
                </h2>
                <p className="mt-1.5 max-w-lg text-[12px] leading-relaxed text-[var(--orunk-muted)]">
                  Symmetrical sandstone vault built for fast 1v1 duels and 20-player brawls. Breakable
                  masonry reveals bulletproof brick behind every corridor wall.
                </p>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    ['Size', `${MAP_META.width.toFixed(0)} × ${MAP_META.depth.toFixed(0)} m`],
                    ['Ceiling', `${MAP_META.ceiling.toFixed(2)} m`],
                    ['Cover', `${BRICK_SOLIDS.length} Walls`],
                    ['Max Size', `${MAX_COMBATANTS} / Side`],
                  ].map(([k, v]) => (
                    <div
                      key={k}
                      className="rounded-[4px] border border-[var(--orunk-border)] bg-[rgba(255,255,255,0.025)] px-2.5 py-1.5"
                    >
                      <div className="hud-caption text-[8.5px]">{k}</div>
                      <div className="font-mono-t text-[11.5px] font-semibold text-[#f4f6f8]">{v}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Visual Weapon Finish Selector (7 Named PBR Cards!) */}
            <div className="panel p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Palette size={14} className="text-[var(--orunk-accent)]" />
                  <span className="panel-title">Weapon Finish</span>
                </div>
                <span className="font-heading text-[11px] font-semibold tracking-[0.12em] text-[var(--orunk-accent)]">
                  {SKINS[settings.skin]?.name ?? 'FACTORY'} EQUIPPED
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                {SKIN_ORDER.map((id) => {
                  const skin = SKINS[id];
                  const active = settings.skin === id;
                  const [c0, c1, c2] = skinTriPalette(skin);
                  return (
                    <button
                      key={id}
                      type="button"
                      data-active={active}
                      onClick={() => set('skin', id)}
                      className="skin-card"
                    >
                      <div className="flex h-6 w-full overflow-hidden rounded-[3px] border border-[rgba(0,0,0,0.45)]">
                        <span className="flex-[2]" style={{ backgroundColor: c0 }} />
                        <span className="flex-[1.5]" style={{ backgroundColor: c1 }} />
                        <span className="flex-1" style={{ backgroundColor: c2 }} />
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-heading text-[11px] font-bold tracking-[0.08em] text-[#f4f6f8]">
                          {skin.name}
                        </span>
                        {active && <Check size={11} className="text-[var(--orunk-accent)]" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Clickable Loadout / Arsenal Cards */}
            <div className="panel p-4">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Crosshair size={14} className="text-[var(--orunk-accent)]" />
                  <span className="panel-title">Arsenal — Click to Equip Starting Gun</span>
                </div>
                <span className="text-[10px] text-[var(--orunk-muted)]">
                  {settings.allWeapons ? 'All 5 unlocked in match' : 'Single-weapon mode'}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-5">
                {([1, 2, 3, 4, 5] as WeaponId[]).map((id) => {
                  const w = WEAPONS[id];
                  const selected = settings.startWeapon === id;
                  const dmgPct = Math.min(100, Math.round((w.damage / 115) * 100));
                  const opticLabel =
                    w.zoomFovs.length > 1
                      ? w.zoomFovs.map((z) => `${Math.round(BASE_FOV / z)}×`).join('/')
                      : `${(BASE_FOV / w.zoomFovs[0]).toFixed(1)}×`;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => set('startWeapon', id)}
                      className="skin-card"
                      data-active={selected}
                    >
                      <div className="flex items-center justify-between">
                        <span className="rounded-[2px] bg-[rgba(255,255,255,0.08)] px-1.5 py-[1px] font-mono-t text-[9px] font-bold text-[#cbd5e1]">
                          {id}
                        </span>
                        <span className="font-mono-t text-[9px] font-semibold text-[var(--orunk-accent)]">
                          {opticLabel}
                        </span>
                      </div>
                      <div className="font-heading text-[15px] font-bold leading-tight tracking-[0.06em] text-[#f8fafc]">
                        {w.short}
                      </div>
                      <div className="hud-bar-track h-[3px] w-full">
                        <div
                          className="hud-bar-fill"
                          style={{
                            width: `${dmgPct}%`,
                            backgroundColor: selected ? 'var(--orunk-accent)' : '#cbd5e1',
                          }}
                        />
                      </div>
                      <div className="font-mono-t text-[9px] text-[var(--orunk-muted)]">
                        {w.damage} DMG · {w.mag}/{w.reserve}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Compact Keycap Controls Strip */}
            <div className="panel flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              {(settings.touchControls ? TOUCH_BINDS : DESKTOP_BINDS).map(([k, v]) => (
                <div key={k} className="flex items-center gap-1.5 text-[10.5px]">
                  <span className="keycap">{k}</span>
                  <span className="text-[var(--orunk-muted)]">{v}</span>
                </div>
              ))}
            </div>
          </div>

          {/* RIGHT: Clean Tabbed Settings Card */}
          <aside className="panel flex h-fit flex-col p-4">
            <div className="mb-1 flex items-center justify-between">
              <span className="panel-title">Lobby Settings</span>
              <span className="text-[10px] text-[var(--orunk-muted)]">Auto-saved</span>
            </div>
            <SettingsPanel
              settings={settings}
              onChange={onChange}
              onCustomizeControls={onCustomizeControls}
              onSelectPreset={onSelectPreset}
              layoutPreset={layoutPreset}
            />
            <button
              onClick={onDeploy}
              className="deploy-btn mt-4 flex w-full items-center justify-center gap-2 py-3 text-[14px]"
            >
              <Play size={14} fill="currentColor" /> DEPLOY TO {MAP_META.name}
            </button>
            <div className="mt-2 text-center text-[10px] text-[var(--orunk-muted)]">
              {settings.touchControls
                ? 'Tap viewport after deploy to enter match'
                : 'Click viewport after deploy to lock mouse · ESC for settings'}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
