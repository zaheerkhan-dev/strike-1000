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
import { useState } from 'react';
import type { MatchSettings } from '../game/types';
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
}: {
  settings: MatchSettings;
  onChange: (s: MatchSettings) => void;
  onDeploy: () => void;
  onCustomizeControls?: () => void;
  onSelectPreset?: (presetId: string) => void;
  layoutPreset?: string;
}) {
  const [screen, setScreen] = useState<LobbyScreenId>('play');
  const [matchDrawerOpen, setMatchDrawerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const selectScreen = (next: LobbyScreenId): void => {
    setScreen(next);
    setMatchDrawerOpen(false);
    setSettingsOpen(false);
  };

  return (
    <div
      data-testid="lobby-root"
      className="fixed inset-0 flex flex-col overflow-hidden bg-[#07090d]"
    >
      <LobbyTopBar
        screen={screen}
        onSelectScreen={selectScreen}
        onOpenSettings={() => setSettingsOpen((o) => !o)}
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

      {screen === 'armory' && <ArmoryScreen settings={settings} onChange={onChange} />}

      {screen === 'operator' && <OperatorScreen />}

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
        />
      )}
    </div>
  );
}
