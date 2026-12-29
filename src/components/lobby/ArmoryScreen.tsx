/**
 * Screen 2 — `ARMORY` (CS2 / COD Gunsmith with Live Interactive 3D Weapon Turntable).
 *
 * Single source of truth for starting weapon, 7 PBR skins, rifle optics, and
 * M4A1 suppressor preview — zero duplication with the Home screen.
 */
import { useState } from 'react';
import { Check, MoveHorizontal, Sparkles } from 'lucide-react';
import { BASE_FOV } from '../../game/constants';
import { SKINS, SKIN_ORDER } from '../../game/renderer/skins';
import type { MatchSettings, WeaponId } from '../../game/types';
import { PELLETS, SHOTGUN } from '../../game/weapons/shotgun';
import { KNIFE, WEAPONS, WEAPON_ORDER } from '../../game/weapons/weapon-specs';
import { knifeDamage } from '../../game/weapons/knife';
import { Segmented, skinTriPalette } from './SettingsControls';
import { WeaponStage3D } from './WeaponStage3D';

const WEAPON_ROLES: Record<WeaponId, string> = {
  1: 'Assault Rifle · High Impact',
  2: 'Tactical Carbine · Balanced',
  3: 'Submachine Gun · Close Quarters',
  4: 'Heavy Pistol · High Armor Pen',
  5: 'Bolt-Action Sniper · One-Shot',
  6: 'Pump Shotgun · Close Range',
  7: 'Combat Knife · Silent',
};

function StatBar({ label, value, pct }: { label: string; value: string; pct: number }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-heading uppercase tracking-[0.11em] text-[var(--orunk-muted)]">
          {label}
        </span>
        <span className="font-mono-t font-semibold text-[#e2e8f0]">{value}</span>
      </div>
      <div className="hud-bar-track h-[4px] w-full">
        <div
          className="hud-bar-fill bg-[var(--orunk-accent)]"
          style={{ width: `${Math.max(8, Math.min(100, pct))}%` }}
        />
      </div>
    </div>
  );
}

export function ArmoryScreen({
  settings,
  onChange,
  paused = false,
}: {
  settings: MatchSettings;
  onChange: (s: MatchSettings) => void;
  paused?: boolean;
}) {
  const [inspectId, setInspectId] = useState<WeaponId>(settings.startWeapon);
  const [previewSilenced, setPreviewSilenced] = useState(false);

  const w = WEAPONS[inspectId];
  const isEquipped = settings.startWeapon === inspectId;
  const isKnife = inspectId === KNIFE;

  const opticSupported = inspectId === 1 || inspectId === 2;
  const opticOn =
    inspectId === 2 ? (settings.m4Optic ?? true) : inspectId === 1 ? (settings.akOptic ?? false) : false;

  const toggleOptic = (): void => {
    if (inspectId === 2) onChange({ ...settings, m4Optic: !(settings.m4Optic ?? true) });
    else if (inspectId === 1) onChange({ ...settings, akOptic: !(settings.akOptic ?? false) });
  };

  const accuracyPct = Math.round(Math.max(20, Math.min(100, (1 - w.baseSpread / 0.0055) * 100)));
  const mobilityPct = Math.round(((w.maxSpeed - 4.5) / 1.6) * 100);
  const fireRatePct = Math.round((w.rpm / 850) * 100);
  const pellets = inspectId === SHOTGUN ? PELLETS : 1;
  const damagePct = Math.min(100, Math.round(((w.damage * pellets) / 115) * 100));
  const zoomLabel =
    w.zoomFovs.length > 1
      ? w.zoomFovs.map((z) => `${Math.round(BASE_FOV / z)}×`).join(' / ')
      : `${(BASE_FOV / w.zoomFovs[0]).toFixed(1)}×`;

  return (
    <main
      data-testid="armory-screen"
      className="stage-shell no-scrollbar relative grid min-h-0 flex-1 grid-cols-1 overflow-y-auto sm:grid-cols-[1fr_290px] sm:overflow-hidden lg:grid-cols-[1fr_360px]"
    >
      {/* Left/Center: Full 3D Interactive Weapon Stage + Bottom 5-Weapon Selector Rail */}
      <div className="relative flex min-h-[240px] flex-col sm:min-h-0">
        {/* Top-Left Weapon Title Overlay */}
        <div className="pointer-events-none absolute left-4 top-3 z-10 sm:left-5 sm:top-4">
          <div className="font-heading text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--orunk-accent)]">
            {WEAPON_ROLES[inspectId]}
          </div>
          <h1 className="font-heading text-[28px] font-bold uppercase leading-none tracking-[0.06em] text-[#f8fafc] sm:text-[38px]">
            {w.name}
          </h1>
          <div className="mt-1.5 flex items-center gap-2 text-[11px] text-[var(--orunk-muted)]">
            <MoveHorizontal size={12} />
            <span>Drag to rotate · Scroll / Pinch to zoom</span>
          </div>
        </div>

        {/* 3D Interactive Viewport */}
        <div className="min-h-0 flex-1">
          <WeaponStage3D
            weaponId={inspectId}
            skinId={settings.skin}
            opticVisible={opticOn}
            silenced={inspectId === 2 && previewSilenced}
            paused={paused}
          />
        </div>

        {/* Bottom 5-Weapon Selector Rail */}
        <div className="relative z-10 border-t border-[var(--orunk-border)] bg-[rgba(8,10,14,0.78)] px-2.5 py-2.5 backdrop-blur-md sm:px-4 sm:py-3">
          <div className="mx-auto grid max-w-[840px] gap-1 sm:gap-2" style={{ gridTemplateColumns: `repeat(${WEAPON_ORDER.length}, minmax(0, 1fr))` }}>
            {WEAPON_ORDER.map((id) => {
              const item = WEAPONS[id];
              const viewing = inspectId === id;
              const equipped = settings.startWeapon === id;
              return (
                <button
                  key={id}
                  type="button"
                  data-testid={`armory-weapon-${id}`}
                  data-active={viewing}
                  onClick={() => setInspectId(id)}
                  className="skin-card relative flex-col gap-0.5 px-1.5 py-1.5 sm:gap-1 sm:px-3 sm:py-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono-t text-[9.5px] font-bold text-[var(--orunk-muted)] sm:text-[10px]">
                      0{item.slot}
                    </span>
                    {equipped && (
                      <span className="h-2 w-2 rounded-full bg-[var(--orunk-accent)] shadow-[0_0_8px_rgba(245,166,35,0.9)]" />
                    )}
                  </div>
                  <div className="font-heading truncate text-[12px] font-bold uppercase leading-tight tracking-[0.05em] text-[#f8fafc] sm:text-[15px] sm:tracking-[0.06em]">
                    {item.short}
                  </div>
                  <div className="font-mono-t text-[9px] text-[var(--orunk-muted)] sm:text-[9.5px]">
                    {id === KNIFE ? 'Always' : `${item.mag}/${item.reserve}`}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Right Inspector Panel: Stats, 7 Skins, Attachments & Equip CTA */}
      <aside className="no-scrollbar flex flex-col justify-between gap-4 border-t border-[var(--orunk-border)] bg-[rgba(11,14,20,0.92)] p-4 backdrop-blur-md sm:min-h-0 sm:overflow-y-auto sm:border-l sm:border-t-0 sm:p-5">
        <div className="space-y-5">
          {/* Performance Stats */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="panel-title">Ballistics</span>
              <span className="font-mono-t text-[10.5px] text-[var(--orunk-muted)]">
                {isKnife ? 'Left slash · Right stab' : `Zoom ${zoomLabel} · Reload ${w.reloadTime.toFixed(1)}s`}
              </span>
            </div>
            <StatBar label="Damage" value={pellets > 1 ? `${w.damage} × ${pellets}` : `${w.damage}`} pct={damagePct} />
            {isKnife ? (
              <>
                <StatBar label="Stab" value={`${knifeDamage('stab', false, false)}`} pct={(knifeDamage('stab', false, false) / 115) * 100} />
                <StatBar label="From Behind" value="Stab kills" pct={100} />
              </>
            ) : (
              <>
                <StatBar label="Fire Rate" value={`${w.rpm} RPM`} pct={fireRatePct} />
                <StatBar label="Accuracy" value={`${accuracyPct}`} pct={accuracyPct} />
              </>
            )}
            <StatBar label="Mobility" value={`${Math.min(100, mobilityPct)}`} pct={mobilityPct} />
          </div>

          {/* 7 Live PBR Weapon Finishes */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="panel-title flex items-center gap-1.5">
                <Sparkles size={12} className="text-[var(--orunk-accent)]" />
                Weapon Finish
              </span>
              <span className="font-heading text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--orunk-accent)]">
                {SKINS[settings.skin]?.name ?? 'FACTORY'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {SKIN_ORDER.map((id) => {
                const skin = SKINS[id];
                const active = settings.skin === id;
                const [c0, c1, c2] = skinTriPalette(skin);
                return (
                  <button
                    key={id}
                    type="button"
                    data-testid={`armory-skin-${id}`}
                    data-active={active}
                    onClick={() => onChange({ ...settings, skin: id })}
                    className="skin-card flex-row items-center gap-1.5 px-2 py-2 lg:gap-2.5 lg:px-2.5"
                  >
                    <span className="flex h-5 w-6 shrink-0 overflow-hidden rounded-[3px] border border-[rgba(0,0,0,0.45)] lg:w-8">
                      <span className="flex-[2]" style={{ backgroundColor: c0 }} />
                      <span className="flex-[1.5]" style={{ backgroundColor: c1 }} />
                      <span className="flex-1" style={{ backgroundColor: c2 }} />
                    </span>
                    <span className="font-heading flex-1 truncate text-[11.5px] font-bold uppercase tracking-[0.07em] text-[#f4f6f8]">
                      {skin.name}
                    </span>
                    {active && <Check size={12} className="shrink-0 text-[var(--orunk-accent)]" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Attachments (Optics + M4A1 Suppressor Preview) */}
          {opticSupported && (
            <div className="space-y-2 rounded-[6px] border border-[var(--orunk-border)] bg-[rgba(0,0,0,0.24)] p-3">
              <div className="panel-title">Attachments</div>
              <div className="flex items-center justify-between pt-1">
                <div>
                  <div className="font-heading text-[12.5px] font-semibold uppercase tracking-[0.08em] text-[#f4f6f8]">
                    Red-Dot Optic
                  </div>
                  <div className="text-[10.5px] text-[var(--orunk-muted)]">
                    Clean 2 MOA illuminated sight picture
                  </div>
                </div>
                <Segmented<'on' | 'off'>
                  value={opticOn ? 'on' : 'off'}
                  onChange={(v) => {
                    if ((v === 'on') !== opticOn) toggleOptic();
                  }}
                  options={[
                    { label: 'ON', value: 'on' },
                    { label: 'OFF', value: 'off' },
                  ]}
                />
              </div>

              {inspectId === 2 && (
                <div className="flex items-center justify-between border-t border-[rgba(255,255,255,0.06)] pt-2">
                  <div>
                    <div className="font-heading text-[12.5px] font-semibold uppercase tracking-[0.08em] text-[#f4f6f8]">
                      Suppressor Preview
                    </div>
                    <div className="text-[10.5px] text-[var(--orunk-muted)]">
                      Press V in-match to attach or remove
                    </div>
                  </div>
                  <Segmented<'on' | 'off'>
                    value={previewSilenced ? 'on' : 'off'}
                    onChange={(v) => setPreviewSilenced(v === 'on')}
                    options={[
                      { label: 'ON', value: 'on' },
                      { label: 'OFF', value: 'off' },
                    ]}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom Primary Equip Action */}
        <div className="border-t border-[var(--orunk-border)] pt-4">
          <button
            type="button"
            disabled={isEquipped || isKnife}
            onClick={() => onChange({ ...settings, startWeapon: inspectId })}
            className={
              isEquipped || isKnife
                ? 'flex w-full items-center justify-center gap-2 rounded-[5px] border border-[rgba(61,214,140,0.4)] bg-[rgba(61,214,140,0.12)] py-3 font-heading text-[13px] font-bold uppercase tracking-[0.14em] text-[#3dd68c]'
                : 'deploy-btn flex w-full items-center justify-center gap-2 py-3 text-[14px]'
            }
          >
            {isKnife ? (
              <>
                <Check size={15} /> ALWAYS ON YOUR BELT · PRESS X
              </>
            ) : isEquipped ? (
              <>
                <Check size={15} /> STARTING WEAPON EQUIPPED
              </>
            ) : (
              <>EQUIP {w.short} AS STARTING WEAPON</>
            )}
          </button>
        </div>
      </aside>
    </main>
  );
}
