/** Hidden debug panel (Ctrl+Shift+D): what to copy into a bug report. */
import { useEffect, useState } from 'react';
import { controller } from '../controller';
import { gestures } from '../gestures';
import { store, useStore } from '../store';
import { DECK_IDS } from '../../shared/protocol';

export function DebugPanel() {
  const s = useStore((x) => x);
  const [, force] = useState(0);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 250);
    return () => clearInterval(t);
  }, []);
  const eng = gestures.engine.debug();
  const cam = gestures.camera.stats;
  const n = (v: number | null | undefined, d = 3) =>
    v === null || v === undefined ? '—' : v.toFixed(d);
  return (
    <div className="debug" role="region" aria-label="Debug panel">
      <div className="debug-head">
        <strong>AirDeck debug</strong>
        <button
          type="button"
          className="btn btn-small"
          onClick={() =>
            void navigator.clipboard.writeText(controller.debugReport()).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
          }
        >
          {copied ? 'Copied ✓' : 'Copy report'}
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Close debug panel"
          onClick={() => store.set({ debugOpen: false })}
        >
          ✕
        </button>
      </div>
      <table>
        <thead>
          <tr>
            <th>deck</th>
            <th>tab</th>
            <th>link</th>
            <th>mode</th>
            <th>ctx</th>
            <th>rms</th>
            <th>peak</th>
            <th>rtt ms</th>
            <th>bpm</th>
            <th>conf</th>
            <th>ad</th>
            <th>silent</th>
          </tr>
        </thead>
        <tbody>
          {DECK_IDS.map((d) => {
            const x = s.decks[d];
            const capt = x.captureActive;
            return (
              <tr key={d}>
                <td>{d}</td>
                <td>{x.tabId ?? '—'}</td>
                <td>{x.connected ? 'ok' : x.tabId ? 'down' : ''}</td>
                <td>{x.mode}</td>
                <td>{capt ? 'mixer' : (x.state?.contextState ?? '—')}</td>
                <td>{n(capt ? x.mixerRms : x.state?.rms)}</td>
                <td>{n(capt ? x.mixerPeak : x.state?.peak)}</td>
                <td>{n(x.rttMs, 1)}</td>
                <td>{n(controller.bpmOf(d), 1)}</td>
                <td>{n(capt ? x.mixerBpmConfidence : x.state?.bpmConfidence, 2)}</td>
                <td>{x.state?.isAd ? 'AD' : ''}</td>
                <td>{x.state?.audioSilent ? 'YES' : ''}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="debug-grid">
        <div>
          <h4>Worker</h4>
          <div>
            status: {s.gesture.status}
            {s.gesture.error ? ` (${s.gesture.error})` : ''}
          </div>
          <div>
            delegate: {cam.delegate ?? '—'} · fps: {cam.fps} · infer: {n(cam.inferMs, 1)} ms
          </div>
          <div>{cam.delegateNote || 'benchmark: pending'}</div>
          <div>
            frames sent: {cam.framesSent} · skipped (busy): {cam.framesSkipped}
          </div>
          <div>brightness: {n(cam.brightness, 0)}</div>
          <div>
            main-thread long tasks (&gt;50 ms): {s.longTasks.count} · max {n(s.longTasks.maxMs, 0)}{' '}
            ms
          </div>
        </div>
        <div>
          <h4>Gesture engine</h4>
          <div>
            frozen: {String(eng.frozen)} · paused: {String(eng.paused)} · crossfader:{' '}
            {String(eng.crossfader)}
          </div>
          {(['left', 'right'] as const).map((side) => {
            const h = eng[side];
            return (
              <div key={side}>
                {side}: {h.present ? 'seen' : 'lost'} · pose {h.pose} · pinch {n(h.pinchDist, 2)} ·
                roll {n(h.rollDeg, 0)}° · {h.mode} · ({n(h.x, 2)}, {n(h.y, 2)})
              </div>
            );
          })}
          <div>
            active:{' '}
            {s.gesture.active
              ? `${s.gesture.active.deck ?? ''} ${s.gesture.active.control} ${n(s.gesture.active.value, 2)}`
              : '—'}
          </div>
          <div>
            handedness swap: {String(s.settings.handednessSwap)} · calibrated:{' '}
            {String(!!s.settings.calibration)}
          </div>
        </div>
      </div>
      <h4>Log</h4>
      <pre className="debug-log">{s.logs.slice(-40).join('\n')}</pre>
    </div>
  );
}
