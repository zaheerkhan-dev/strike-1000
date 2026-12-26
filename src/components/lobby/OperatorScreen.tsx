/**
 * Screen 3 — `OPERATOR` (PUBG-Style Interactive 3D Modular Character Wardrobe).
 *
 * Showcases our live 8-part Counter-Terrorist (`BaseOperator` + 7 detachable
 * slots) with real-time slot equipping, accessory sub-toggles (`Headset`,
 * `Boom Mic`, `Knee Pads`, `Holster`, `Belt`), camera zoom presets, and a clean
 * Terrorist faction tab ready to plug in as soon as Astra's T kit arrives.
 */
import { useMemo, useState } from 'react';
import { Eye, EyeOff, Focus, Lock, MoveHorizontal, RotateCcw, Shield } from 'lucide-react';
import {
  DEFAULT_CT_LOADOUT,
  OUTFIT_SLOTS,
  type OutfitSlotId,
} from '../../game/renderer/character-catalog';
import type { MatchSettings } from '../../game/types';
import { OperatorStage3D } from './OperatorStage3D';

interface SlotRowMeta {
  readonly id: OutfitSlotId;
  readonly label: string;
  readonly item: string;
  readonly subParts?: ReadonlyArray<{ readonly key: string; readonly label: string }>;
}

const CT_SLOT_ROWS: readonly SlotRowMeta[] = [
  {
    id: 'helmet',
    label: 'Headgear',
    item: 'High-Cut Tactical Helmet',
    subParts: [
      { key: 'Headset', label: 'Headset' },
      { key: 'Microphone', label: 'Boom Mic' },
    ],
  },
  { id: 'mask', label: 'Face & Eyes', item: 'Balaclava & Smoked Goggles' },
  { id: 'vest', label: 'Armor', item: 'Charcoal Plate Carrier' },
  { id: 'shirt', label: 'Upper Body', item: 'Night-Slate Field Shirt' },
  {
    id: 'pants',
    label: 'Lower Body',
    item: 'Cargo Trousers',
    subParts: [
      { key: 'Slot_KneePads', label: 'Knee Pads' },
      { key: 'Slot_Holster', label: 'Holster' },
      { key: 'Slot_Belt', label: 'Belt' },
    ],
  },
  { id: 'gloves', label: 'Hands', item: 'Graphite Tactical Gloves' },
  { id: 'boots', label: 'Footwear', item: 'Obsidian Combat Boots' },
];

const ALL_SLOTS_ON: Record<OutfitSlotId, boolean> = {
  helmet: true,
  mask: true,
  vest: true,
  shirt: true,
  pants: true,
  gloves: true,
  boots: true,
};

const ALL_SUBS_ON: Record<string, boolean> = {
  Headset: true,
  Microphone: true,
  Slot_KneePads: true,
  Slot_Holster: true,
  Slot_Belt: true,
};

export function OperatorScreen({
  settings,
  onChange,
  paused = false,
}: {
  settings: MatchSettings;
  onChange: (s: MatchSettings) => void;
  paused?: boolean;
}) {
  const [faction, setFaction] = useState<'CT' | 'T'>('CT');
  const [focusMode, setFocusMode] = useState<'full' | 'head'>('full');

  const loadout = settings.playerLoadout;

  const enabledSlots = useMemo(() => {
    const out = { ...ALL_SLOTS_ON };
    for (const slot of OUTFIT_SLOTS) {
      out[slot] = Boolean(loadout.slots[slot]);
    }
    return out;
  }, [loadout]);

  const subToggles = useMemo<Record<string, boolean>>(() => {
    const out: Record<string, boolean> = { ...ALL_SUBS_ON };
    if (loadout.subToggles) {
      for (const [k, v] of Object.entries(loadout.subToggles)) {
        if (typeof v === 'boolean') out[k] = v;
      }
    }
    return out;
  }, [loadout]);

  const equippedCount = OUTFIT_SLOTS.filter((s) => enabledSlots[s]).length;

  const toggleSlot = (slot: OutfitSlotId): void => {
    const nextItem = enabledSlots[slot] ? null : (DEFAULT_CT_LOADOUT.slots[slot] ?? null);
    onChange({
      ...settings,
      playerLoadout: {
        ...loadout,
        slots: { ...loadout.slots, [slot]: nextItem },
      },
    });
  };

  const toggleSub = (key: string): void => {
    onChange({
      ...settings,
      playerLoadout: {
        ...loadout,
        subToggles: { ...subToggles, [key]: !(subToggles[key] ?? true) },
      },
    });
  };

  const resetAll = (): void => {
    onChange({
      ...settings,
      playerLoadout: {
        baseId: 'operator_v9',
        slots: { ...DEFAULT_CT_LOADOUT.slots },
        subToggles: { ...ALL_SUBS_ON },
      },
    });
  };

  return (
    <main
      data-testid="operator-screen"
      className="stage-shell no-scrollbar relative grid min-h-0 flex-1 grid-cols-1 overflow-y-auto sm:grid-cols-[1fr_290px] sm:overflow-hidden lg:grid-cols-[1fr_360px]"
    >
      {/* Left/Center: Live 3D Operator Stage */}
      <div className="relative flex min-h-[260px] flex-col sm:min-h-0">
        {/* Top-Left Faction Switcher & Title */}
        <div className="absolute left-4 top-3 z-10 flex flex-col gap-2 sm:left-5 sm:top-4">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-active={faction === 'CT'}
              onClick={() => setFaction('CT')}
              className="tactical-btn flex items-center gap-1.5 px-3 py-1.5 text-[11px]"
            >
              <Shield size={12} /> Counter-Terrorist
            </button>
            <button
              type="button"
              data-active={faction === 'T'}
              onClick={() => setFaction('T')}
              className="tactical-btn flex items-center gap-1.5 px-3 py-1.5 text-[11px] opacity-80"
            >
              <Lock size={11} /> Terrorist
            </button>
          </div>

          <div className="pointer-events-none">
            <h1 className="font-heading text-[26px] font-bold uppercase leading-none tracking-[0.06em] text-[#f8fafc] sm:text-[36px]">
              {faction === 'CT' ? 'CT Tactical Unit' : 'Insurgent Squad'}
            </h1>
            <div className="mt-1 flex items-center gap-2 text-[11px] text-[var(--orunk-muted)]">
              <MoveHorizontal size={12} />
              <span>
                {faction === 'CT'
                  ? 'Drag to orbit 360° · Scroll / Pinch to zoom'
                  : 'Modular Terrorist 3D gear arriving next'}
              </span>
            </div>
          </div>
        </div>

        {/* 3D Pedestal or Coming-Soon T Card */}
        <div className="min-h-0 flex-1">
          {faction === 'CT' ? (
            <OperatorStage3D
              enabledSlots={enabledSlots}
              subToggles={subToggles}
              focusMode={focusMode}
              paused={paused}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center p-6">
              <div className="panel max-w-sm p-6 text-center">
                <Lock size={28} className="mx-auto text-[var(--orunk-accent)]" />
                <div className="font-heading mt-3 text-[22px] font-bold uppercase tracking-[0.08em] text-[#f8fafc]">
                  Terrorist Modular Kit
                </div>
                <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--orunk-muted)]">
                  The 7-slot modular Terrorist uniform plugs straight into this same wardrobe once
                  its 3D gear pieces are ready.
                </p>
                <button
                  type="button"
                  onClick={() => setFaction('CT')}
                  className="tactical-btn mt-4 px-4 py-2 text-[11px]"
                >
                  Back to Counter-Terrorist
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Bottom-Left Camera Framing & Quick Reset Controls */}
        {faction === 'CT' && (
          <div className="absolute bottom-4 left-5 z-10 flex items-center gap-2">
            <button
              type="button"
              data-active={focusMode === 'full'}
              onClick={() => setFocusMode('full')}
              className="tactical-btn flex items-center gap-1.5 px-3 py-1.5 text-[11px]"
            >
              Full Body
            </button>
            <button
              type="button"
              data-active={focusMode === 'head'}
              onClick={() => setFocusMode('head')}
              className="tactical-btn flex items-center gap-1.5 px-3 py-1.5 text-[11px]"
            >
              <Focus size={12} /> Headgear
            </button>
            <button
              type="button"
              onClick={resetAll}
              className="tactical-btn flex items-center gap-1.5 px-3 py-1.5 text-[11px]"
            >
              <RotateCcw size={12} /> Reset Kit
            </button>
          </div>
        )}
      </div>

      {/* Right Panel: PUBG-Style 7-Slot Modular Gear Inspector */}
      <aside className="no-scrollbar flex flex-col justify-between gap-4 border-t border-[var(--orunk-border)] bg-[rgba(11,14,20,0.92)] p-4 backdrop-blur-md sm:min-h-0 sm:overflow-y-auto sm:border-l sm:border-t-0 sm:p-5">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <span className="panel-title">Modular Wardrobe</span>
              <div className="mt-0.5 text-[10px] text-[var(--orunk-muted)]">
                Syncs live to 1st-person sleeves &amp; hands
              </div>
            </div>
            <span className="font-mono-t text-[11px] font-semibold text-[var(--orunk-accent)]">
              {equippedCount} / {OUTFIT_SLOTS.length} Equipped
            </span>
          </div>

          <div className="space-y-2">
            {CT_SLOT_ROWS.map((row) => {
              const on = enabledSlots[row.id];
              return (
                <div
                  key={row.id}
                  className={`rounded-[6px] border transition-colors ${
                    on
                      ? 'border-[rgba(255,255,255,0.12)] bg-[rgba(255,255,255,0.035)]'
                      : 'border-[rgba(255,255,255,0.06)] bg-[rgba(0,0,0,0.22)] opacity-75'
                  }`}
                >
                  <button
                    type="button"
                    data-testid={`operator-slot-${row.id}`}
                    disabled={faction !== 'CT'}
                    onClick={() => toggleSlot(row.id)}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left"
                  >
                    <div className="min-w-0">
                      <div className="font-heading text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--orunk-muted)]">
                        {row.label}
                      </div>
                      <div className="truncate text-[12.5px] font-semibold text-[#f4f6f8]">
                        {row.item}
                      </div>
                    </div>
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] border ${
                        on
                          ? 'border-[rgba(245,166,35,0.45)] bg-[rgba(245,166,35,0.14)] text-[var(--orunk-accent)]'
                          : 'border-[rgba(255,255,255,0.1)] bg-transparent text-[var(--orunk-muted)]'
                      }`}
                    >
                      {on ? <Eye size={13} /> : <EyeOff size={13} />}
                    </span>
                  </button>

                  {on && row.subParts && faction === 'CT' && (
                    <div className="flex flex-wrap gap-1.5 border-t border-[rgba(255,255,255,0.06)] px-3 py-2">
                      {row.subParts.map((sp) => {
                        const subOn = subToggles[sp.key] ?? true;
                        const micBlocked = sp.key === 'Microphone' && !(subToggles.Headset ?? true);
                        return (
                          <button
                            key={sp.key}
                            type="button"
                            disabled={micBlocked}
                            data-active={subOn && !micBlocked}
                            onClick={() => toggleSub(sp.key)}
                            className="tactical-btn px-2 py-0.5 text-[10px] disabled:opacity-40"
                          >
                            {sp.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-[6px] border border-[var(--orunk-border)] bg-[rgba(0,0,0,0.24)] p-3 text-[11px] leading-relaxed text-[var(--orunk-muted)]">
          Toggle any gear piece above to inspect how your operator looks with or without it. In-match
          CT squadmates deploy in full tactical kit.
        </div>
      </aside>
    </main>
  );
}
