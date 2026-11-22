import { useEffect, useMemo, useState } from 'react';
import { controller } from '../controller';
import { gestures } from '../gestures';
import { store, useStore } from '../store';
import { Meter, fmtTime } from './controls';

const fmtSize = (b: number) =>
  b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`;

export function TopBar() {
  const g = useStore((s) => s.gesture);
  const rec = useStore((s) => s.recording);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (rec.state !== 'recording') return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [rec.state]);
  const readMaster = useMemo(
    () => () => (controller.audio.recording ? controller.audio.masterLevels().peak : 0),
    [],
  );
  const camOn = g.status === 'running' || g.status === 'starting';
  return (
    <header className="topbar">
      <div className="brand">
        <span className="logo" aria-hidden="true" />
        AirDeck
      </div>
      <div className="topbar-group">
        <button
          type="button"
          className={`btn ${camOn ? 'is-on' : ''}`}
          onClick={() => gestures.toggle()}
          aria-pressed={camOn}
        >
          {g.status === 'starting'
            ? '⏳ Starting camera…'
            : camOn
              ? '📷 Camera on'
              : '📷 Enable camera'}
        </button>
        {camOn && (
          <button
            type="button"
            className={`btn ${g.frozen ? 'is-warn' : ''}`}
            onClick={() => gestures.setFrozen(!g.frozen)}
            aria-pressed={g.frozen}
          >
            {g.frozen ? '🔒 Gestures frozen' : '🔓 Freeze gestures'}
          </button>
        )}
      </div>
      <div className="topbar-group rec">
        {rec.state === 'idle' && (
          <button
            type="button"
            className="btn"
            onClick={() => store.set({ overlay: 'recordNotice' })}
          >
            ● Record mix
          </button>
        )}
        {rec.state === 'recording' && (
          <>
            <span className="rec-dot" aria-hidden="true" />
            <span className="big-num" aria-label="Elapsed recording time">
              {fmtTime((now - rec.startedAt) / 1000)}
            </span>
            <div className="rec-meter">
              <Meter read={readMaster} vertical={false} label="Recording level" />
            </div>
            <span className="muted">{fmtSize(rec.sizeBytes)}</span>
            {rec.waitingTabs.length > 0 && (
              <span
                className="warn"
                title="Switch to each listed tab and click the AirDeck toolbar button to add it to the recording"
              >
                {rec.waitingTabs.length} deck(s) waiting: click the AirDeck toolbar button on each
                deck tab
              </span>
            )}
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => void controller.stopRecording()}
            >
              ■ Stop
            </button>
          </>
        )}
        {rec.state === 'done' && rec.url && (
          <SaveRecording
            url={rec.url}
            filename={rec.filename ?? 'airdeck-mix.webm'}
            size={rec.sizeBytes}
          />
        )}
      </div>
      <div className="topbar-group">
        <button
          type="button"
          className="btn"
          onClick={() => store.set({ overlay: 'help' })}
          aria-label="Keyboard shortcuts and gestures"
        >
          ?
        </button>
        <button type="button" className="btn" onClick={() => store.set({ overlay: 'settings' })}>
          ⚙ Settings
        </button>
      </div>
    </header>
  );
}

function SaveRecording({ url, filename, size }: { url: string; filename: string; size: number }) {
  const [fallback, setFallback] = useState(false);
  return (
    <>
      <span className="muted">Mix ready ({fmtSize(size)})</span>
      <button
        type="button"
        className="btn btn-primary"
        onClick={() =>
          void controller.saveRecording().then((how) => {
            if (how === 'link') setFallback(true);
          })
        }
      >
        Save .webm
      </button>
      {fallback && (
        <a className="btn" href={url} download={filename}>
          Download link
        </a>
      )}
      <audio src={url} controls className="rec-audio" aria-label="Recorded mix preview" />
      <button type="button" className="link-btn" onClick={() => controller.discardRecording()}>
        Discard
      </button>
    </>
  );
}
