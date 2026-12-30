import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GameEngine } from '../game/engine/game-engine';
import { loadEarly } from '../game/engine/early';
import { loadMatch } from '../game/engine/loading';
import { LoadingScreen } from '../components/LoadingScreen';
import { botSettings } from '../game/roster';
import { PHONE_TUNE, TOUCH_FOV, TOUCH_FOV_MAX, TOUCH_FOV_MIN } from '../game/constants';
import { DEFAULT_SETTINGS, type CharacterLoadout, type MatchSettings, type OutfitSlotId } from '../game/types';
import { DEFAULT_CT_LOADOUT, OUTFIT_ITEMS, OUTFIT_SLOTS } from '../game/renderer/character-catalog';
import { Lobby } from '../components/Lobby';
import { Hud } from '../components/Hud';
import { FlashOverlay } from '../components/FlashOverlay';
import { MatchResult } from '../components/MatchResult';
import { PauseMenu } from '../components/PauseMenu';
import { TouchControls } from '../components/TouchControls';
import { TouchLayoutEditor } from '../components/TouchLayoutEditor';
import { isPortrait, isTouchDevice, requestImmersive } from '../game/input/touch-input';
import { gyro } from '../game/input/gyro';
import { askBeforeLeaving, takeKeys } from '../game/input/own-keys';
import {
  LAYOUT_KEY,
  PRESETS,
  loadLayout,
  saveLayout as persistLayout,
  type TouchLayout,
} from '../game/input/touch-layout';
import { Crosshair, RotateCw } from 'lucide-react';
import { forgetTrouble, matchSettled, noteCrash } from '../game/engine/device';

const STORAGE_KEY = 'strike1000.settings.v1';
const GRAPHICS: MatchSettings['graphics'][] = ['turbo', 'balanced', 'high', 'ultra'];

function mobileDefaults(force = false): MatchSettings {
  if (!force && !isTouchDevice()) return DEFAULT_SETTINGS;
  return {
    ...DEFAULT_SETTINGS,
    touchControls: true,
    graphics: 'turbo',
    ...botSettings({ botCount: 5 }),
    sensitivity: 2.6,
    /* Thumb aiming is far less precise than a mouse — a little cone snap and a
       floating stick are what make this playable out of the box. */
    stickMode: 'floating',
    aimAssist: 'medium',
    touchSens: 3,
    touchAccel: 0.6,
    touchFov: TOUCH_FOV,
    difficulty: 'low',
    phoneTune: PHONE_TUNE,
  };
}

function sanitizeLoadout(raw: Partial<CharacterLoadout> | undefined): CharacterLoadout {
  const slots: Partial<Record<OutfitSlotId, string | null>> = {};
  for (const slot of OUTFIT_SLOTS) {
    const val = raw?.slots ? raw.slots[slot] : undefined;
    if (val === null) {
      slots[slot] = null;
    } else if (typeof val === 'string' && OUTFIT_ITEMS[val]?.slot === slot) {
      slots[slot] = val;
    } else {
      slots[slot] = DEFAULT_CT_LOADOUT.slots[slot] ?? null;
    }
  }
  const subToggles: Partial<Record<string, boolean>> = {
    ...(DEFAULT_SETTINGS.playerLoadout.subToggles ?? {}),
  };
  if (raw?.subToggles) {
    for (const [k, v] of Object.entries(raw.subToggles)) {
      if (typeof v === 'boolean') subToggles[k] = v;
    }
  }
  return { baseId: 'operator_v9', slots, subToggles };
}

function sanitizeSettings(s: MatchSettings): MatchSettings {
  const map = s.map === 'long-second' ? s.map : 'vault';
  const silly = map === 'long-second' && (s.nuclearEvent !== false || s.silly === 'stopwatch') && ['stopwatch', 'moon', 'broken', 'bomb-first'].includes(s.silly) ? s.silly : 'off';
  let mode = s.mode === 'ELIMINATION' || s.mode === 'FFA' || s.mode === 'TDM' ? s.mode : 'TDM';
  // A silly mode is one long fight, never rounds.
  if (silly !== 'off' && mode === 'ELIMINATION') mode = 'TDM';
  const scoreLimit = Math.max(5, Math.min(100, Math.round(Number(s.scoreLimit) || DEFAULT_SETTINGS.scoreLimit)));
  const roundLimit = Math.max(3, Math.min(30, Math.round(Number(s.roundLimit) || DEFAULT_SETTINGS.roundLimit)));
  const baseFov = Math.max(75, Math.min(105, Math.round(Number(s.baseFov) || DEFAULT_SETTINGS.baseFov)));
  const graphics = GRAPHICS.includes(s.graphics) ? s.graphics : DEFAULT_SETTINGS.graphics;
  const sw = Number(s.startWeapon);
  const startWeapon = sw === 1 || sw === 2 || sw === 3 || sw === 4 || sw === 5 || sw === 6 ? sw : DEFAULT_SETTINGS.startWeapon;
  return {
    ...s,
    map,
    silly,
    graphics,
    nuclearEvent: s.nuclearEvent !== false,
    timeMachine: s.timeMachine !== false,
    night: map === 'long-second' && s.night === true,
    mode,
    scoreLimit,
    roundLimit,
    baseFov,
    touchFov: Math.max(TOUCH_FOV_MIN, Math.min(TOUCH_FOV_MAX, Math.round(Number(s.touchFov) || TOUCH_FOV))),
    startWeapon,
    music: Number.isFinite(Number(s.music)) ? Math.max(0, Math.min(1, Number(s.music))) : DEFAULT_SETTINGS.music,
    dynamicRes: true,
    fireDragAim: true,
    sprintAid: false,
    playerLoadout: sanitizeLoadout(s.playerLoadout),
  };
}

function loadSettings(): MatchSettings {
  // `?touch=1` has to behave exactly like a real handset, mobile defaults included.
  const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const base = { ...mobileDefaults(readTouchOverride() === true), reducedFx: calm };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<MatchSettings>;
    // Merge & clamp so stale/edited localStorage schemas always stay valid.
    const merged = { ...base, ...parsed, ...botSettings(parsed, base.botCount) };
    // Phone settings saved before the view and the aiming were redone: keep their match, take the new feel.
    if (base.touchControls && (parsed.phoneTune ?? 0) < PHONE_TUNE) {
      const { aimAssist, touchSens, touchAccel, touchFov, phoneTune, stickMode } = base;
      Object.assign(merged, { aimAssist, touchSens, touchAccel, touchFov, phoneTune, stickMode });
    }
    return sanitizeSettings(merged);
  } catch {
    return base;
  }
}

/**
 * `?touch=1` / `?touch=0` forces the control scheme. Detection misses some
 * convertible laptops and locked-down browsers, so this is the escape hatch.
 */
function readTouchOverride(): boolean | null {
  /* `?reset=1` wipes the saved layout and settings — the only recovery path for
     a layout dragged into an unusable state, or one from an older schema. */
  try {
    if (new URLSearchParams(window.location.search).get('reset') === '1') {
      localStorage.removeItem(LAYOUT_KEY);
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    /* storage may be unavailable */
  }
  try {
    const p = new URLSearchParams(window.location.search).get('touch');
    if (p === '1' || p === 'on') return true;
    if (p === '0' || p === 'off') return false;
  } catch {
    /* no location access */
  }
  return null;
}

/** `?gyro=sim` drives the sensor path with synthetic rotation for testing. */
function readGyroSim(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('gyro') === 'sim';
  } catch {
    return false;
  }
}

export default function Home() {
  const [phase, setPhase] = useState<'lobby' | 'match'>('lobby');
  const [settings, setSettings] = useState<MatchSettings>(loadSettings);
  const [layout, setLayout] = useState<TouchLayout>(loadLayout);
  const [editing, setEditing] = useState(false);
  const [touchOverride] = useState(readTouchOverride);
  /** How often this match had to start over, lighter each time. */
  const [again, setAgain] = useState(0);

  const changeSettings = useCallback((next: MatchSettings): void => {
    setSettings((was) => {
      if (was.graphics !== next.graphics) forgetTrouble();
      return next;
    });
  }, []);

  const touch = touchOverride ?? settings.touchControls;
  const effective = useMemo(
    () => (touch === settings.touchControls ? settings : { ...settings, touchControls: touch }),
    [settings, touch],
  );

  useEffect(() => {
    // A forced scheme is a session-only view — never persist it over the user's choice.
    if (touchOverride !== null) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      /* storage may be unavailable */
    }
  }, [settings, touchOverride]);

  // Download while they are still choosing, so that pressing play is quick.
  const { map, graphics, botCount, allyBots, enemyBots, mode } = settings;
  useEffect(() => {
    if (phase !== 'lobby') return undefined;
    return loadEarly({ ...DEFAULT_SETTINGS, map, graphics, botCount, allyBots, enemyBots, mode });
  }, [phase, map, graphics, botCount, allyBots, enemyBots, mode]);

  const saveLayoutAndClose = (next: TouchLayout): void => {
    setLayout(persistLayout(next));
    setEditing(false);
  };

  const selectPreset = (presetId: string): void => {
    const entry = PRESETS[presetId];
    if (!entry) return;
    setLayout(persistLayout(entry.build()));
  };

  const openEditor = (): void => setEditing(true);

  if (phase === 'lobby') {
    return (
      <>
        <Lobby
          settings={effective}
          onChange={changeSettings}
          onDeploy={() => {
            setAgain(0);
            setPhase('match');
          }}
          onCustomizeControls={openEditor}
          onSelectPreset={selectPreset}
          layoutPreset={layout.preset}
          editingLayout={editing}
        />
        {editing && (
          <TouchLayoutEditor
            initial={layout}
            onSave={saveLayoutAndClose}
            onCancel={() => setEditing(false)}
          />
        )}
      </>
    );
  }

  return (
    <GameScreen
      key={again}
      again={again}
      onAgain={() => setAgain((n) => n + 1)}
      settings={effective}
      layout={layout}
      editing={editing}
      onOpenEditor={openEditor}
      onCloseEditor={() => setEditing(false)}
      onSaveLayout={saveLayoutAndClose}
      onSelectPreset={selectPreset}
      onSettingsChange={changeSettings}
      onQuit={() => setPhase('lobby')}
    />
  );
}

function GameScreen({
  again,
  onAgain,
  settings,
  layout,
  editing,
  onOpenEditor,
  onCloseEditor,
  onSaveLayout,
  onSelectPreset,
  onSettingsChange,
  onQuit,
}: {
  again: number;
  /** Throw this match away and start it over. */
  onAgain: () => void;
  settings: MatchSettings;
  layout: TouchLayout;
  editing: boolean;
  onOpenEditor: () => void;
  onCloseEditor: () => void;
  onSaveLayout: (l: TouchLayout) => void;
  onSelectPreset: (presetId: string) => void;
  onSettingsChange: (s: MatchSettings) => void;
  onQuit: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const lastAppliedRef = useRef<MatchSettings | null>(null);
  const gatePausedRef = useRef(false);
  const [engine, setEngine] = useState<GameEngine | null>(null);
  /** How far the match has loaded; null once it is ready to play. */
  const [loading, setLoading] = useState<{ share: number; what: string } | null>({ share: 0, what: '' });
  const [paused, setPaused] = useState(false);
  const [engaged, setEngaged] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  /** The closing shot is playing, before the result screen. */
  const [finale, setFinale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [portrait, setPortrait] = useState(() => isPortrait());
  const [portraitDismissed, setPortraitDismissed] = useState(false);
  const [look, setLook] = useState({ yaw: 0, pitch: 0 });
  const gyroSim = useMemo(readGyroSim, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let eng: GameEngine | null = null;
    let left = false;
    loadMatch(
      {
        canvas,
        settings: settingsRef.current,
        onPause: () => setPaused(true),
        onMatchOver: (winner) => setResult(winner),
        onFinale: () => setFinale(true),
        // Start over by itself, lighter. If that does not help either, say so rather than stand still.
        onTrouble: (why) => {
          if (left) return;
          if (again < 2) onAgain();
          else setError(why);
        },
      },
      (share, what) => {
        if (!left) setLoading({ share, what });
      },
      () => left,
      (built) => {
        eng = built;
        lastAppliedRef.current = settingsRef.current;
      },
    )
      .then((ready) => {
        if (left || !ready) return;
        engineRef.current = ready;
        setEngine(ready);
        // Anything changed in the settings while it loaded.
        if (lastAppliedRef.current !== settingsRef.current) {
          lastAppliedRef.current = settingsRef.current;
          ready.applySettings(settingsRef.current);
        }
        ready.start();
        setLoading(null);
      })
      .catch((err: unknown) => {
        if (left) return;
        console.error('[loading]', err);
        noteCrash();
        if (again < 1) {
          onAgain();
          return;
        }
        setLoading(null);
        setError(err instanceof Error ? err.message : 'The match could not start');
      });
    return () => {
      left = true;
      // Leaving while it loads is no crash.
      matchSettled();
      try {
        eng?.dispose();
      } catch (err) {
        console.warn('[dispose]', err);
      }
      engineRef.current = null;
      setEngine(null);
    };
  }, []);

  useEffect(() => {
    if (!engineRef.current || lastAppliedRef.current === settings) return;
    lastAppliedRef.current = settings;
    engineRef.current.applySettings(settings);
  }, [settings]);

  useEffect(() => {
    engineRef.current?.setTouchMode(settings.touchControls);
  }, [settings.touchControls]);

  /* ------------------------------------------------------------- gyro */
  useEffect(() => {
    gyro.setConfig({
      // `?gyro=sim` implies gyro-on so the synthetic path needs no setup.
      mode: gyroSim ? 'always' : settings.gyro,
      sens: settings.gyroSens,
      scopeSens: settings.gyroSensScope,
      smooth: settings.gyroSmooth,
    });
  }, [settings.gyro, settings.gyroSens, settings.gyroSensScope, settings.gyroSmooth, gyroSim]);

  useEffect(() => {
    if (!engine) return;
    gyro.scopedFn = () => engine.isScopedNow();
    gyro.pausedFn = () => engine.isPaused();
    gyro.attach((yaw, pitch) => engine.addGyroLook(yaw, pitch));
    return () => {
      gyro.scopedFn = null;
      gyro.pausedFn = null;
      gyro.detach();
    };
  }, [engine]);

  useEffect(() => {
    if (gyroSim && engaged && !paused) gyro.startSim();
    else gyro.stopSim();
    return () => gyro.stopSim();
  }, [gyroSim, engaged, paused]);

  useEffect(() => {
    if (!gyroSim || !engine) return;
    const id = window.setInterval(() => setLook(engine.getLookAngles()), 200);
    return () => window.clearInterval(id);
  }, [gyroSim, engine]);

  useEffect(() => {
    const update = (): void => setPortrait(isPortrait());
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  const ownKeys = (): void => {
    if (!settings.touchControls && (settings.fullScreen ?? true)) takeKeys();
  };

  const engage = (): void => {
    const eng = engineRef.current;
    if (!eng) return;
    // iOS gates the sensor behind a gesture-scoped prompt — this must be the
    // first thing that happens, before any await or state update.
    if (settings.gyro !== 'off') void gyro.requestPermission();
    if (settings.touchControls && rootRef.current) requestImmersive(rootRef.current);
    eng.resume();
    ownKeys();
    setEngaged(true);
    setPaused(false);
  };

  const playing = engaged && !paused && !result && !settings.touchControls;
  useEffect(() => (playing ? askBeforeLeaving() : undefined), [playing]);

  const resume = (): void => {
    const eng = engineRef.current;
    if (!eng) return;
    gyro.recenter();
    eng.resume();
    ownKeys();
    setPaused(false);
  };

  const restart = (): void => {
    const eng = engineRef.current;
    if (!eng) return;
    gyro.recenter();
    eng.restart();
    ownKeys();
    setResult(null);
    setFinale(false);
    setPaused(false);
    setEngaged(true);
  };

  const openEditor = (): void => {
    engineRef.current?.pause();
    setPaused(true);
    onOpenEditor();
  };

  const touch = settings.touchControls;
  const showGate = touch && portrait && !portraitDismissed && !result && engaged && !paused && !editing;

  // Pause simulation while the portrait-rotate gate covers the viewport, and resume cleanly when cleared.
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    if (showGate && !eng.isPaused()) {
      gatePausedRef.current = true;
      eng.pause();
    } else if (!showGate && gatePausedRef.current) {
      gatePausedRef.current = false;
      if (engaged && !paused && !result && !editing) {
        eng.resume();
      }
    }
  }, [showGate, engaged, paused, result, editing]);

  // Allow Esc on the pre-deploy Engage overlay to return straight to Lobby.
  useEffect(() => {
    if (engaged || result || error) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onQuit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [engaged, result, error, onQuit]);

  return (
    <div
      ref={rootRef}
      data-testid="game-root"
      className="fixed inset-0 overflow-hidden bg-black"
      style={{ touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none' }}
    >
      <canvas ref={canvasRef} data-testid="game-canvas" className="absolute inset-0 block h-full w-full" />

      {engine && !result && <FlashOverlay engine={engine} />}

      {/* The result screen carries its own scoreboard, so the live HUD would
          only add clutter behind it. */}
      {engine && !result && <Hud engine={engine} compact={touch} />}

      {engine && touch && engaged && !paused && !result && !finale && (
        <TouchControls
          engine={engine}
          onPause={() => engine.pause()}
          layout={layout}
          settings={settings}
        />
      )}

      {gyroSim && engaged && (
        <div
          data-testid="gyro-debug"
          className="pointer-events-none absolute left-1/2 top-1 z-30 -translate-x-1/2 border border-[var(--orunk-border-strong)] bg-[rgba(6,8,12,0.82)] px-2 py-0.5"
        >
          <span className="hud-caption text-[8px]">
            GYRO SIM · yaw {look.yaw.toFixed(3)} · pitch {look.pitch.toFixed(3)} ·{' '}
            {gyro.getSamples()} ev
          </span>
        </div>
      )}

      {error && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-[rgba(6,8,12,0.92)] backdrop-blur-md">
          <div className="panel max-w-md p-6 text-center">
            <div className="hud-caption text-[#ff6b4a]">THE MATCH STOPPED</div>
            <p className="mt-2 text-[12px] leading-relaxed text-[var(--orunk-muted)]">
              {error}. Close other tabs and apps, then try again. If it still will not start, update
              your browser: the game needs WebGL 2.
            </p>
            <button type="button" onClick={onAgain} className="tactical-btn mt-4 w-full py-2 text-[12px]">
              TRY AGAIN
            </button>
            <button type="button" onClick={onQuit} className="tactical-btn mt-2 w-full py-2 text-[12px]">
              BACK TO LOBBY
            </button>
          </div>
        </div>
      )}

      {loading && !error && <LoadingScreen map={settings.map} share={loading.share} what={loading.what} touch={touch} onQuit={onQuit} />}

      {/* initial capture prompt */}
      {!error && !loading && !engaged && !result && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[rgba(6,8,12,0.82)] px-4 backdrop-blur-md">
          <button
            type="button"
            onClick={engage}
            data-testid="engage"
            className="panel group flex flex-col items-center gap-3 border-[rgba(245,166,35,0.32)] px-10 py-8 transition-all hover:scale-[1.02] hover:border-[var(--orunk-accent)]"
          >
            <Crosshair
              size={34}
              className="text-[var(--orunk-accent)] transition-transform group-hover:scale-110"
            />
            <span className="font-heading text-center text-xl font-bold tracking-[0.22em] text-[#f8fafc] sm:text-2xl">
              {touch ? 'TAP TO DEPLOY' : 'CLICK TO ENGAGE'}
            </span>
            <span className="hud-caption text-center">
              {touch
                ? 'LEFT THUMB MOVES · RIGHT THUMB AIMS'
                : 'WASD · MOUSE AIM · CTRL/C CROUCH · SHIFT WALK · LMB FIRE · RMB ADS'}
            </span>
          </button>
          <button
            type="button"
            onClick={onQuit}
            className="tactical-btn px-4 py-1.5 text-[11px] text-[var(--orunk-muted)] hover:text-white"
          >
            BACK TO LOBBY (ESC)
          </button>
        </div>
      )}

      {/* pause */}
      {paused && !result && engaged && !editing && (
        <PauseMenu
          settings={settings}
          onChange={onSettingsChange}
          onResume={resume}
          onRestart={restart}
          onQuit={onQuit}
          onCustomizeControls={openEditor}
          onSelectPreset={onSelectPreset}
          layoutPreset={layout.preset}
        />
      )}

      {/* layout editor — engine stays paused underneath */}
      {editing && (
        <TouchLayoutEditor
          initial={layout}
          onSave={onSaveLayout}
          onCancel={onCloseEditor}
        />
      )}

      {/* match result — the engine pauses itself on `endMatch()`, so the board
          is final the moment this mounts */}
      {result && engine && (
        <MatchResult
          engine={engine}
          winner={result}
          settings={settings}
          compact={touch}
          onRematch={restart}
          onQuit={onQuit}
        />
      )}

      {/* portrait gate — only once the match is live, so it can never eat the
          deploy tap. `PLAY ANYWAY` and `EXIT` both stay reachable. */}
      {showGate && (
        <div className="absolute inset-0 z-[60] flex flex-col items-center justify-center gap-4 bg-[rgba(6,8,12,0.94)] px-6 text-center backdrop-blur-md">
          <RotateCw size={40} className="torch-glow text-[var(--orunk-accent)]" />
          <div className="font-heading text-2xl font-bold tracking-[0.18em] text-[#f8fafc]">
            ROTATE TO LANDSCAPE
          </div>
          <p className="max-w-xs text-[12px] leading-relaxed text-[var(--orunk-muted)]">
            This is a wide-format arena — the thumb controls need the horizontal room to
            stay out of your sightline.
          </p>
          <div className="mt-1 flex gap-2">
            <button
              type="button"
              data-testid="portrait-dismiss"
              onClick={() => setPortraitDismissed(true)}
              className="tactical-btn px-5 py-2 text-[11px]"
            >
              PLAY ANYWAY
            </button>
            <button type="button" onClick={onQuit} className="tactical-btn px-5 py-2 text-[11px] text-[#e8a08f]">
              EXIT MATCH
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
