import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Eye, EyeOff, Grid3x3, RotateCcw, X } from 'lucide-react';
import {
  ALL_ACTIONS,
  PRESETS,
  PRESET_ORDER,
  STICK_BASE,
  applyPreset,
  clampButton,
  cloneLayout,
  padSize,
  snapValue,
  type TouchActionId,
  type TouchButtonDef,
  type TouchLayout,
} from '../game/input/touch-layout';
import { actionMeta } from '../game/input/touch-actions';
import { GLYPHS, anchorStyle, useScreenScale } from './TouchControls';

type DragTarget = TouchActionId | 'stick';

interface DragState {
  id: DragTarget;
  pid: number;
  dx: number;
  dy: number;
}

/**
 * PUBG-style layout editor. Purely presentational: it never touches the engine,
 * and it only renders while the match is paused, so a stray drag can never fire
 * a weapon.
 */
export function TouchLayoutEditor({
  initial,
  onSave,
  onCancel,
}: {
  initial: TouchLayout;
  onSave: (l: TouchLayout) => void;
  onCancel: () => void;
}) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const drag = useRef<DragState | null>(null);
  const [draft, setDraft] = useState<TouchLayout>(() => cloneLayout(initial));
  const [selected, setSelected] = useState<DragTarget | null>(null);
  const scale = useScreenScale();

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const frameRect = (): DOMRect | null =>
    frameRef.current ? frameRef.current.getBoundingClientRect() : null;

  const patch = useCallback((fn: (l: TouchLayout) => void) => {
    setDraft((prev) => {
      const next = cloneLayout(prev);
      fn(next);
      next.preset = 'custom';
      return next;
    });
  }, []);

  const moveTo = useCallback(
    (id: DragTarget, nx: number, ny: number) => {
      patch((l) => {
        if (id === 'stick') {
          l.stick.x = Math.min(0.97, Math.max(0.03, nx));
          l.stick.y = Math.min(0.97, Math.max(0.03, ny));
          return;
        }
        const b = l.buttons.find((x) => x.id === id);
        if (!b) return;
        b.x = nx;
        b.y = ny;
        clampButton(b);
      });
    },
    [patch],
  );

  const beginDrag = (e: React.PointerEvent, id: DragTarget, x: number, y: number): void => {
    e.preventDefault();
    e.stopPropagation();
    const r = frameRect();
    if (!r) return;
    const px = (e.clientX - r.left) / r.width;
    const py = (e.clientY - r.top) / r.height;
    drag.current = { id, pid: e.pointerId, dx: px - x, dy: py - y };
    setSelected(id);
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* capture unsupported */
    }
  };

  const onMove = (e: React.PointerEvent): void => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pid) return;
    e.preventDefault();
    const r = frameRect();
    if (!r) return;
    const px = (e.clientX - r.left) / r.width;
    const py = (e.clientY - r.top) / r.height;
    moveTo(
      d.id,
      snapValue(px - d.dx, draft.snap),
      snapValue(py - d.dy, draft.snap),
    );
  };

  const endDrag = (e: React.PointerEvent): void => {
    if (drag.current && e.pointerId === drag.current.pid) drag.current = null;
  };

  const selectedDef: TouchButtonDef | null = useMemo(() => {
    if (!selected || selected === 'stick') return null;
    return draft.buttons.find((b) => b.id === selected) ?? null;
  }, [draft, selected]);

  const hidden = draft.buttons.filter((b) => !b.visible);

  const setButton = (id: TouchActionId, fn: (b: TouchButtonDef) => void): void => {
    patch((l) => {
      const b = l.buttons.find((x) => x.id === id);
      if (b) {
        fn(b);
        clampButton(b);
      }
    });
  };

  const choosePreset = (id: string): void => {
    const next = applyPreset(id);
    setDraft(next);
    setSelected(null);
  };

  return (
    <div className="fixed inset-0 z-[45] bg-[rgba(6,5,4,0.86)]" data-testid="layout-editor">
      {/* safe frame — identical coordinate space to the live overlay */}
      <div
        ref={frameRef}
        className="absolute"
        style={{
          left: 'env(safe-area-inset-left, 0px)',
          right: 'env(safe-area-inset-right, 0px)',
          top: 'env(safe-area-inset-top, 0px)',
          bottom: 'env(safe-area-inset-bottom, 0px)',
          touchAction: 'none',
        }}
        onPointerMove={onMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {/* grid */}
        <div className="layout-grid absolute inset-0 opacity-[0.22]" />

        {/* header */}
        <div className="absolute inset-x-0 top-0 flex items-center justify-between px-3 py-2">
          <div>
            <div className="hud-caption text-[var(--orunk-accent)]">CUSTOMIZE CONTROLS</div>
            <div className="font-heading text-[13px] tracking-[0.12em] text-[var(--orunk-fg)]">
              DRAG ANY BUTTON · TAP TO RESIZE
            </div>
          </div>
          <div className="flex gap-1.5">
            <button
              type="button"
              className="tactical-btn px-2.5 py-1 text-[10px]"
              data-active={draft.snap}
              onClick={() => setDraft((p) => ({ ...cloneLayout(p), snap: !p.snap }))}
            >
              <Grid3x3 size={11} className="inline" /> SNAP
            </button>
            <button
              type="button"
              className="tactical-btn px-2.5 py-1 text-[10px]"
              onClick={() => setDraft(applyPreset('three-finger'))}
            >
              <RotateCcw size={11} className="inline" /> RESET
            </button>
          </div>
        </div>

        {/* stick */}
        <div
          className="absolute"
          data-selected={selected === 'stick'}
          style={{
            ...anchorStyle(draft.stick.x, draft.stick.y),
            width: STICK_BASE * draft.stick.size * scale,
            height: STICK_BASE * draft.stick.size * scale,
            touchAction: 'none',
            pointerEvents: 'auto',
          }}
          onPointerDown={(e) => beginDrag(e, 'stick', draft.stick.x, draft.stick.y)}
        >
          <div className="joystick-base">
            <div className="joystick-ring" />
            <div className="joystick-knob">
              <span className="joystick-dot" />
            </div>
          </div>
          <span className="layout-tag">STICK</span>
        </div>

        {/* buttons */}
        {draft.buttons.map((def) => {
          if (!def.visible) return null;
          const meta = actionMeta(def.id);
          const Glyph = GLYPHS[meta.glyph];
          const isStrip = def.id === 'weaponStrip';
          const size = padSize(def.id, def, scale);
          return (
            <button
              key={def.id}
              type="button"
              data-selected={selected === def.id}
              data-tone={meta.tone}
              data-action={def.id}
              className={isStrip ? 'layout-strip absolute' : 'touch-pad absolute'}
              style={{
                ...anchorStyle(def.x, def.y),
                ...(isStrip
                  ? { transform: `translate(-50%,-50%) scale(${def.size * scale})` }
                  : { width: size, height: size }),
                opacity: def.opacity,
                touchAction: 'none',
                pointerEvents: 'auto',
              }}
              onPointerDown={(e) => beginDrag(e, def.id, def.x, def.y)}
              onContextMenu={(e) => e.preventDefault()}
            >
              <span className="touch-pad-glyph">
                {isStrip ? <span className="px-8 text-[10px] tracking-[0.2em]">AK-47 30/90</span> : <Glyph size={Math.max(12, Math.round(size * 0.3))} />}
              </span>
              <span className="touch-pad-label">{meta.label}</span>
            </button>
          );
        })}

        {/* ------------------------------------------------------- bottom */}
        <div className="absolute inset-x-0 bottom-0 flex flex-col gap-1.5 p-2">
          {/* preset chips */}
          <div className="no-scrollbar flex gap-1 overflow-x-auto">
            {PRESET_ORDER.map((id) => (
              <button
                key={id}
                type="button"
                data-active={draft.preset === id}
                className="tactical-btn shrink-0 px-2 py-1 text-[9px]"
                onClick={() => choosePreset(id)}
                title={PRESETS[id].note}
              >
                {PRESETS[id].label}
              </button>
            ))}
          </div>

          {/* selected inspector */}
          <div className="panel px-2.5 py-2">
            {selected === null && (
              <div className="text-[10px] leading-relaxed text-[var(--orunk-muted)]">
                Drag a control to move it. Tap to open size, opacity and hide.
                {hidden.length > 0 && ` ${hidden.length} hidden.`}
              </div>
            )}

            {selected === 'stick' && (
              <div className="flex items-center justify-between gap-3">
                <span className="font-heading text-[11px] tracking-[0.12em] text-[var(--orunk-fg)]">
                  STICK
                </span>
                <input
                  type="range"
                  min={0.6}
                  max={1.7}
                  step={0.05}
                  value={draft.stick.size}
                  onChange={(e) =>
                    setDraft((p) => {
                      const n = cloneLayout(p);
                      n.stick.size = Number(e.target.value);
                      n.preset = 'custom';
                      return n;
                    })
                  }
                  className="w-[130px]"
                />
                <span className="font-mono-t w-8 text-right text-[10px] text-[var(--orunk-accent)]">
                  {draft.stick.size.toFixed(2)}
                </span>
              </div>
            )}

            {selectedDef && (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-heading text-[11px] tracking-[0.12em] text-[var(--orunk-fg)]">
                    {actionMeta(selectedDef.id).label}
                  </span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      className="tactical-btn px-2 py-0.5 text-[9px]"
                      onClick={() => setButton(selectedDef.id, (b) => (b.visible = false))}
                    >
                      <EyeOff size={10} className="inline" /> HIDE
                    </button>
                    <button
                      type="button"
                      className="tactical-btn px-2 py-0.5 text-[9px]"
                      onClick={() => setSelected(null)}
                    >
                      DONE
                    </button>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="hud-caption">SIZE</span>
                  <input
                    type="range"
                    min={0.7}
                    max={1.6}
                    step={0.05}
                    value={selectedDef.size}
                    onChange={(e) =>
                      setButton(selectedDef.id, (b) => (b.size = Number(e.target.value)))
                    }
                    className="w-[120px]"
                  />
                  <span className="font-mono-t w-8 text-right text-[10px] text-[var(--orunk-accent)]">
                    {selectedDef.size.toFixed(2)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="hud-caption">ALPHA</span>
                  <input
                    type="range"
                    min={0.25}
                    max={1}
                    step={0.05}
                    value={selectedDef.opacity}
                    onChange={(e) =>
                      setButton(selectedDef.id, (b) => (b.opacity = Number(e.target.value)))
                    }
                    className="w-[120px]"
                  />
                  <span className="font-mono-t w-8 text-right text-[10px] text-[var(--orunk-accent)]">
                    {selectedDef.opacity.toFixed(2)}
                  </span>
                </div>
              </div>
            )}

            {/* re-enable anything hidden */}
            {hidden.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1 border-t border-[var(--orunk-border)] pt-1.5">
                {hidden.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    className="tactical-btn px-1.5 py-0.5 text-[9px]"
                    onClick={() => setButton(b.id, (x) => (x.visible = true))}
                  >
                    <Eye size={9} className="inline" /> {actionMeta(b.id).label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={onCancel}
              className="tactical-btn flex-1 py-2 text-[11px]"
            >
              <X size={12} className="inline" /> CANCEL
            </button>
            <button
              type="button"
              data-testid="layout-save"
              onClick={() => onSave(draft)}
              className="deploy-btn flex-1 py-2 text-[11px]"
            >
              <Check size={12} className="inline" /> SAVE LAYOUT
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Kept next to the editor so both share the exact action ordering. */
export const EDITABLE_ACTIONS = ALL_ACTIONS;
