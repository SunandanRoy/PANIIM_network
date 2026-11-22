/** Minimal external store for the Mixer UI (useSyncExternalStore based, no extra dependency). */
import { useSyncExternalStore } from 'react';
import {
  DECK_IDS,
  DEFAULT_PARAMS,
  type AudioMode,
  type DeckId,
  type DeckParams,
  type DeckState,
  type TrackMeta,
} from '../shared/protocol';
import { DEFAULT_SETTINGS, type Settings } from '../shared/storage';
import type { Pose } from '../gesture/classifier';

export interface DeckUi {
  id: DeckId;
  tabId: number | null;
  connected: boolean;
  state: DeckState | null;
  params: DeckParams;
  /** Audio mode as seen from the mixer ('capture' when the mixer processes the tab audio). */
  mode: AudioMode;
  captureActive: boolean;
  captureHint: string | null;
  rttMs: number | null;
  tapBpm: number | null;
  mixerBpm: number | null;
  mixerBpmConfidence: number;
  mixerRms: number;
  mixerPeak: number;
}

export interface ActiveControl {
  deck: DeckId | null;
  control: string;
  side: 'left' | 'right' | 'both';
  value: number | null;
  since: number;
}

export interface HandStatus {
  present: boolean;
  pose: Pose;
  mode: string;
}

export interface GestureUi {
  status: 'off' | 'starting' | 'running' | 'error';
  error: string | null;
  delegate: 'GPU' | 'CPU' | null;
  fps: number;
  inferMs: number;
  brightness: number | null;
  frozen: boolean;
  paused: boolean;
  palmProgress: number;
  left: HandStatus;
  right: HandStatus;
  active: ActiveControl | null;
  cursor: { visible: boolean; x: number; y: number; progress: number };
}

export interface RecordingUi {
  state: 'idle' | 'notice' | 'recording' | 'done';
  startedAt: number;
  url: string | null;
  filename: string | null;
  sizeBytes: number;
  waitingTabs: number[];
  error: string | null;
}

export type Overlay = 'none' | 'help' | 'settings' | 'onboarding' | 'calibration' | 'recordNotice';

export interface MixerState {
  ready: boolean;
  mixerTabId: number | null;
  settings: Settings;
  tracks: TrackMeta[];
  decks: Record<DeckId, DeckUi>;
  crossfader: number;
  focusedDeck: DeckId;
  gesture: GestureUi;
  recording: RecordingUi;
  overlay: Overlay;
  debugOpen: boolean;
  banner: string | null;
  toast: string | null;
  logs: string[];
  longTasks: { count: number; maxMs: number };
}

export const emptyDeck = (id: DeckId): DeckUi => ({
  id,
  tabId: null,
  connected: false,
  state: null,
  params: { ...DEFAULT_PARAMS },
  mode: 'none',
  captureActive: false,
  captureHint: null,
  rttMs: null,
  tapBpm: null,
  mixerBpm: null,
  mixerBpmConfidence: 0,
  mixerRms: 0,
  mixerPeak: 0,
});

const initial: MixerState = {
  ready: false,
  mixerTabId: null,
  settings: DEFAULT_SETTINGS,
  tracks: [],
  decks: Object.fromEntries(DECK_IDS.map((d) => [d, emptyDeck(d)])) as Record<DeckId, DeckUi>,
  crossfader: 0.5,
  focusedDeck: 'A',
  gesture: {
    status: 'off',
    error: null,
    delegate: null,
    fps: 0,
    inferMs: 0,
    brightness: null,
    frozen: false,
    paused: false,
    palmProgress: 0,
    left: { present: false, pose: 'other', mode: 'idle' },
    right: { present: false, pose: 'other', mode: 'idle' },
    active: null,
    cursor: { visible: false, x: 0, y: 0, progress: 0 },
  },
  recording: {
    state: 'idle',
    startedAt: 0,
    url: null,
    filename: null,
    sizeBytes: 0,
    waitingTabs: [],
    error: null,
  },
  overlay: 'none',
  debugOpen: false,
  banner: null,
  toast: null,
  logs: [],
  longTasks: { count: 0, maxMs: 0 },
};

type Listener = () => void;

class Store {
  private state: MixerState = initial;
  private listeners = new Set<Listener>();

  get = (): MixerState => this.state;

  set = (patch: Partial<MixerState> | ((s: MixerState) => Partial<MixerState>)): void => {
    const p = typeof patch === 'function' ? patch(this.state) : patch;
    this.state = { ...this.state, ...p };
    for (const l of this.listeners) l();
  };

  updateDeck = (id: DeckId, patch: Partial<DeckUi> | ((d: DeckUi) => Partial<DeckUi>)): void => {
    this.set((s) => {
      const d = s.decks[id];
      const p = typeof patch === 'function' ? patch(d) : patch;
      return { decks: { ...s.decks, [id]: { ...d, ...p } } };
    });
  };

  updateGesture = (patch: Partial<GestureUi>): void => {
    this.set((s) => ({ gesture: { ...s.gesture, ...patch } }));
  };

  log = (line: string): void => {
    const stamp = new Date().toLocaleTimeString();
    console.info('[AirDeck]', line);
    this.set((s) => ({ logs: [...s.logs.slice(-199), `${stamp} ${line}`] }));
  };

  subscribe = (l: Listener): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
}

export const store = new Store();

/** Subscribe to a slice. The selector must return a stable reference (or a primitive). */
export function useStore<T>(selector: (s: MixerState) => T): T {
  return useSyncExternalStore(store.subscribe, () => selector(store.get()));
}
