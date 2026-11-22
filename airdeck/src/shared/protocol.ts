/**
 * Typed message schema shared by every context (service worker, deck agent, mixer, worker).
 * Every incoming message is validated at runtime with the `parse*` helpers below before use.
 */

export const DECK_IDS = ['A', 'B', 'C', 'D'] as const;
export type DeckId = (typeof DECK_IDS)[number];

/** Continuous params are normalized 0..1. Kill/keyLock params are 0 or 1. */
export const PARAM_NAMES = [
  'volume',
  'eqLow',
  'eqMid',
  'eqHigh',
  'killLow',
  'killMid',
  'killHigh',
  'filter',
  'echo',
  'reverb',
  'xfGain',
  'tempo',
  'keyLock',
] as const;
export type ParamName = (typeof PARAM_NAMES)[number];
export type DeckParams = Record<ParamName, number>;

export const DEFAULT_PARAMS: DeckParams = {
  volume: 0.8,
  eqLow: 0.5,
  eqMid: 0.5,
  eqHigh: 0.5,
  killLow: 0,
  killMid: 0,
  killHigh: 0,
  filter: 0.5,
  echo: 0,
  reverb: 0,
  xfGain: 1,
  tempo: 0.5,
  keyLock: 1,
};

/** Neutral settings used when a deck is released or handed over to tab-capture mode. */
export const NEUTRAL_PARAMS: DeckParams = {
  ...DEFAULT_PARAMS,
  volume: 1,
  xfGain: 1,
};

export type AudioMode = 'none' | 'inTab' | 'capture' | 'suspended' | 'failed';
export const AUDIO_MODES: readonly AudioMode[] = [
  'none',
  'inTab',
  'capture',
  'suspended',
  'failed',
];

export const CUE_COUNT = 4;

export interface LoopRegion {
  start: number;
  end: number;
}

export interface DeckState {
  videoId: string | null;
  title: string;
  channel: string;
  currentTime: number;
  duration: number;
  paused: boolean;
  playbackRate: number;
  muted: boolean;
  rms: number;
  peak: number;
  isAd: boolean;
  audioMode: AudioMode;
  /** True when the in-tab graph reads silence while the video plays unmuted (fallback trigger). */
  audioSilent: boolean;
  contextState: string;
  bpm: number | null;
  bpmConfidence: number;
  cues: (number | null)[];
  loop: LoopRegion | null;
  /** Agent-side timestamp (performance.now() of the tab) — informational only. */
  ts: number;
}

export interface TrackMeta {
  tabId: number;
  windowId: number;
  videoId: string | null;
  title: string;
  channel: string;
  duration: number;
  paused: boolean;
  /** Small JPEG data URL of the current frame, captured locally. Never a remote URL. */
  thumbnail: string | null;
  active: boolean;
}

// ---------- Mixer -> deck agent (chrome.tabs.connect Port named PORT_DECK) ----------
export const PORT_DECK = 'airdeck-deck';

export type AgentCommand =
  | { type: 'assign'; deck: DeckId; params: DeckParams; audioMode: 'auto' | 'capture' }
  | { type: 'release' }
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'seek'; time: number }
  | { type: 'setCue'; index: number }
  | { type: 'deleteCue'; index: number }
  | { type: 'jumpToCue'; index: number }
  | { type: 'setLoop'; start: number; end: number }
  | { type: 'clearLoop' }
  | { type: 'setParam'; name: ParamName; value: number }
  | { type: 'nudgeTempo'; direction: number }
  | { type: 'setAudioMode'; mode: 'inTab' | 'capture' }
  | { type: 'resetBpm' }
  | { type: 'getState'; seq: number };

// ---------- Deck agent -> mixer ----------
export type AgentEventName =
  | 'navigated'
  | 'adStart'
  | 'adEnd'
  | 'stillWatchingDismissed'
  | 'autoplayDisabled'
  | 'audioMode'
  | 'videoElementChanged';

export type AgentMessage =
  | { type: 'state'; seq: number; state: DeckState }
  | { type: 'event'; event: AgentEventName; detail: string }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; message: string };

// ---------- One-shot runtime messages ----------
/** Mixer -> content script (chrome.tabs.sendMessage) */
export type ProbeRequest = { type: 'probe' };

/** Mixer -> service worker (chrome.runtime.sendMessage) */
export type SwRequest =
  | { type: 'mixerHello' }
  | { type: 'listTracks' }
  | { type: 'getRegistry' }
  | { type: 'assignDeck'; deck: DeckId; tabId: number | null }
  | { type: 'focusTab'; tabId: number }
  | { type: 'armCapture'; tabId: number; purpose: 'fallback' | 'record' }
  | { type: 'disarmCapture'; tabId: number };

export type Registry = Record<DeckId, number | null>;
export const EMPTY_REGISTRY: Registry = { A: null, B: null, C: null, D: null };

/** Service worker -> mixer (chrome.runtime.sendMessage broadcast) */
export type SwBroadcast =
  | { type: 'tracksChanged' }
  | { type: 'registry'; registry: Registry }
  | { type: 'captureStream'; tabId: number; streamId: string; purpose: 'fallback' | 'record' }
  | { type: 'captureError'; tabId: number; message: string };

export type SwResponse =
  | { ok: true; tracks?: TrackMeta[]; registry?: Registry; mixerTabId?: number }
  | { ok: false; error: string };

// ======================= runtime validation =======================

type Spec =
  | 'string'
  | 'number'
  | 'boolean'
  | 'deck'
  | 'param'
  | 'object'
  | 'string|null'
  | 'number|null'
  | `enum:${string}`;

type Table = Record<string, Record<string, Spec>>;

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

function checkField(spec: Spec, v: unknown): boolean {
  switch (spec) {
    case 'string':
      return typeof v === 'string';
    case 'number':
      return typeof v === 'number' && Number.isFinite(v);
    case 'boolean':
      return typeof v === 'boolean';
    case 'deck':
      return typeof v === 'string' && (DECK_IDS as readonly string[]).includes(v);
    case 'param':
      return typeof v === 'string' && (PARAM_NAMES as readonly string[]).includes(v);
    case 'object':
      return isObj(v);
    case 'string|null':
      return v === null || typeof v === 'string';
    case 'number|null':
      return v === null || (typeof v === 'number' && Number.isFinite(v));
    default: {
      const options = spec.slice(5).split('|');
      return typeof v === 'string' && options.includes(v);
    }
  }
}

function validate<T>(table: Table, x: unknown): T | null {
  if (!isObj(x) || typeof x.type !== 'string') return null;
  const fields = table[x.type];
  if (!fields) return null;
  for (const [k, spec] of Object.entries(fields)) {
    if (!checkField(spec, x[k])) return null;
  }
  return x as T;
}

const AGENT_COMMANDS: Table = {
  assign: { deck: 'deck', params: 'object', audioMode: 'enum:auto|capture' },
  release: {},
  play: {},
  pause: {},
  seek: { time: 'number' },
  setCue: { index: 'number' },
  deleteCue: { index: 'number' },
  jumpToCue: { index: 'number' },
  setLoop: { start: 'number', end: 'number' },
  clearLoop: {},
  setParam: { name: 'param', value: 'number' },
  nudgeTempo: { direction: 'number' },
  setAudioMode: { mode: 'enum:inTab|capture' },
  resetBpm: {},
  getState: { seq: 'number' },
};

const AGENT_MESSAGES: Table = {
  state: { seq: 'number', state: 'object' },
  event: {
    event:
      'enum:navigated|adStart|adEnd|stillWatchingDismissed|autoplayDisabled|audioMode|videoElementChanged',
    detail: 'string',
  },
  log: { level: 'enum:info|warn|error', message: 'string' },
};

const SW_REQUESTS: Table = {
  mixerHello: {},
  listTracks: {},
  getRegistry: {},
  assignDeck: { deck: 'deck', tabId: 'number|null' },
  focusTab: { tabId: 'number' },
  armCapture: { tabId: 'number', purpose: 'enum:fallback|record' },
  disarmCapture: { tabId: 'number' },
};

const SW_BROADCASTS: Table = {
  tracksChanged: {},
  registry: { registry: 'object' },
  captureStream: { tabId: 'number', streamId: 'string', purpose: 'enum:fallback|record' },
  captureError: { tabId: 'number', message: 'string' },
};

const DECK_STATE_FIELDS: Record<string, Spec> = {
  videoId: 'string|null',
  title: 'string',
  channel: 'string',
  currentTime: 'number',
  duration: 'number',
  paused: 'boolean',
  playbackRate: 'number',
  muted: 'boolean',
  rms: 'number',
  peak: 'number',
  isAd: 'boolean',
  audioMode: 'enum:none|inTab|capture|suspended|failed',
  audioSilent: 'boolean',
  contextState: 'string',
  bpm: 'number|null',
  bpmConfidence: 'number',
  ts: 'number',
};

export function isDeckParams(x: unknown): x is DeckParams {
  if (!isObj(x)) return false;
  return PARAM_NAMES.every((p) => typeof x[p] === 'number' && Number.isFinite(x[p]));
}

export function isDeckState(x: unknown): x is DeckState {
  if (!isObj(x)) return false;
  for (const [k, spec] of Object.entries(DECK_STATE_FIELDS)) {
    if (!checkField(spec, x[k])) return false;
  }
  if (!Array.isArray(x.cues) || x.cues.length !== CUE_COUNT) return false;
  if (!x.cues.every((c) => c === null || (typeof c === 'number' && Number.isFinite(c))))
    return false;
  if (x.loop !== null) {
    if (!isObj(x.loop) || typeof x.loop.start !== 'number' || typeof x.loop.end !== 'number')
      return false;
  }
  return true;
}

export function parseAgentCommand(x: unknown): AgentCommand | null {
  const m = validate<AgentCommand>(AGENT_COMMANDS, x);
  if (m && m.type === 'assign' && !isDeckParams(m.params)) return null;
  if (m && (m.type === 'setCue' || m.type === 'jumpToCue' || m.type === 'deleteCue')) {
    if (!Number.isInteger(m.index) || m.index < 0 || m.index >= CUE_COUNT) return null;
  }
  return m;
}

export function parseAgentMessage(x: unknown): AgentMessage | null {
  const m = validate<AgentMessage>(AGENT_MESSAGES, x);
  if (m && m.type === 'state' && !isDeckState(m.state)) return null;
  return m;
}

export function isRegistry(x: unknown): x is Registry {
  if (!isObj(x)) return false;
  return DECK_IDS.every(
    (d) => x[d] === null || (typeof x[d] === 'number' && Number.isInteger(x[d])),
  );
}

export function parseSwRequest(x: unknown): SwRequest | null {
  return validate<SwRequest>(SW_REQUESTS, x);
}

export function parseSwBroadcast(x: unknown): SwBroadcast | null {
  const m = validate<SwBroadcast>(SW_BROADCASTS, x);
  if (m && m.type === 'registry' && !isRegistry(m.registry)) return null;
  return m;
}

export function parseProbe(x: unknown): ProbeRequest | null {
  return isObj(x) && x.type === 'probe' ? { type: 'probe' } : null;
}

export function isTrackMeta(x: unknown): x is TrackMeta {
  if (!isObj(x)) return false;
  return (
    typeof x.tabId === 'number' &&
    typeof x.title === 'string' &&
    typeof x.channel === 'string' &&
    typeof x.duration === 'number' &&
    typeof x.paused === 'boolean' &&
    (x.videoId === null || typeof x.videoId === 'string') &&
    (x.thumbnail === null || typeof x.thumbnail === 'string')
  );
}

/** Extract the `v` id from a YouTube watch URL. Returns null for non-watch pages. */
export function videoIdFromUrl(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (!/(^|\.)youtube\.com$/.test(u.hostname)) return null;
    if (u.pathname !== '/watch') return null;
    const v = u.searchParams.get('v');
    return v && /^[\w-]{6,20}$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
