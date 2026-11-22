/**
 * Every gesture threshold as a named constant. All values are overridable from Settings
 * (persisted as a partial override object and merged with `mergeConfig`).
 */

export interface GestureConfig {
  // --- signal conditioning ---
  /** One Euro filter minimum cutoff (Hz). */
  oneEuroMinCutoff: number;
  /** One Euro filter speed coefficient. */
  oneEuroBeta: number;
  /** One Euro derivative cutoff (Hz). */
  oneEuroDCutoff: number;
  /** Hands with presence confidence below this are ignored. */
  minHandConfidence: number;
  /** A hand with any landmark closer than this to the frame edge (normalized) is ignored. */
  edgeMargin: number;
  /** After this long without a hand, its filters are reset (ms). */
  lostResetMs: number;

  // --- pose classification (distances are relative to hand scale = wrist->middle MCP) ---
  pinchOn: number;
  pinchOff: number;
  /** A pinch must be seen this long before it counts (debounces pose transitions) (ms). */
  pinchConfirmMs: number;
  /** A finger counts as extended when tip-to-wrist > pip-to-wrist * this. */
  fingerExtendRatio: number;
  /** A finger counts as curled when tip-to-wrist < pip-to-wrist * this. */
  fingerCurlRatio: number;
  /** Sign of the palm-normal z for a right hand facing the camera (+1 or -1; flip if inverted). */
  palmFacingSign: number;

  // --- pinch + vertical (volume) ---
  volumeDeadZone: number;
  /** Fallback reach (normalized image height) used before calibration. */
  defaultReach: number;
  /** Movement needed (normalized) before a pinch locks to the vertical axis. */
  axisLockMove: number;

  // --- pinch + rotate (filter) ---
  /** Rotation needed (deg) before a pinch locks to the rotation axis. */
  axisLockAngleDeg: number;
  /** Wrist rotation (deg) that sweeps the knob from centre to an end. */
  rotateHalfRangeDeg: number;
  /** Hysteresis band around the knob centre (deg). */
  centreHysteresisDeg: number;

  // --- both hands (crossfader) ---
  bothPinchEngageMs: number;
  /** Crossfader travel per unit of normalized midpoint movement. */
  crossfaderGain: number;

  // --- fist (play/pause) ---
  fistHoldMs: number;

  // --- three fingers (low kill) ---
  threeFingerMove: number;

  // --- flick (tempo nudge) ---
  /** Horizontal speed of the pinch point that counts as a flick (normalized width per second). */
  flickVelocity: number;
  flickCooldownMs: number;
  nudgeAmount: number;
  nudgeHoldMs: number;

  // --- double pinch (hot cue 1) ---
  doublePinchWindowMs: number;
  /** The first pinch of a double pinch must be shorter than this (ms). */
  doublePinchMaxTapMs: number;

  // --- point + dwell (click) ---
  dwellMs: number;
  /** Max cursor wander during a dwell (normalized). */
  dwellRadius: number;

  // --- open palm (freeze) ---
  palmHoldMs: number;

  // --- camera ---
  darkThreshold: number;
}

export const DEFAULT_CONFIG: GestureConfig = {
  oneEuroMinCutoff: 1.0,
  oneEuroBeta: 0.007,
  oneEuroDCutoff: 1.0,
  minHandConfidence: 0.6,
  edgeMargin: 0.01,
  lostResetMs: 500,

  pinchOn: 0.35,
  pinchOff: 0.5,
  pinchConfirmMs: 30,
  fingerExtendRatio: 1.15,
  fingerCurlRatio: 1.0,
  palmFacingSign: 1,

  volumeDeadZone: 0.02,
  defaultReach: 0.5,
  axisLockMove: 0.03,

  axisLockAngleDeg: 12,
  rotateHalfRangeDeg: 60,
  centreHysteresisDeg: 8,

  bothPinchEngageMs: 150,
  crossfaderGain: 1.6,

  fistHoldMs: 400,

  threeFingerMove: 0.06,

  flickVelocity: 1.6,
  flickCooldownMs: 400,
  nudgeAmount: 0.04,
  nudgeHoldMs: 300,

  doublePinchWindowMs: 350,
  doublePinchMaxTapMs: 250,

  dwellMs: 600,
  dwellRadius: 0.025,

  palmHoldMs: 1000,

  darkThreshold: 40,
};

/** Human-readable metadata for the settings page. */
export const CONFIG_META: Record<
  keyof GestureConfig,
  { label: string; min: number; max: number; step: number }
> = {
  oneEuroMinCutoff: { label: 'Smoothing: min cutoff (Hz)', min: 0.1, max: 5, step: 0.1 },
  oneEuroBeta: { label: 'Smoothing: speed beta', min: 0, max: 0.1, step: 0.001 },
  oneEuroDCutoff: { label: 'Smoothing: derivative cutoff (Hz)', min: 0.1, max: 5, step: 0.1 },
  minHandConfidence: { label: 'Min hand confidence', min: 0.3, max: 0.95, step: 0.05 },
  edgeMargin: { label: 'Frame edge margin', min: 0, max: 0.1, step: 0.005 },
  lostResetMs: { label: 'Reset filters after loss (ms)', min: 100, max: 3000, step: 50 },
  pinchOn: { label: 'Pinch: close threshold', min: 0.1, max: 0.8, step: 0.01 },
  pinchOff: { label: 'Pinch: open threshold', min: 0.15, max: 1, step: 0.01 },
  pinchConfirmMs: { label: 'Pinch: confirm time (ms)', min: 0, max: 200, step: 10 },
  fingerExtendRatio: { label: 'Finger extended ratio', min: 1, max: 1.6, step: 0.01 },
  fingerCurlRatio: { label: 'Finger curled ratio', min: 0.7, max: 1.2, step: 0.01 },
  palmFacingSign: { label: 'Palm-facing sign (+1/-1)', min: -1, max: 1, step: 2 },
  volumeDeadZone: { label: 'Volume dead zone', min: 0, max: 0.1, step: 0.005 },
  defaultReach: { label: 'Default reach (uncalibrated)', min: 0.1, max: 1, step: 0.05 },
  axisLockMove: { label: 'Axis lock: movement', min: 0.005, max: 0.15, step: 0.005 },
  axisLockAngleDeg: { label: 'Axis lock: rotation (deg)', min: 3, max: 40, step: 1 },
  rotateHalfRangeDeg: {
    label: 'Filter: rotation for full sweep (deg)',
    min: 20,
    max: 120,
    step: 5,
  },
  centreHysteresisDeg: { label: 'Filter: centre hysteresis (deg)', min: 0, max: 25, step: 1 },
  bothPinchEngageMs: { label: 'Crossfader: engage delay (ms)', min: 0, max: 600, step: 10 },
  crossfaderGain: { label: 'Crossfader: sensitivity', min: 0.5, max: 4, step: 0.1 },
  fistHoldMs: { label: 'Fist hold (ms)', min: 150, max: 1500, step: 50 },
  threeFingerMove: { label: 'Three fingers: travel', min: 0.01, max: 0.3, step: 0.01 },
  flickVelocity: { label: 'Flick: speed threshold', min: 0.5, max: 5, step: 0.1 },
  flickCooldownMs: { label: 'Flick: cooldown (ms)', min: 100, max: 2000, step: 50 },
  nudgeAmount: { label: 'Nudge amount', min: 0.01, max: 0.08, step: 0.01 },
  nudgeHoldMs: { label: 'Nudge duration (ms)', min: 100, max: 1500, step: 50 },
  doublePinchWindowMs: { label: 'Double pinch window (ms)', min: 150, max: 800, step: 10 },
  doublePinchMaxTapMs: { label: 'Double pinch: max tap length (ms)', min: 80, max: 500, step: 10 },
  dwellMs: { label: 'Dwell click time (ms)', min: 250, max: 2000, step: 50 },
  dwellRadius: { label: 'Dwell radius', min: 0.005, max: 0.1, step: 0.005 },
  palmHoldMs: { label: 'Open palm freeze hold (ms)', min: 300, max: 3000, step: 50 },
  darkThreshold: { label: 'Too-dark warning (0-255)', min: 0, max: 128, step: 1 },
};

export function mergeConfig(overrides: Partial<GestureConfig> | undefined): GestureConfig {
  const out: GestureConfig = { ...DEFAULT_CONFIG };
  if (!overrides) return out;
  for (const k of Object.keys(DEFAULT_CONFIG) as (keyof GestureConfig)[]) {
    const v = overrides[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

// ---------------- gestures and remappable targets ----------------

export const GESTURE_IDS = [
  'pinchVertical',
  'pinchRotate',
  'bothPinchHorizontal',
  'fistHold',
  'threeFingerVertical',
  'pinchFlick',
  'doublePinch',
  'pointDwell',
  'openPalmHold',
] as const;
export type GestureId = (typeof GESTURE_IDS)[number];

export type GestureKind = 'continuous' | 'trigger' | 'switch' | 'flick' | 'system';

export const GESTURE_INFO: Record<GestureId, { label: string; kind: GestureKind }> = {
  pinchVertical: { label: 'Pinch + move up/down', kind: 'continuous' },
  pinchRotate: { label: 'Pinch + rotate wrist', kind: 'continuous' },
  bothPinchHorizontal: { label: 'Both hands pinch + move left/right', kind: 'continuous' },
  fistHold: { label: 'Fist held', kind: 'trigger' },
  threeFingerVertical: { label: 'Three fingers + up/down', kind: 'switch' },
  pinchFlick: { label: 'Pinch + fast flick', kind: 'flick' },
  doublePinch: { label: 'Two quick pinches', kind: 'trigger' },
  pointDwell: { label: 'Index point + dwell', kind: 'system' },
  openPalmHold: { label: 'Open palm held', kind: 'system' },
};

/** Continuous deck controls a continuous gesture can drive. 'crossfader' is global. */
export const CONTINUOUS_TARGETS = [
  'volume',
  'filter',
  'eqLow',
  'eqMid',
  'eqHigh',
  'echo',
  'reverb',
  'tempo',
  'crossfader',
  'none',
] as const;
export type ContinuousTarget = (typeof CONTINUOUS_TARGETS)[number];

export const TRIGGER_TARGETS = [
  'playPause',
  'cue1',
  'cue2',
  'cue3',
  'cue4',
  'tapTempo',
  'toggleKeyLock',
  'killLow',
  'killMid',
  'killHigh',
  'none',
] as const;
export type TriggerTarget = (typeof TRIGGER_TARGETS)[number];

export const SWITCH_TARGETS = ['killLow', 'killMid', 'killHigh', 'none'] as const;
export type SwitchTarget = (typeof SWITCH_TARGETS)[number];

export const FLICK_TARGETS = ['tempoNudge', 'cueNextPrev', 'none'] as const;
export type FlickTarget = (typeof FLICK_TARGETS)[number];

export const SYSTEM_TARGETS = ['default', 'none'] as const;
export type SystemTarget = (typeof SYSTEM_TARGETS)[number];

export type GestureMap = {
  pinchVertical: ContinuousTarget;
  pinchRotate: ContinuousTarget;
  bothPinchHorizontal: ContinuousTarget;
  fistHold: TriggerTarget;
  threeFingerVertical: SwitchTarget;
  pinchFlick: FlickTarget;
  doublePinch: TriggerTarget;
  pointDwell: SystemTarget;
  openPalmHold: SystemTarget;
};

export const DEFAULT_GESTURE_MAP: GestureMap = {
  pinchVertical: 'volume',
  pinchRotate: 'filter',
  bothPinchHorizontal: 'crossfader',
  fistHold: 'playPause',
  threeFingerVertical: 'killLow',
  pinchFlick: 'tempoNudge',
  doublePinch: 'cue1',
  pointDwell: 'default',
  openPalmHold: 'default',
};

export function targetsFor(g: GestureId): readonly string[] {
  switch (GESTURE_INFO[g].kind) {
    case 'continuous':
      return CONTINUOUS_TARGETS;
    case 'trigger':
      return TRIGGER_TARGETS;
    case 'switch':
      return SWITCH_TARGETS;
    case 'flick':
      return FLICK_TARGETS;
    case 'system':
      return SYSTEM_TARGETS;
  }
}

export type GestureEnabled = Record<GestureId, boolean>;
export const DEFAULT_GESTURE_ENABLED: GestureEnabled = Object.fromEntries(
  GESTURE_IDS.map((g) => [g, true]),
) as GestureEnabled;

export interface ReachRange {
  /** Normalized y (0 = top of frame) of the highest comfortable pinch point. */
  yTop: number;
  /** Normalized y of the lowest comfortable pinch point. */
  yBottom: number;
}

export interface Calibration {
  left: ReachRange;
  right: ReachRange;
}

/** Controls whose natural resting value is the centre (0.5); they get centre hysteresis. */
export const CENTRED_TARGETS: readonly ContinuousTarget[] = [
  'filter',
  'eqLow',
  'eqMid',
  'eqHigh',
  'tempo',
];
