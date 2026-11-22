import { describe, expect, it } from 'vitest';
import { BpmEstimator, TapTempo } from '../src/audio/bpm';
import { mulberry32 } from '../src/audio/impulse';

/** Generated click track: short decaying 1 kHz bursts on every beat, optional accent + noise. */
function clickTrack(
  bpm: number,
  seconds: number,
  sr = 44100,
  noise = 0.01,
  seed = 7,
): Float32Array {
  const out = new Float32Array(Math.floor(seconds * sr));
  const rnd = mulberry32(seed);
  const period = (60 / bpm) * sr;
  for (let beat = 0; beat * period < out.length; beat++) {
    const start = Math.round(beat * period);
    const amp = beat % 4 === 0 ? 1 : 0.6;
    for (let i = 0; i < sr * 0.03 && start + i < out.length; i++) {
      const env = Math.exp(-i / (sr * 0.006));
      out[start + i] = (out[start + i] ?? 0) + amp * env * Math.sin((2 * Math.PI * 1000 * i) / sr);
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) + noise * (rnd() * 2 - 1);
  return out;
}

/** Feed in irregular analyser-sized chunks, like the deck agent does (~15 Hz polls). */
function feed(est: BpmEstimator, x: Float32Array, sr: number): void {
  let i = 0;
  let k = 0;
  while (i < x.length) {
    const n = 2000 + ((k++ * 977) % 2600);
    est.push(x.subarray(i, Math.min(x.length, i + n)), sr);
    i += n;
  }
}

describe('BpmEstimator', () => {
  it.each([90, 100, 120, 128, 140, 174])('finds %i BPM on a click track within 1.5 BPM', (bpm) => {
    const sr = 44100;
    const est = new BpmEstimator();
    feed(est, clickTrack(bpm, 12, sr), sr);
    const r = est.estimate();
    expect(r).not.toBeNull();
    expect(Math.abs((r?.bpm ?? 0) - bpm)).toBeLessThan(1.5);
    expect(r?.confidence ?? 0).toBeGreaterThan(0.2);
  });

  it('works at 48 kHz', () => {
    const est = new BpmEstimator();
    feed(est, clickTrack(124, 12, 48000), 48000);
    expect(Math.abs((est.estimate()?.bpm ?? 0) - 124)).toBeLessThan(1.5);
  });

  it('returns null before 4 s of audio and for silence', () => {
    const est = new BpmEstimator();
    feed(est, clickTrack(120, 2), 44100);
    expect(est.estimate()).toBeNull();
    const silent = new BpmEstimator();
    feed(silent, new Float32Array(44100 * 8), 44100);
    expect(silent.estimate()).toBeNull();
  });

  it('gives low confidence on noise', () => {
    const est = new BpmEstimator();
    const rnd = mulberry32(3);
    const x = new Float32Array(44100 * 10).map(() => 0.3 * (rnd() * 2 - 1));
    feed(est, x, 44100);
    const r = est.estimate();
    expect(r === null || r.confidence < 0.35).toBe(true);
  });
});

describe('TapTempo', () => {
  it('averages taps and restarts after a pause', () => {
    const t = new TapTempo();
    expect(t.tap(0)).toBeNull();
    t.tap(500);
    t.tap(1000);
    expect(t.tap(1500)).toBeCloseTo(120, 5);
    expect(t.tap(5000)).toBeNull();
    expect(t.tap(5600)).toBeCloseTo(100, 5);
  });
});
