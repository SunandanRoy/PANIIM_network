import { describe, expect, it } from 'vitest';
import {
  CUE_COUNT,
  DEFAULT_PARAMS,
  parseAgentCommand,
  parseAgentMessage,
  parseProbe,
  parseSwBroadcast,
  parseSwRequest,
  videoIdFromUrl,
  type DeckState,
} from '../src/shared/protocol';
import { DEFAULT_SETTINGS, sanitizeSettings } from '../src/shared/storage';

const state: DeckState = {
  videoId: 'dQw4w9WgXcQ',
  title: 't',
  channel: 'c',
  currentTime: 1,
  duration: 200,
  paused: false,
  playbackRate: 1,
  muted: false,
  rms: 0.1,
  peak: 0.4,
  isAd: false,
  audioMode: 'inTab',
  audioSilent: false,
  contextState: 'running',
  bpm: 120,
  bpmConfidence: 0.7,
  cues: Array.from({ length: CUE_COUNT }, () => null),
  loop: null,
  ts: 5,
};

describe('agent commands', () => {
  it('accepts valid commands', () => {
    expect(parseAgentCommand({ type: 'play' })).toEqual({ type: 'play' });
    expect(parseAgentCommand({ type: 'setParam', name: 'eqLow', value: 0.3 })).not.toBeNull();
    expect(
      parseAgentCommand({ type: 'assign', deck: 'C', params: DEFAULT_PARAMS, audioMode: 'auto' }),
    ).not.toBeNull();
    expect(parseAgentCommand({ type: 'jumpToCue', index: 3 })).not.toBeNull();
    expect(parseAgentCommand({ type: 'getState', seq: 9 })).not.toBeNull();
  });
  it('rejects malformed commands', () => {
    expect(parseAgentCommand(null)).toBeNull();
    expect(parseAgentCommand('play')).toBeNull();
    expect(parseAgentCommand({ type: 'explode' })).toBeNull();
    expect(parseAgentCommand({ type: 'setParam', name: 'gain', value: 1 })).toBeNull();
    expect(parseAgentCommand({ type: 'setParam', name: 'volume', value: Number.NaN })).toBeNull();
    expect(parseAgentCommand({ type: 'seek', time: '10' })).toBeNull();
    expect(parseAgentCommand({ type: 'jumpToCue', index: 4 })).toBeNull();
    expect(parseAgentCommand({ type: 'setCue', index: 1.5 })).toBeNull();
    expect(
      parseAgentCommand({ type: 'assign', deck: 'E', params: DEFAULT_PARAMS, audioMode: 'auto' }),
    ).toBeNull();
    expect(
      parseAgentCommand({ type: 'assign', deck: 'A', params: { volume: 1 }, audioMode: 'auto' }),
    ).toBeNull();
    expect(parseAgentCommand({ type: 'setAudioMode', mode: 'magic' })).toBeNull();
  });
});

describe('agent messages', () => {
  it('validates state payloads deeply', () => {
    expect(parseAgentMessage({ type: 'state', seq: 1, state })).not.toBeNull();
    expect(
      parseAgentMessage({ type: 'state', seq: 1, state: { ...state, audioMode: 'weird' } }),
    ).toBeNull();
    expect(
      parseAgentMessage({ type: 'state', seq: 1, state: { ...state, cues: [1, 2] } }),
    ).toBeNull();
    expect(
      parseAgentMessage({ type: 'state', seq: 1, state: { ...state, loop: { start: 1 } } }),
    ).toBeNull();
    expect(
      parseAgentMessage({ type: 'state', seq: 1, state: { ...state, paused: 'no' } }),
    ).toBeNull();
  });
  it('validates events and logs', () => {
    expect(parseAgentMessage({ type: 'event', event: 'adStart', detail: '' })).not.toBeNull();
    expect(parseAgentMessage({ type: 'event', event: 'boom', detail: '' })).toBeNull();
    expect(parseAgentMessage({ type: 'log', level: 'warn', message: 'x' })).not.toBeNull();
    expect(parseAgentMessage({ type: 'log', level: 'debug', message: 'x' })).toBeNull();
  });
});

describe('service worker messages', () => {
  it('validates requests', () => {
    expect(parseSwRequest({ type: 'assignDeck', deck: 'A', tabId: 12 })).not.toBeNull();
    expect(parseSwRequest({ type: 'assignDeck', deck: 'A', tabId: null })).not.toBeNull();
    expect(parseSwRequest({ type: 'assignDeck', deck: 'A' })).toBeNull();
    expect(parseSwRequest({ type: 'armCapture', tabId: 3, purpose: 'record' })).not.toBeNull();
    expect(parseSwRequest({ type: 'armCapture', tabId: 3, purpose: 'steal' })).toBeNull();
  });
  it('validates broadcasts including the registry', () => {
    expect(
      parseSwBroadcast({ type: 'registry', registry: { A: 1, B: null, C: null, D: null } }),
    ).not.toBeNull();
    expect(
      parseSwBroadcast({ type: 'registry', registry: { A: 'x', B: null, C: null, D: null } }),
    ).toBeNull();
    expect(
      parseSwBroadcast({ type: 'captureStream', tabId: 1, streamId: 's', purpose: 'fallback' }),
    ).not.toBeNull();
    expect(parseProbe({ type: 'probe' })).toEqual({ type: 'probe' });
    expect(parseProbe({ type: 'probe2' })).toBeNull();
  });
});

describe('helpers and storage sanitising', () => {
  it('extracts video ids only from watch URLs', () => {
    expect(videoIdFromUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3')).toBe('dQw4w9WgXcQ');
    expect(videoIdFromUrl('https://music.youtube.com/watch?v=abcdefghijk')).toBe('abcdefghijk');
    expect(videoIdFromUrl('https://www.youtube.com/')).toBeNull();
    expect(videoIdFromUrl('https://evil.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(videoIdFromUrl('not a url')).toBeNull();
  });
  it('sanitises stored settings, dropping bad fields', () => {
    const s = sanitizeSettings({
      deckCount: 7,
      handDecks: { left: 'C', right: 'D' },
      gestureMap: { pinchVertical: 'eqMid', fistHold: 'volume' },
      gestureOverrides: { fistHoldMs: 500, pinchOn: 'x' },
      xfAssign: { C: 'thru' },
    });
    expect(s.deckCount).toBe(DEFAULT_SETTINGS.deckCount);
    expect(s.handDecks).toEqual({ left: 'C', right: 'D' });
    expect(s.gestureMap.pinchVertical).toBe('eqMid');
    expect(s.gestureMap.fistHold).toBe('playPause'); // 'volume' is not a trigger target
    expect(s.gestureOverrides).toEqual({ fistHoldMs: 500 });
    expect(s.xfAssign.C).toBe('thru');
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  });
});
