import { describe, expect, it } from 'vitest';
import {
  crossfadeGain,
  echoDelaySeconds,
  effectiveBpm,
  eqToDb,
  equalPower,
  mapFilterKnob,
  rateToTempo,
  tempoToRate,
  volumeToGain,
} from '../src/audio/mapping';

describe('equal-power crossfader', () => {
  it('is full A at 0, full B at 1', () => {
    expect(equalPower(0)).toEqual({ a: 1, b: 0 });
    const end = equalPower(1);
    expect(end.a).toBeCloseTo(0, 12);
    expect(end.b).toBeCloseTo(1, 12);
  });
  it('keeps constant power across the travel (a^2 + b^2 = 1)', () => {
    for (let x = 0; x <= 1; x += 0.05) {
      const { a, b } = equalPower(x);
      expect(a * a + b * b).toBeCloseTo(1, 10);
    }
  });
  it('is -3 dB for both sides at centre', () => {
    const { a, b } = equalPower(0.5);
    expect(a).toBeCloseTo(Math.SQRT1_2, 10);
    expect(b).toBeCloseTo(Math.SQRT1_2, 10);
    expect(20 * Math.log10(a)).toBeCloseTo(-3.01, 1);
  });
  it('clamps out-of-range input', () => {
    expect(equalPower(-1)).toEqual(equalPower(0));
    expect(equalPower(2)).toEqual(equalPower(1));
  });
  it('honours the assign switch (A side, B side, thru)', () => {
    expect(crossfadeGain(0.2, 'A')).toBeCloseTo(Math.cos(0.1 * Math.PI), 10);
    expect(crossfadeGain(0.2, 'B')).toBeCloseTo(Math.sin(0.1 * Math.PI), 10);
    expect(crossfadeGain(0.2, 'thru')).toBe(1);
    expect(crossfadeGain(0.9, 'thru')).toBe(1);
  });
});

describe('DJ filter knob mapping', () => {
  it('bypasses at centre', () => {
    for (const x of [0.49, 0.5, 0.51]) {
      const m = mapFilterKnob(x);
      expect(m.bypass).toBe(true);
      expect(m.type).toBe('lowpass');
      expect(m.frequency).toBe(20000);
    }
  });
  it('sweeps a lowpass from 20 kHz down to 200 Hz below centre', () => {
    expect(mapFilterKnob(0).type).toBe('lowpass');
    expect(mapFilterKnob(0).frequency).toBeCloseTo(200, 6);
    expect(mapFilterKnob(0.47).frequency).toBeGreaterThan(15000);
    let prev = Infinity;
    for (let x = 0.47; x >= 0; x -= 0.01) {
      const f = mapFilterKnob(x).frequency;
      expect(f).toBeLessThan(prev);
      prev = f;
    }
  });
  it('sweeps a highpass from 20 Hz up to 5 kHz above centre', () => {
    expect(mapFilterKnob(1).type).toBe('highpass');
    expect(mapFilterKnob(1).frequency).toBeCloseTo(5000, 6);
    expect(mapFilterKnob(0.53).frequency).toBeLessThan(30);
    let prev = 0;
    for (let x = 0.53; x <= 1; x += 0.01) {
      const f = mapFilterKnob(x).frequency;
      expect(f).toBeGreaterThan(prev);
      prev = f;
    }
  });
  it('is exponential (equal knob travel = equal frequency ratio)', () => {
    const r1 = mapFilterKnob(0.2).frequency / mapFilterKnob(0.1).frequency;
    const r2 = mapFilterKnob(0.3).frequency / mapFilterKnob(0.2).frequency;
    expect(r1).toBeCloseTo(r2, 6);
  });
  it('raises resonance towards the ends', () => {
    expect(mapFilterKnob(0).Q).toBeGreaterThan(mapFilterKnob(0.4).Q);
    expect(mapFilterKnob(1).Q).toBeGreaterThan(mapFilterKnob(0.6).Q);
  });
});

describe('EQ, volume, tempo', () => {
  it('EQ is flat at centre, -26 dB at 0, +6 dB at 1, -40 dB when killed', () => {
    expect(eqToDb(0.5, false)).toBe(0);
    expect(eqToDb(0, false)).toBe(-26);
    expect(eqToDb(1, false)).toBe(6);
    expect(eqToDb(0.8, true)).toBe(-40);
  });
  it('volume uses a square law', () => {
    expect(volumeToGain(0)).toBe(0);
    expect(volumeToGain(1)).toBe(1);
    expect(volumeToGain(0.5)).toBeCloseTo(0.25, 10);
  });
  it('tempo maps 0..1 onto 0.92..1.08 with 1.0 at centre, and back', () => {
    expect(tempoToRate(0)).toBeCloseTo(0.92, 10);
    expect(tempoToRate(0.5)).toBeCloseTo(1, 10);
    expect(tempoToRate(1)).toBeCloseTo(1.08, 10);
    expect(rateToTempo(tempoToRate(0.3))).toBeCloseTo(0.3, 10);
    expect(effectiveBpm(120, 1.04)).toBeCloseTo(124.8, 10);
    expect(effectiveBpm(null, 1.04)).toBeNull();
  });
  it('echo is a dotted eighth when BPM is known', () => {
    expect(echoDelaySeconds(120)).toBeCloseTo(0.375, 10);
    expect(echoDelaySeconds(null)).toBe(0.375);
    expect(echoDelaySeconds(10)).toBe(1.5);
  });
});
