/** Small always-on overlays: dwell cursor, big value readout, banners, toasts. */
import { useEffect } from 'react';
import { store, useStore } from '../store';
import { fmtDb } from './controls';
import { eqToDb, mapFilterKnob, tempoToRate } from '../../audio/mapping';

export function DwellCursor() {
  const c = useStore((s) => s.gesture.cursor);
  const frozen = useStore((s) => s.gesture.frozen);
  if (!c.visible || frozen) return null;
  const r = 22;
  const circ = 2 * Math.PI * r;
  return (
    <div
      className="dwell"
      style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%` }}
      aria-hidden="true"
    >
      <svg width="60" height="60" viewBox="0 0 60 60">
        <circle cx="30" cy="30" r={r} className="dwell-track" />
        <circle
          cx="30"
          cy="30"
          r={r}
          className="dwell-ring"
          strokeDasharray={circ}
          strokeDashoffset={circ * (1 - c.progress)}
        />
        <circle cx="30" cy="30" r="5" className="dwell-dot" />
      </svg>
    </div>
  );
}

const NAMES: Record<string, string> = {
  volume: 'Volume',
  filter: 'Filter',
  eqLow: 'Low EQ',
  eqMid: 'Mid EQ',
  eqHigh: 'High EQ',
  killLow: 'Low kill',
  killMid: 'Mid kill',
  killHigh: 'High kill',
  echo: 'Echo',
  reverb: 'Reverb',
  tempo: 'Tempo',
  crossfader: 'Crossfader',
};

function valueText(control: string, v: number): string {
  switch (control) {
    case 'filter': {
      const m = mapFilterKnob(v);
      if (m.bypass) return 'OFF';
      return `${m.type === 'lowpass' ? 'LP' : 'HP'} ${m.frequency >= 1000 ? `${(m.frequency / 1000).toFixed(1)} kHz` : `${Math.round(m.frequency)} Hz`}`;
    }
    case 'eqLow':
    case 'eqMid':
    case 'eqHigh':
      return fmtDb(eqToDb(v, false));
    case 'killLow':
    case 'killMid':
    case 'killHigh':
      return v >= 0.5 ? 'KILLED' : 'FULL';
    case 'tempo':
      return `${((tempoToRate(v) - 1) * 100).toFixed(1)}%`;
    case 'crossfader':
      return v < 0.02
        ? 'A'
        : v > 0.98
          ? 'B'
          : `A ${Math.round((1 - v) * 100)} · B ${Math.round(v * 100)}`;
    default:
      return `${Math.round(v * 100)}%`;
  }
}

/** Shows the gesture-driven control and its value in large type while it changes. */
export function BigValue() {
  const a = useStore((s) => s.gesture.active);
  const decks = useStore((s) => s.decks);
  const xf = useStore((s) => s.crossfader);
  if (!a) return null;
  let v = a.value;
  if (v === null) {
    if (a.control === 'crossfader') v = xf;
    else if (a.deck && a.control in decks[a.deck].params)
      v = decks[a.deck].params[a.control as keyof (typeof decks)['A']['params']];
  }
  const name = NAMES[a.control] ?? a.control;
  return (
    <div className="bigvalue" role="status" aria-live="polite">
      <div className="bigvalue-label">
        {a.deck && a.control !== 'crossfader' ? `Deck ${a.deck} · ` : ''}
        {name}
      </div>
      {v !== null && v !== undefined && NAMES[a.control] && (
        <div className="bigvalue-value">{valueText(a.control, v)}</div>
      )}
    </div>
  );
}

export function Banner() {
  const banner = useStore((s) => s.banner);
  if (!banner) return null;
  return (
    <div className="banner" role="alert">
      <span>{banner}</span>
      <button type="button" className="btn btn-small" onClick={() => store.set({ banner: null })}>
        OK
      </button>
    </div>
  );
}

export function Toast() {
  const toast = useStore((s) => s.toast);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => store.set({ toast: null }), 4000);
    return () => clearTimeout(t);
  }, [toast]);
  if (!toast) return null;
  return (
    <div className="toast" role="status">
      {toast}
    </div>
  );
}

export function FreezeOverlay() {
  const frozen = useStore((s) => s.gesture.frozen);
  const palm = useStore((s) => s.gesture.palmProgress);
  return (
    <>
      {frozen && (
        <div className="freeze-badge" role="status">
          🔒 Gestures frozen. Show an open palm for 1 s (or press Shift+F) to unlock.
        </div>
      )}
      {palm > 0 && palm < 1 && (
        <div className="palm-progress" aria-hidden="true">
          <div style={{ width: `${palm * 100}%` }} />
          <span>{frozen ? 'Unfreezing…' : 'Freezing…'}</span>
        </div>
      )}
    </>
  );
}
