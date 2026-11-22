import { useStore } from './store';
import { DECK_IDS } from '../shared/protocol';
import { TopBar } from './components/TopBar';
import { TrackList } from './components/TrackList';
import { DeckPanel } from './components/DeckPanel';
import { Crossfader } from './components/Crossfader';
import { CameraPanel, GhostHands } from './components/CameraPanel';
import { Banner, BigValue, DwellCursor, FreezeOverlay, Toast } from './components/Overlays';
import { HelpOverlay } from './components/HelpOverlay';
import { SettingsModal } from './components/SettingsModal';
import { Onboarding } from './components/Onboarding';
import { Calibration } from './components/Calibration';
import { RecordNotice } from './components/RecordNotice';
import { DebugPanel } from './components/DebugPanel';

export function App() {
  const deckCount = useStore((s) => s.settings.deckCount);
  const overlay = useStore((s) => s.overlay);
  const debugOpen = useStore((s) => s.debugOpen);
  const ready = useStore((s) => s.ready);
  return (
    <div className="app">
      <TopBar />
      <Banner />
      <main className="main">
        <TrackList />
        <div className="center">
          <div className={`decks decks-${deckCount}`}>
            {DECK_IDS.slice(0, deckCount).map((d) => (
              <DeckPanel key={d} id={d} />
            ))}
          </div>
          <Crossfader />
        </div>
      </main>
      {!ready && <div className="loading">Connecting to AirDeck…</div>}
      <CameraPanel />
      <GhostHands />
      <BigValue />
      <FreezeOverlay />
      <DwellCursor />
      <Toast />
      {overlay === 'help' && <HelpOverlay />}
      {overlay === 'settings' && <SettingsModal />}
      {overlay === 'onboarding' && <Onboarding />}
      {overlay === 'calibration' && <Calibration />}
      {overlay === 'recordNotice' && <RecordNotice />}
      {debugOpen && <DebugPanel />}
    </div>
  );
}
