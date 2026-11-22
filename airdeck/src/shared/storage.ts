/** Typed wrapper around chrome.storage for settings, presets, cues and the deck registry. */
import {
  CUE_COUNT,
  DECK_IDS,
  EMPTY_REGISTRY,
  isRegistry,
  type DeckId,
  type Registry,
} from './protocol';
import {
  DEFAULT_GESTURE_ENABLED,
  DEFAULT_GESTURE_MAP,
  GESTURE_IDS,
  targetsFor,
  type Calibration,
  type GestureConfig,
  type GestureEnabled,
  type GestureMap,
} from '../gesture/config';

export type XfAssign = 'A' | 'B' | 'thru';

export interface Settings {
  version: 1;
  onboardingDone: boolean;
  deckCount: 2 | 3 | 4;
  handDecks: { left: DeckId; right: DeckId };
  gestureOverrides: Partial<GestureConfig>;
  gestureEnabled: GestureEnabled;
  gestureMap: GestureMap;
  calibration: Calibration | null;
  /** Swap MediaPipe's Left/Right labels. Detected automatically during calibration. */
  handednessSwap: boolean;
  audioModePref: 'auto' | 'capture';
  keyLockDefault: boolean;
  xfAssign: Record<DeckId, XfAssign>;
  showCamera: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  onboardingDone: false,
  deckCount: 2,
  handDecks: { left: 'A', right: 'B' },
  gestureOverrides: {},
  gestureEnabled: { ...DEFAULT_GESTURE_ENABLED },
  gestureMap: { ...DEFAULT_GESTURE_MAP },
  calibration: null,
  handednessSwap: false,
  audioModePref: 'auto',
  keyLockDefault: true,
  xfAssign: { A: 'A', B: 'B', C: 'A', D: 'B' },
  showCamera: true,
};

export interface Preset {
  name: string;
  savedAt: number;
  handDecks: Settings['handDecks'];
  gestureOverrides: Settings['gestureOverrides'];
  gestureEnabled: GestureEnabled;
  gestureMap: GestureMap;
}

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const isDeck = (x: unknown): x is DeckId =>
  typeof x === 'string' && (DECK_IDS as readonly string[]).includes(x);

/** Merge untrusted stored data over defaults, keeping only well-typed fields. */
export function sanitizeSettings(raw: unknown): Settings {
  const s: Settings = structuredClone(DEFAULT_SETTINGS);
  if (!isObj(raw)) return s;
  if (typeof raw.onboardingDone === 'boolean') s.onboardingDone = raw.onboardingDone;
  if (raw.deckCount === 2 || raw.deckCount === 3 || raw.deckCount === 4)
    s.deckCount = raw.deckCount;
  if (isObj(raw.handDecks) && isDeck(raw.handDecks.left) && isDeck(raw.handDecks.right)) {
    s.handDecks = { left: raw.handDecks.left, right: raw.handDecks.right };
  }
  if (isObj(raw.gestureOverrides)) {
    for (const [k, v] of Object.entries(raw.gestureOverrides)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        (s.gestureOverrides as Record<string, number>)[k] = v;
      }
    }
  }
  if (isObj(raw.gestureEnabled)) {
    for (const g of GESTURE_IDS) {
      const v = raw.gestureEnabled[g];
      if (typeof v === 'boolean') s.gestureEnabled[g] = v;
    }
  }
  if (isObj(raw.gestureMap)) {
    for (const g of GESTURE_IDS) {
      const v = raw.gestureMap[g];
      if (typeof v === 'string' && targetsFor(g).includes(v)) {
        (s.gestureMap as Record<string, string>)[g] = v;
      }
    }
  }
  if (isCalibration(raw.calibration)) s.calibration = raw.calibration;
  if (typeof raw.handednessSwap === 'boolean') s.handednessSwap = raw.handednessSwap;
  if (raw.audioModePref === 'auto' || raw.audioModePref === 'capture')
    s.audioModePref = raw.audioModePref;
  if (typeof raw.keyLockDefault === 'boolean') s.keyLockDefault = raw.keyLockDefault;
  if (isObj(raw.xfAssign)) {
    for (const d of DECK_IDS) {
      const v = raw.xfAssign[d];
      if (v === 'A' || v === 'B' || v === 'thru') s.xfAssign[d] = v;
    }
  }
  if (typeof raw.showCamera === 'boolean') s.showCamera = raw.showCamera;
  return s;
}

function isReach(x: unknown): boolean {
  return (
    isObj(x) &&
    typeof x.yTop === 'number' &&
    typeof x.yBottom === 'number' &&
    x.yBottom - x.yTop > 0.05
  );
}
export function isCalibration(x: unknown): x is Calibration {
  return isObj(x) && isReach(x.left) && isReach(x.right);
}

const area = () => chrome.storage.local;

export async function loadSettings(): Promise<Settings> {
  const r = await area().get('settings');
  return sanitizeSettings(r.settings);
}

export async function saveSettings(s: Settings): Promise<void> {
  await area().set({ settings: s });
}

export async function loadPresets(): Promise<Preset[]> {
  const r = await area().get('presets');
  const list: unknown = r.presets;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (p): p is Preset => isObj(p) && typeof p.name === 'string' && typeof p.savedAt === 'number',
  );
}

export async function savePreset(name: string, s: Settings): Promise<Preset[]> {
  const presets = (await loadPresets()).filter((p) => p.name !== name);
  presets.push({
    name,
    savedAt: Date.now(),
    handDecks: s.handDecks,
    gestureOverrides: s.gestureOverrides,
    gestureEnabled: s.gestureEnabled,
    gestureMap: s.gestureMap,
  });
  await area().set({ presets });
  return presets;
}

export async function deletePreset(name: string): Promise<Preset[]> {
  const presets = (await loadPresets()).filter((p) => p.name !== name);
  await area().set({ presets });
  return presets;
}

export function applyPreset(s: Settings, p: Preset): Settings {
  return sanitizeSettings({
    ...s,
    handDecks: p.handDecks,
    gestureOverrides: p.gestureOverrides,
    gestureEnabled: p.gestureEnabled,
    gestureMap: p.gestureMap,
  });
}

// ---- hot cues, keyed by YouTube video id ----
const cueKey = (videoId: string) => `cues:${videoId}`;

export async function loadCues(videoId: string): Promise<(number | null)[]> {
  const key = cueKey(videoId);
  const r = await area().get(key);
  const v: unknown = r[key];
  const out: (number | null)[] = Array.from({ length: CUE_COUNT }, () => null);
  if (Array.isArray(v)) {
    for (let i = 0; i < CUE_COUNT; i++) {
      const c: unknown = v[i];
      if (typeof c === 'number' && Number.isFinite(c) && c >= 0) out[i] = c;
    }
  }
  return out;
}

export async function saveCues(videoId: string, cues: (number | null)[]): Promise<void> {
  await area().set({ [cueKey(videoId)]: cues.slice(0, CUE_COUNT) });
}

// ---- deck registry (session storage, survives service-worker restarts) ----
export interface SessionState {
  registry: Registry;
  mixerTabId: number | null;
  /** Tabs waiting for an action click to grant tab capture: tabId -> purpose. */
  armed: Record<string, 'fallback' | 'record'>;
}

export async function loadSession(): Promise<SessionState> {
  const r = await chrome.storage.session.get(['registry', 'mixerTabId', 'armed']);
  return {
    registry: isRegistry(r.registry) ? r.registry : { ...EMPTY_REGISTRY },
    mixerTabId: typeof r.mixerTabId === 'number' ? r.mixerTabId : null,
    armed: isObj(r.armed) ? (r.armed as SessionState['armed']) : {},
  };
}

export async function saveSession(patch: Partial<SessionState>): Promise<void> {
  await chrome.storage.session.set(patch);
}
