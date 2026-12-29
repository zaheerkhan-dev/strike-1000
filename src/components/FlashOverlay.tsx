import { useEffect, useRef } from 'react';
import type { GameEngine } from '../game/engine/game-engine';
import type { ScreenFxState } from '../game/types';

/**
 * 60 fps zero-React-re-render sensory screen overlay for:
 *   1. M84 Flashbang Retinal Afterimage Burn-In (exact captured WebGL frame
 *      ghosted, bleached, and lagging behind player head turns + chromatic
 *      double-vision split + blinding whiteout + peripheral recovery haze)
 *   2. M18 Volumetric Smoke inside-cloud fog veil tinted by corridor torchlight
 *   3. The bomb's flash, one soft fade that covers the map changing underneath
 *   4. The heat round the edges of the screen while you are on fire
 *
 * Driven directly via `engine.subscribeScreenFx(...)` mutating canvas/DOM refs
 * in place so frame pacing stays silky at 60–240 Hz.
 */
export function FlashOverlay({ engine }: { engine: GameEngine }) {
  const afterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const ghostRedRef = useRef<HTMLCanvasElement | null>(null);
  const whiteRef = useRef<HTMLDivElement | null>(null);
  const haloRef = useRef<HTMLDivElement | null>(null);
  const smokeRef = useRef<HTMLDivElement | null>(null);
  const bombRef = useRef<HTMLDivElement | null>(null);
  const burnRef = useRef<HTMLDivElement | null>(null);
  const lastSnapId = useRef(-1);
  const lastSmokeKey = useRef(-1);
  const wasActiveRef = useRef(true);

  useEffect(() => {
    const syncSnapshot = (fx: ScreenFxState): void => {
      if (fx.flashSnapshotId === lastSnapId.current || !fx.flashSnapshotCanvas) return;
      lastSnapId.current = fx.flashSnapshotId;
      const src = fx.flashSnapshotCanvas;

      // Primary bleached retinal burn-in canvas
      const main = afterCanvasRef.current;
      if (main) {
        if (main.width !== src.width || main.height !== src.height) {
          main.width = src.width;
          main.height = src.height;
        }
        const ctx = main.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, main.width, main.height);
          ctx.filter = 'brightness(1.42) contrast(1.32) saturate(0.28) blur(1.4px)';
          ctx.drawImage(src, 0, 0, main.width, main.height);
          ctx.filter = 'none';
          // Subtle warm-white highlight bloom burned into the retina
          ctx.globalCompositeOperation = 'screen';
          ctx.fillStyle = 'rgba(232, 240, 255, 0.24)';
          ctx.fillRect(0, 0, main.width, main.height);
          ctx.globalCompositeOperation = 'source-over';
        }
      }

      // Secondary offset chromatic double-vision echo canvas
      const ghost = ghostRedRef.current;
      if (ghost) {
        if (ghost.width !== src.width || ghost.height !== src.height) {
          ghost.width = src.width;
          ghost.height = src.height;
        }
        const gctx = ghost.getContext('2d');
        if (gctx) {
          gctx.clearRect(0, 0, ghost.width, ghost.height);
          gctx.filter = 'brightness(1.35) contrast(1.45) saturate(0.15) blur(2.6px)';
          gctx.drawImage(src, 0, 0, ghost.width, ghost.height);
          gctx.filter = 'none';
          gctx.globalCompositeOperation = 'multiply';
          gctx.fillStyle = 'rgba(185, 228, 255, 1.0)';
          gctx.fillRect(0, 0, ghost.width, ghost.height);
          gctx.globalCompositeOperation = 'source-over';
        }
      }
    };

    const onFx = (fx: ScreenFxState): void => {
      const veil = bombRef.current;
      if (veil) {
        veil.style.display = fx.bombVeil > 0.004 ? 'block' : 'none';
        veil.style.opacity = fx.bombVeil.toFixed(3);
        veil.style.background = fx.bombVeilDim ? '#2b1d18' : '#fff8ec';
      }

      const heat = burnRef.current;
      if (heat) {
        const on = fx.burn > 0.004;
        heat.style.display = on ? 'block' : 'none';
        // Firelight never holds still; Reduced effects keeps it steady.
        const t = performance.now() / 1000;
        const flicker = fx.bombVeilDim ? 0.85 : 0.84 + 0.1 * Math.sin(t * 17) + 0.06 * Math.sin(t * 41);
        if (on) heat.style.opacity = (Math.min(1, 0.35 + fx.burn * 0.65) * Math.min(1, fx.burn * 5) * flicker).toFixed(3);
      }

      const active =
        fx.flashWhite > 0.004 ||
        fx.flashAfterimage > 0.005 ||
        fx.flashBlur > 0.008 ||
        fx.smokeVeil > 0.008;

      if (!active) {
        if (!wasActiveRef.current) return;
        wasActiveRef.current = false;
        if (afterCanvasRef.current) afterCanvasRef.current.style.display = 'none';
        if (ghostRedRef.current) ghostRedRef.current.style.display = 'none';
        if (whiteRef.current) whiteRef.current.style.display = 'none';
        if (haloRef.current) haloRef.current.style.display = 'none';
        if (smokeRef.current) smokeRef.current.style.display = 'none';
        return;
      }
      wasActiveRef.current = true;

      syncSnapshot(fx);

      // 1. Retinal Afterimage Burn-In (drifts gently behind player yaw/pitch turns!)
      const main = afterCanvasRef.current;
      const clampDx = Math.max(-38, Math.min(38, fx.flashDriftX));
      const clampDy = Math.max(-38, Math.min(38, fx.flashDriftY));
      if (main) {
        if (fx.flashAfterimage > 0.005) {
          main.style.display = 'block';
          main.style.opacity = fx.flashAfterimage.toFixed(3);
          const scale = 1.12 + fx.flashBlur * 0.035;
          main.style.transform = `translate3d(${clampDx.toFixed(1)}px, ${clampDy.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
        } else {
          main.style.display = 'none';
        }
      }

      // 2. Chromatic double-vision retinal echo
      const ghost = ghostRedRef.current;
      if (ghost) {
        const gOp = fx.flashAfterimage * fx.flashBlur * 0.58;
        if (gOp > 0.006) {
          ghost.style.display = 'block';
          ghost.style.opacity = gOp.toFixed(3);
          const gx = Math.max(-44, Math.min(44, -clampDx * 0.85 + (8 + fx.flashBlur * 12)));
          const gy = Math.max(-44, Math.min(44, -clampDy * 0.65 + fx.flashBlur * 5));
          ghost.style.transform = `translate3d(${gx.toFixed(1)}px, ${gy.toFixed(1)}px, 0) scale(1.14)`;
        } else {
          ghost.style.display = 'none';
        }
      }

      // 3. Peak blinding whiteout flash veil
      const white = whiteRef.current;
      if (white) {
        if (fx.flashWhite > 0.004) {
          white.style.display = 'block';
          white.style.opacity = Math.min(1, fx.flashWhite).toFixed(3);
        } else {
          white.style.display = 'none';
        }
      }

      // 4. Concussive peripheral glare & recovery vignette
      const halo = haloRef.current;
      if (halo) {
        if (fx.flashBlur > 0.008) {
          halo.style.display = 'block';
          halo.style.opacity = Math.min(0.92, fx.flashBlur * 0.85).toFixed(3);
        } else {
          halo.style.display = 'none';
        }
      }

      // 5. Inside-smoke atmospheric volumetric fog veil
      const smoke = smokeRef.current;
      if (smoke) {
        if (fx.smokeVeil > 0.008) {
          const w = fx.smokeWarmth;
          const r = Math.round(138 + w * 26);
          const g = Math.round(142 + w * 14);
          const b = Math.round(146 - w * 8);
          const key = (r << 16) | (g << 8) | b;
          smoke.style.display = 'block';
          smoke.style.opacity = Math.min(0.92, fx.smokeVeil).toFixed(3);
          if (lastSmokeKey.current !== key) {
            lastSmokeKey.current = key;
            smoke.style.background = `radial-gradient(circle at 50% 45%, rgba(${r},${g},${b},0.88) 0%, rgba(${Math.round(r * 0.78)},${Math.round(g * 0.78)},${Math.round(b * 0.8)},0.96) 100%)`;
          }
        } else {
          smoke.style.display = 'none';
        }
      }
    };

    return engine.subscribeScreenFx(onFx);
  }, [engine]);

  return (
    <div
      data-testid="flash-overlay"
      className="pointer-events-none absolute inset-0 z-[12] overflow-hidden"
    >
      {/* The bomb's flash */}
      <div ref={bombRef} data-testid="bomb-veil" className="absolute inset-0 z-[1]" style={{ display: 'none' }} />

      {/* On fire: heat at the edges, the middle left clear to aim through */}
      <div
        ref={burnRef}
        data-testid="burn-edge"
        className="absolute inset-0"
        style={{
          display: 'none',
          background:
            'radial-gradient(ellipse at 50% 42%, rgba(255,120,30,0) 46%, rgba(255,112,26,0.26) 74%, rgba(255,74,10,0.62) 100%), linear-gradient(to top, rgba(255,140,40,0.42), rgba(255,110,30,0) 34%)',
        }}
      />

      {/* Inside M18 smoke cloud fog veil */}
      <div
        ref={smokeRef}
        className="absolute inset-0"
        style={{ display: 'none', backdropFilter: 'blur(3px)' }}
      />

      {/* Primary exact-frame Retinal Afterimage Burn-In */}
      <canvas
        ref={afterCanvasRef}
        className="absolute inset-0 h-full w-full object-cover"
        style={{ display: 'none', willChange: 'transform, opacity' }}
      />

      {/* Double-vision chromatic retinal echo */}
      <canvas
        ref={ghostRedRef}
        className="absolute inset-0 h-full w-full object-cover"
        style={{
          display: 'none',
          mixBlendMode: 'screen',
          willChange: 'transform, opacity',
        }}
      />

      {/* Concussive peripheral glare haze during stun recovery */}
      <div
        ref={haloRef}
        className="absolute inset-0"
        style={{
          display: 'none',
          background:
            'radial-gradient(circle at 50% 50%, rgba(255,252,245,0.06) 28%, rgba(235,244,255,0.52) 76%, rgba(255,255,255,0.88) 100%)',
        }}
      />

      {/* Blinding magnesium whiteout core */}
      <div
        ref={whiteRef}
        className="absolute inset-0"
        style={{
          display: 'none',
          background:
            'radial-gradient(circle at 50% 50%, #ffffff 0%, #fbfdff 58%, #eef4fa 100%)',
        }}
      />
    </div>
  );
}
