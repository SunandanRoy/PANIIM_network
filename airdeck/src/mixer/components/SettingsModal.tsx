import { useEffect, useState } from 'react';
import { controller } from '../controller';
import { store, useStore } from '../store';
import { Modal } from './Modal';
import {
  CONFIG_META,
  DEFAULT_CONFIG,
  DEFAULT_GESTURE_ENABLED,
  DEFAULT_GESTURE_MAP,
  GESTURE_IDS,
  GESTURE_INFO,
  mergeConfig,
  targetsFor,
  type GestureConfig,
} from '../../gesture/config';
import { DECK_IDS, type DeckId } from '../../shared/protocol';
import {
  applyPreset,
  deletePreset,
  loadPresets,
  savePreset,
  type Preset,
  type Settings,
} from '../../shared/storage';

type Tab = 'gestures' | 'thresholds' | 'decks' | 'presets';

const TARGET_LABEL: Record<string, string> = {
  volume: 'Deck volume',
  filter: 'Filter knob',
  eqLow: 'Low EQ',
  eqMid: 'Mid EQ',
  eqHigh: 'High EQ',
  echo: 'Echo',
  reverb: 'Reverb',
  tempo: 'Tempo',
  crossfader: 'Crossfader',
  playPause: 'Play / pause',
  cue1: 'Hot cue 1',
  cue2: 'Hot cue 2',
  cue3: 'Hot cue 3',
  cue4: 'Hot cue 4',
  tapTempo: 'Tap tempo',
  toggleKeyLock: 'Key lock toggle',
  killLow: 'Low kill',
  killMid: 'Mid kill',
  killHigh: 'High kill',
  tempoNudge: 'Tempo nudge',
  cueNextPrev: 'Next / previous cue',
  default: 'Default behaviour',
  none: 'Nothing',
};

export function SettingsModal() {
  const s = useStore((x) => x.settings);
  const [tab, setTab] = useState<Tab>('gestures');
  const update = (fn: (s: Settings) => Settings) => void controller.updateSettings(fn);
  return (
    <Modal title="Settings" onClose={() => store.set({ overlay: 'none' })} wide>
      <div className="tabs" role="tablist">
        {(['gestures', 'thresholds', 'decks', 'presets'] as Tab[]).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            className={`tab ${tab === t ? 'is-on' : ''}`}
            onClick={() => setTab(t)}
          >
            {t[0]?.toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>
      {tab === 'gestures' && (
        <>
          <table className="sheet">
            <thead>
              <tr>
                <th>On</th>
                <th>Gesture</th>
                <th>Controls</th>
              </tr>
            </thead>
            <tbody>
              {GESTURE_IDS.map((g) => (
                <tr key={g}>
                  <td>
                    <input
                      type="checkbox"
                      checked={s.gestureEnabled[g]}
                      aria-label={`Enable ${GESTURE_INFO[g].label}`}
                      onChange={(e) =>
                        update((x) => ({
                          ...x,
                          gestureEnabled: { ...x.gestureEnabled, [g]: e.target.checked },
                        }))
                      }
                    />
                  </td>
                  <td>{GESTURE_INFO[g].label}</td>
                  <td>
                    <select
                      value={s.gestureMap[g]}
                      aria-label={`Control for ${GESTURE_INFO[g].label}`}
                      onChange={(e) =>
                        update((x) => ({
                          ...x,
                          gestureMap: {
                            ...x.gestureMap,
                            [g]: e.target.value,
                          } as Settings['gestureMap'],
                        }))
                      }
                    >
                      {targetsFor(g).map((t) => (
                        <option key={t} value={t}>
                          {TARGET_LABEL[t] ?? t}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="modal-actions">
            <button
              type="button"
              className="btn"
              onClick={() =>
                update((x) => ({
                  ...x,
                  gestureMap: { ...DEFAULT_GESTURE_MAP },
                  gestureEnabled: { ...DEFAULT_GESTURE_ENABLED },
                }))
              }
            >
              Reset gestures to defaults
            </button>
          </div>
        </>
      )}
      {tab === 'thresholds' && <Thresholds />}
      {tab === 'decks' && (
        <div className="form">
          <label>
            Number of decks
            <select
              value={s.deckCount}
              onChange={(e) =>
                update((x) => ({ ...x, deckCount: Number(e.target.value) as 2 | 3 | 4 }))
              }
            >
              <option value={2}>2</option>
              <option value={3}>3</option>
              <option value={4}>4</option>
            </select>
          </label>
          {(['left', 'right'] as const).map((side) => (
            <label key={side}>
              {side === 'left' ? 'Left' : 'Right'} hand controls deck
              <select
                value={s.handDecks[side]}
                onChange={(e) =>
                  update((x) => ({
                    ...x,
                    handDecks: { ...x.handDecks, [side]: e.target.value as DeckId },
                  }))
                }
              >
                {DECK_IDS.slice(0, s.deckCount).map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {DECK_IDS.slice(0, s.deckCount).map((d) => (
            <label key={d}>
              Deck {d} crossfader side
              <select
                value={s.xfAssign[d]}
                onChange={(e) =>
                  update((x) => ({
                    ...x,
                    xfAssign: { ...x.xfAssign, [d]: e.target.value as 'A' | 'B' | 'thru' },
                  }))
                }
              >
                <option value="A">A side</option>
                <option value="B">B side</option>
                <option value="thru">Thru (ignores crossfader)</option>
              </select>
            </label>
          ))}
          <label>
            Audio mode for new decks
            <select
              value={s.audioModePref}
              onChange={(e) =>
                update((x) => ({ ...x, audioModePref: e.target.value as 'auto' | 'capture' }))
              }
            >
              <option value="auto">Automatic (in-tab, tab capture as fallback)</option>
              <option value="capture">Always tab capture</option>
            </select>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={s.keyLockDefault}
              onChange={(e) => update((x) => ({ ...x, keyLockDefault: e.target.checked }))}
            />
            Key lock on by default
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={s.showCamera}
              onChange={(e) => update((x) => ({ ...x, showCamera: e.target.checked }))}
            />
            Show large ghost hands over the mixer
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={s.handednessSwap}
              onChange={(e) => update((x) => ({ ...x, handednessSwap: e.target.checked }))}
            />
            Swap left/right hand detection (set automatically by calibration)
          </label>
          <div className="modal-actions">
            <button
              type="button"
              className="btn"
              onClick={() => store.set({ overlay: 'calibration' })}
            >
              Re-run calibration
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => update((x) => ({ ...x, calibration: null }))}
            >
              Clear calibration
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => store.set({ overlay: 'onboarding' })}
            >
              Show onboarding again
            </button>
          </div>
        </div>
      )}
      {tab === 'presets' && <Presets />}
    </Modal>
  );
}

function Thresholds() {
  const s = useStore((x) => x.settings);
  const cfg = mergeConfig(s.gestureOverrides);
  const set = (k: keyof GestureConfig, v: number) =>
    void controller.updateSettings((x) => ({
      ...x,
      gestureOverrides: { ...x.gestureOverrides, [k]: v },
    }));
  return (
    <>
      <div className="thresholds">
        {(Object.keys(CONFIG_META) as (keyof GestureConfig)[]).map((k) => {
          const m = CONFIG_META[k];
          const changed = cfg[k] !== DEFAULT_CONFIG[k];
          return (
            <label key={k} className={changed ? 'is-changed' : ''}>
              <span>
                {m.label} <strong>{cfg[k]}</strong>
              </span>
              <input
                type="range"
                min={m.min}
                max={m.max}
                step={m.step}
                value={cfg[k]}
                onChange={(e) => set(k, Number(e.target.value))}
                onKeyDown={(e) => e.stopPropagation()}
              />
            </label>
          );
        })}
      </div>
      <div className="modal-actions">
        <button
          type="button"
          className="btn"
          onClick={() => void controller.updateSettings((x) => ({ ...x, gestureOverrides: {} }))}
        >
          Reset all thresholds
        </button>
      </div>
    </>
  );
}

function Presets() {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [name, setName] = useState('');
  useEffect(() => {
    void loadPresets().then(setPresets);
  }, []);
  return (
    <div className="form">
      <p className="muted">
        A preset stores gesture mapping, enabled gestures, thresholds and hand-to-deck mapping.
      </p>
      <div className="row">
        <input
          type="text"
          placeholder="Preset name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="Preset name"
          maxLength={40}
        />
        <button
          type="button"
          className="btn btn-primary"
          disabled={!name.trim()}
          onClick={() =>
            void savePreset(name.trim(), store.get().settings).then(
              (p) => (setPresets(p), setName('')),
            )
          }
        >
          Save current
        </button>
      </div>
      {presets.length === 0 && <p className="muted">No presets saved yet.</p>}
      <ul className="preset-list">
        {presets.map((p) => (
          <li key={p.name}>
            <span>
              <strong>{p.name}</strong>{' '}
              <span className="muted">{new Date(p.savedAt).toLocaleString()}</span>
            </span>
            <button
              type="button"
              className="btn btn-small"
              onClick={() =>
                void controller
                  .updateSettings((s) => applyPreset(s, p))
                  .then(() => store.set({ toast: `Loaded preset "${p.name}"` }))
              }
            >
              Load
            </button>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => void deletePreset(p.name).then(setPresets)}
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
