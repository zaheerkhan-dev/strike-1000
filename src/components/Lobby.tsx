/**
 * STRIKE 1000 — Production Multi-Screen Game Lobby Shell.
 *
 * Orchestrates 4 focused, zero-duplication screens:
 *   - `PLAY`     : Full-bleed CT key art Home screen + slide-over Match Setup drawer
 *   - `ARMORY`   : Live interactive 3D weapon turntable, 7 PBR skins & attachments
 *   - `OPERATOR` : Live interactive 3D PUBG-style 7-slot modular CT wardrobe
 *   - `SETTINGS` : Dedicated 4-tab modal (Controls+Keybinds, Video, Audio, Mobile)
 *
 * Re-exports `SettingsPanel` so in-match `PauseMenu` keeps working with zero regressions.
 */
import { useEffect, useState } from 'react';
import * as THREE from '../game/three';
import type { MatchSettings } from '../game/types';
import { DEFAULT_CT_LOADOUT } from '../game/renderer/character-catalog';
import { preloadLoadoutAssets } from '../game/renderer/character-assets';
import { hasAuthoredWeapon, loadWeaponViewModel } from '../game/renderer/weapon-models';
import { ArmoryScreen } from './lobby/ArmoryScreen';
import { LobbyTopBar, type LobbyScreenId } from './lobby/LobbyTopBar';
import { MatchSetupDrawer } from './lobby/MatchSetupDrawer';
import { OperatorScreen } from './lobby/OperatorScreen';
import { PlayScreen } from './lobby/PlayScreen';
import { SettingsModal } from './lobby/SettingsModal';

export { SettingsPanel } from './lobby/SettingsControls';

export function Lobby({
  settings,
  onChange,
  onDeploy,
  onCustomizeControls,
  onSelectPreset,
  layoutPreset,
  editingLayout = false,
}: {
  settings: MatchSettings;
  onChange: (s: MatchSettings) => void;
  onDeploy: () => void;
  onCustomizeControls?: () => void;
  onSelectPreset?: (presetId: string) => void;
  layoutPreset?: string;
  editingLayout?: boolean;
}) {
  const [screen, setScreen] = useState<LobbyScreenId>('play');
  const [matchDrawerOpen, setMatchDrawerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Idle background warm-up so Armory, Operator, and Deploy feel instant once opened.
  useEffect(() => {
    let cancelled = false;
    const warm = (): void => {
      if (cancelled) return;
      void preloadLoadoutAssets(DEFAULT_CT_LOADOUT).catch(() => undefined);
      if (hasAuthoredWeapon(settings.startWeapon)) {
        const bounds = new THREE.Box3(
          new THREE.Vector3(-0.08, -0.14, -0.44),
          new THREE.Vector3(0.08, 0.14, 0.44),
        );
        void loadWeaponViewModel(settings.startWeapon, bounds)
          .then((rig) => rig.dispose())
          .catch(() => undefined);
      }
    };
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(warm, { timeout: 1200 });
      return () => {
        cancelled = true;
        w.cancelIdleCallback?.(id);
      };
    }
    const tid = window.setTimeout(warm, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(tid);
    };
    // Run once on initial lobby mount for the current starting weapon.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectScreen = (next: LobbyScreenId): void => {
    setScreen(next);
    setMatchDrawerOpen(false);
    setSettingsOpen(false);
  };

  const toggleSettings = (): void => {
    setMatchDrawerOpen(false);
    setSettingsOpen((o) => !o);
  };

  const stagePaused = settingsOpen || editingLayout;

  return (
    <div
      data-testid="lobby-root"
      className="fixed inset-0 flex flex-col overflow-hidden bg-[#07090d]"
    >
      <LobbyTopBar
        screen={screen}
        onSelectScreen={selectScreen}
        onOpenSettings={toggleSettings}
        settingsOpen={settingsOpen}
      />

      {screen === 'play' && (
        <PlayScreen
          settings={settings}
          onChange={onChange}
          onDeploy={onDeploy}
          onOpenMatchSetup={() => setMatchDrawerOpen(true)}
          onOpenArmory={() => selectScreen('armory')}
        />
      )}

      {screen === 'armory' && (
        <ArmoryScreen settings={settings} onChange={onChange} paused={stagePaused} />
      )}

      {screen === 'operator' && (
        <OperatorScreen settings={settings} onChange={onChange} paused={stagePaused} />
      )}

      {matchDrawerOpen && (
        <MatchSetupDrawer
          settings={settings}
          onChange={onChange}
          onClose={() => setMatchDrawerOpen(false)}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onChange={onChange}
          onClose={() => setSettingsOpen(false)}
          onCustomizeControls={onCustomizeControls}
          onSelectPreset={onSelectPreset}
          layoutPreset={layoutPreset}
          suppressEscape={editingLayout}
        />
      )}
    </div>
  );
}
