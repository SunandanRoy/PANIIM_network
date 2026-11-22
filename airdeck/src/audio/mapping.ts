/** Pure parameter mappings (no Web Audio): crossfader curve, filter knob, EQ, volume, tempo. */
import type { XfAssign } from '../shared/storage';

export const RAMP_TIME_CONSTANT = 0.04; // seconds; within the required 30-50 ms

/** Equal-power crossfader. x = 0 is full A, x = 1 is full B. */
export function equalPower(x: number): { a: number; b: number } {
  const c = Math.min(1, Math.max(0, x));
  return { a: Math.cos((c * Math.PI) / 2), b: Math.sin((c * Math.PI) / 2) };
}

/** Crossfade gain for a deck given its assign switch. */
export function crossfadeGain(x: number, assign: XfAssign): number {
  if (assign === 'thru') return 1;
  const { a, b } = equalPower(x);
  return assign === 'A' ? a : b;
}

export const FILTER_DEADBAND = 0.02;
export const LP_MAX = 20000;
export const LP_MIN = 200;
export const HP_MIN = 20;
export const HP_MAX = 5000;

export interface FilterSetting {
  type: 'lowpass' | 'highpass';
  frequency: number;
  Q: number;
  bypass: boolean;
}

/**
 * DJ filter knob. Below centre: lowpass sweeping 20 kHz -> 200 Hz.
 * Above centre: highpass sweeping 20 Hz -> 5 kHz. Centre (within a small deadband): bypass,
 * realised as a lowpass at 20 kHz so no node needs to be re-wired.
 * Sweeps are exponential so equal knob travel sounds like equal pitch travel.
 */
export function mapFilterKnob(x: number): FilterSetting {
  const k = Math.min(1, Math.max(0, x));
  const lo = 0.5 - FILTER_DEADBAND;
  const hi = 0.5 + FILTER_DEADBAND;
  if (k >= lo && k <= hi) return { type: 'lowpass', frequency: LP_MAX, Q: 0.707, bypass: true };
  if (k < lo) {
    const t = (lo - k) / lo; // 0 at deadband edge -> 1 fully left
    return {
      type: 'lowpass',
      frequency: LP_MAX * Math.pow(LP_MIN / LP_MAX, t),
      Q: 0.707 + 0.8 * t,
      bypass: false,
    };
  }
  const t = (k - hi) / (1 - hi);
  return {
    type: 'highpass',
    frequency: HP_MIN * Math.pow(HP_MAX / HP_MIN, t),
    Q: 0.707 + 0.8 * t,
    bypass: false,
  };
}

/** Frequency at which a filter of the given type is effectively transparent. */
export const bypassFrequency = (type: 'lowpass' | 'highpass'): number =>
  type === 'lowpass' ? LP_MAX : HP_MIN;

export const EQ_MIN_DB = -26;
export const EQ_MAX_DB = 6;
export const KILL_DB = -40;

/** EQ knob 0..1 (0.5 = flat) to shelf/peak gain in dB. A kill forces -40 dB. */
export function eqToDb(v: number, kill: boolean): number {
  if (kill) return KILL_DB;
  const k = Math.min(1, Math.max(0, v));
  if (k >= 0.5) return ((k - 0.5) / 0.5) * EQ_MAX_DB;
  return (1 - k / 0.5) * EQ_MIN_DB;
}

/** Volume fader 0..1 to linear gain (square law, close to perceptual). */
export const volumeToGain = (v: number): number => {
  const k = Math.min(1, Math.max(0, v));
  return k * k;
};

export const TEMPO_MIN = 0.92;
export const TEMPO_MAX = 1.08;
export const tempoToRate = (v: number): number =>
  TEMPO_MIN + (TEMPO_MAX - TEMPO_MIN) * Math.min(1, Math.max(0, v));
export const rateToTempo = (r: number): number =>
  Math.min(1, Math.max(0, (r - TEMPO_MIN) / (TEMPO_MAX - TEMPO_MIN)));

export const echoSendGain = (v: number): number => 0.8 * Math.min(1, Math.max(0, v));
export const reverbSendGain = (v: number): number => 0.9 * Math.min(1, Math.max(0, v));
export const ECHO_FEEDBACK = 0.38;

/** Dotted-eighth echo when the BPM is known, else 375 ms. Clamped to the delay node's range. */
export function echoDelaySeconds(bpm: number | null): number {
  if (!bpm || !Number.isFinite(bpm) || bpm <= 0) return 0.375;
  return Math.min(1.5, Math.max(0.05, 0.75 * (60 / bpm)));
}

/** Effective BPM shown in the UI: detected BPM scaled by the playback rate. */
export const effectiveBpm = (bpm: number | null, rate: number): number | null =>
  bpm === null ? null : bpm * rate;
