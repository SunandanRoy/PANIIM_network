/**
 * Gesture engine: pure TypeScript, no DOM.
 * raw hands -> confidence/edge gating -> side assignment -> mirror to user space ->
 * One Euro filtering (in pixel units) -> pose classification -> clutch state machines ->
 * control events with normalised 0..1 values.
 *
 * Invariants:
 *  - Nothing changes unless a clutch (pinch, or the specific pose for a trigger) is held.
 *  - Tracking loss / hidden tab / freeze end every clutch where it is: values are frozen,
 *    never reset or jumped.
 */
import type { DeckId } from '../shared/protocol';
import {
  CENTRED_TARGETS,
  DEFAULT_CONFIG,
  DEFAULT_GESTURE_ENABLED,
  DEFAULT_GESTURE_MAP,
  type Calibration,
  type ContinuousTarget,
  type GestureConfig,
  type GestureEnabled,
  type GestureId,
  type GestureMap,
  type SwitchTarget,
  type TriggerTarget,
} from './config';
import { classify, features, type HandFeatures, type Pose } from './classifier';
import { OneEuroFilter } from './one-euro';
import {
  FRAME_H,
  FRAME_W,
  angleDiffDeg,
  type FrameInput,
  type Point3,
  type RawHand,
  type Side,
} from './landmarks';

export type ControlEvent =
  | {
      type: 'set';
      gesture: GestureId;
      side: Side | 'both';
      /** null for global controls (crossfader). */
      deck: DeckId | null;
      control: ContinuousTarget | SwitchTarget;
      value: number;
    }
  | {
      type: 'trigger';
      gesture: GestureId;
      side: Side;
      deck: DeckId;
      action: TriggerTarget | 'tempoNudge' | 'cueNext' | 'cuePrev';
      direction?: number;
    }
  | {
      type: 'active';
      gesture: GestureId;
      side: Side | 'both';
      deck: DeckId | null;
      control: string;
    }
  | { type: 'inactive'; side: Side | 'both' }
  | { type: 'cursor'; visible: boolean; x: number; y: number; progress: number }
  | { type: 'click'; x: number; y: number }
  | { type: 'freeze'; frozen: boolean }
  | { type: 'palm'; progress: number };

/** Current control values, read when a clutch engages (relative mapping starts from here). */
export interface ValueSource {
  deckValue(deck: DeckId, control: ContinuousTarget | SwitchTarget): number;
  crossfader(): number;
}

export interface EngineOptions {
  config?: GestureConfig;
  map?: GestureMap;
  enabled?: GestureEnabled;
  handDecks?: { left: DeckId; right: DeckId };
  calibration?: Calibration | null;
  handednessSwap?: boolean;
}

type PinchMode = 'pending' | 'vertical' | 'rotate' | 'consumed';

interface PinchState {
  mode: PinchMode;
  startT: number;
  startPoint: Point3;
  startRoll: number;
  startValue: number;
  target: ContinuousTarget;
  centreLatched: boolean;
  lastValue: number;
  moved: boolean;
  flicked: boolean;
}

interface HandTrack {
  side: Side;
  present: boolean;
  lastSeen: number;
  filters: OneEuroFilter[];
  lm: Point3[];
  /** Features of the filtered landmarks: used for positions and angles (control values). */
  f: HandFeatures | null;
  pose: Pose;
  pinchSeen: number | null;
  pinch: PinchState | null;
  lastPinchEnd: number;
  lastPinchWasTap: boolean;
  history: { t: number; x: number }[];
  lastFlick: number;
  fistStart: number | null;
  fistFired: boolean;
  threeStartY: number | null;
  threeState: number | null;
  palmStart: number | null;
}

export interface HandDebug {
  present: boolean;
  pose: Pose;
  pinchDist: number;
  rollDeg: number;
  mode: PinchMode | 'idle';
  x: number;
  y: number;
}

export interface EngineDebug {
  frozen: boolean;
  paused: boolean;
  crossfader: boolean;
  left: HandDebug;
  right: HandDebug;
  /** Filtered user-space landmarks for drawing. */
  hands: { side: Side; landmarks: Point3[]; pose: Pose }[];
  lastFrameT: number;
}

const newTrack = (side: Side, cfg: GestureConfig): HandTrack => ({
  side,
  present: false,
  lastSeen: -Infinity,
  filters: Array.from(
    { length: 63 },
    () => new OneEuroFilter(cfg.oneEuroMinCutoff, cfg.oneEuroBeta, cfg.oneEuroDCutoff),
  ),
  lm: [],
  f: null,
  pose: 'other',
  pinchSeen: null,
  pinch: null,
  lastPinchEnd: -Infinity,
  lastPinchWasTap: false,
  history: [],
  lastFlick: -Infinity,
  fistStart: null,
  fistFired: false,
  threeStartY: null,
  threeState: null,
  palmStart: null,
});

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

export class GestureEngine {
  private cfg: GestureConfig;
  private map: GestureMap;
  private enabled: GestureEnabled;
  private handDecks: { left: DeckId; right: DeckId };
  private calibration: Calibration | null;
  private swap: boolean;
  private tracks: Record<Side, HandTrack>;
  private frozen = false;
  private palmLatch = false;
  private paused = false;
  private xf: { startMid: number; startValue: number; lastValue: number } | null = null;
  private bothSince: number | null = null;
  private dwell: { x: number; y: number; t: number; clicked: boolean } | null = null;
  private cursorVisible = false;
  private lastT = 0;
  private hands: EngineDebug['hands'] = [];

  constructor(
    private readonly values: ValueSource,
    opts: EngineOptions = {},
  ) {
    this.cfg = opts.config ?? { ...DEFAULT_CONFIG };
    this.map = opts.map ?? { ...DEFAULT_GESTURE_MAP };
    this.enabled = opts.enabled ?? { ...DEFAULT_GESTURE_ENABLED };
    this.handDecks = opts.handDecks ?? { left: 'A', right: 'B' };
    this.calibration = opts.calibration ?? null;
    this.swap = opts.handednessSwap ?? false;
    this.tracks = { left: newTrack('left', this.cfg), right: newTrack('right', this.cfg) };
  }

  configure(opts: EngineOptions): void {
    if (opts.config) {
      this.cfg = opts.config;
      for (const tr of Object.values(this.tracks)) {
        for (const f of tr.filters) {
          f.minCutoff = this.cfg.oneEuroMinCutoff;
          f.beta = this.cfg.oneEuroBeta;
          f.dCutoff = this.cfg.oneEuroDCutoff;
        }
      }
    }
    if (opts.map) this.map = opts.map;
    if (opts.enabled) this.enabled = opts.enabled;
    if (opts.handDecks) this.handDecks = opts.handDecks;
    if (opts.calibration !== undefined) this.calibration = opts.calibration;
    if (opts.handednessSwap !== undefined) this.swap = opts.handednessSwap;
  }

  get isFrozen(): boolean {
    return this.frozen;
  }

  /** Hidden tab: stop reacting and end all clutches (values freeze). */
  setPaused(paused: boolean): ControlEvent[] {
    if (paused === this.paused) return [];
    this.paused = paused;
    return paused ? this.endAll() : [];
  }

  /** Toggle freeze from the UI (mirrors the open-palm gesture). */
  setFrozen(frozen: boolean): ControlEvent[] {
    if (frozen === this.frozen) return [];
    this.frozen = frozen;
    return [...(frozen ? this.endAll() : []), { type: 'freeze', frozen }];
  }

  debug(): EngineDebug {
    const hd = (tr: HandTrack): HandDebug => ({
      present: tr.present,
      pose: tr.pose,
      pinchDist: tr.f?.pinchDist ?? 0,
      rollDeg: tr.f?.rollDeg ?? 0,
      mode: tr.pinch?.mode ?? 'idle',
      x: tr.f?.pinchPoint.x ?? 0,
      y: tr.f?.pinchPoint.y ?? 0,
    });
    return {
      frozen: this.frozen,
      paused: this.paused,
      crossfader: this.xf !== null,
      left: hd(this.tracks.left),
      right: hd(this.tracks.right),
      hands: this.hands,
      lastFrameT: this.lastT,
    };
  }

  /** Assigns raw hands to sides (exposed for calibration's handedness check). */
  assignSides(hands: RawHand[]): { side: Side; hand: RawHand }[] {
    const ok = hands.filter((h) => this.usable(h));
    const labelled = ok.map((h) => {
      let side: Side = h.handedness === 'Left' ? 'left' : 'right';
      if (this.swap) side = side === 'left' ? 'right' : 'left';
      return { side, hand: h };
    });
    if (labelled.length === 2 && labelled[0]?.side === labelled[1]?.side) {
      // Same label twice: disambiguate by position in the mirrored view (user's left is screen-left).
      const ux = (h: RawHand) => 1 - (h.landmarks[0]?.x ?? 0.5);
      labelled.sort((a, b) => ux(a.hand) - ux(b.hand));
      (labelled[0] as { side: Side }).side = 'left';
      (labelled[1] as { side: Side }).side = 'right';
    }
    return labelled.slice(0, 2);
  }

  private usable(h: RawHand): boolean {
    if (h.score < this.cfg.minHandConfidence) return false;
    if (h.landmarks.length < 21) return false;
    const m = this.cfg.edgeMargin;
    return h.landmarks.every((p) => p.x > m && p.x < 1 - m && p.y > m && p.y < 1 - m);
  }

  process(frame: FrameInput): ControlEvent[] {
    const out: ControlEvent[] = [];
    const t = frame.t;
    this.lastT = t;
    if (this.paused) return out;
    const ts = t / 1000;

    const seen = new Set<Side>();
    for (const { side, hand } of this.assignSides(frame.hands)) {
      if (seen.has(side)) continue;
      seen.add(side);
      const tr = this.tracks[side];
      if (!tr.present && t - tr.lastSeen > this.cfg.lostResetMs)
        tr.filters.forEach((f) => f.reset());
      tr.present = true;
      tr.lastSeen = t;
      // Mirror to user space and filter in pixel units (so beta ~0.007 has its usual meaning).
      tr.lm = hand.landmarks.map((p, i) => ({
        x: (tr.filters[i * 3] as OneEuroFilter).filter((1 - p.x) * FRAME_W, ts) / FRAME_W,
        y: (tr.filters[i * 3 + 1] as OneEuroFilter).filter(p.y * FRAME_H, ts) / FRAME_H,
        z: (tr.filters[i * 3 + 2] as OneEuroFilter).filter(p.z * FRAME_W, ts) / FRAME_W,
      }));
      tr.f = features(tr.lm, side, this.cfg);
      // Poses are classified on the raw (mirrored) landmarks: filtering would delay quick
      // pinches/fists by several frames. Pinch hysteresis + a short confirm time debounce them.
      const rawLm = hand.landmarks.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z }));
      const rawF = features(rawLm, side, this.cfg);
      tr.pose = rawF && tr.f ? classify(rawF, tr.pinch !== null, this.cfg) : 'other';
      if (tr.pose === 'pinch') tr.pinchSeen ??= t;
      else tr.pinchSeen = null;
    }
    for (const side of ['left', 'right'] as Side[]) {
      const tr = this.tracks[side];
      if (!seen.has(side) && tr.present) {
        tr.present = false;
        out.push(...this.loseHand(tr));
      }
    }
    this.hands = (['left', 'right'] as Side[])
      .filter((s) => this.tracks[s].present)
      .map((s) => ({ side: s, landmarks: this.tracks[s].lm, pose: this.tracks[s].pose }));

    // ---- global freeze (open palm) ----
    out.push(...this.updatePalm(t));
    if (this.frozen) return out;

    const L = this.tracks.left;
    const R = this.tracks.right;

    // ---- both hands: crossfader ----
    const bothPinch = L.present && R.present && L.pose === 'pinch' && R.pose === 'pinch';
    if (bothPinch && this.enabled.bothPinchHorizontal && this.map.bothPinchHorizontal !== 'none') {
      if (this.bothSince === null) this.bothSince = t;
      // Single-hand pinches pause while both hands pinch (and stay consumed afterwards).
      for (const tr of [L, R]) {
        if (tr.pinch && tr.pinch.mode !== 'consumed') {
          if (tr.pinch.mode === 'vertical' || tr.pinch.mode === 'rotate')
            out.push({ type: 'inactive', side: tr.side });
          tr.pinch.mode = 'consumed';
        }
      }
      const midX = ((L.f?.pinchPoint.x ?? 0) + (R.f?.pinchPoint.x ?? 0)) / 2;
      if (!this.xf && t - this.bothSince >= this.cfg.bothPinchEngageMs) {
        const target = this.map.bothPinchHorizontal;
        const start =
          target === 'crossfader'
            ? this.values.crossfader()
            : this.values.deckValue(this.handDecks.left, target);
        this.xf = { startMid: midX, startValue: start, lastValue: start };
        out.push({
          type: 'active',
          gesture: 'bothPinchHorizontal',
          side: 'both',
          deck: null,
          control: target,
        });
      }
      if (this.xf) {
        const v = clamp01(this.xf.startValue + (midX - this.xf.startMid) * this.cfg.crossfaderGain);
        if (Math.abs(v - this.xf.lastValue) > 1e-3) {
          this.xf.lastValue = v;
          const target = this.map.bothPinchHorizontal;
          out.push({
            type: 'set',
            gesture: 'bothPinchHorizontal',
            side: 'both',
            deck: target === 'crossfader' ? null : this.handDecks.left,
            control: target,
            value: v,
          });
        }
      }
    } else {
      if (this.xf) out.push({ type: 'inactive', side: 'both' });
      this.xf = null;
      this.bothSince = null;
    }

    // ---- per hand ----
    for (const tr of [L, R]) {
      if (!tr.present || !tr.f) continue;
      out.push(...this.updatePinch(tr, t, bothPinch));
      out.push(...this.updateFist(tr, t));
      out.push(...this.updateThree(tr));
    }
    out.push(...this.updateCursor(t));
    return out;
  }

  // ---------------- open palm freeze ----------------

  private updatePalm(t: number): ControlEvent[] {
    const out: ControlEvent[] = [];
    if (!this.enabled.openPalmHold || this.map.openPalmHold === 'none') return out;
    const palmTrack = [this.tracks.left, this.tracks.right].find(
      (tr) => tr.present && tr.pose === 'openPalm',
    );
    if (!palmTrack) {
      for (const tr of [this.tracks.left, this.tracks.right]) {
        if (tr.palmStart !== null) out.push({ type: 'palm', progress: 0 });
        tr.palmStart = null;
      }
      this.palmLatch = false;
      return out;
    }
    if (palmTrack.palmStart === null) palmTrack.palmStart = t;
    if (this.palmLatch) return out;
    const progress = Math.min(1, (t - palmTrack.palmStart) / this.cfg.palmHoldMs);
    out.push({ type: 'palm', progress });
    if (progress >= 1) {
      this.palmLatch = true; // must lower the palm before toggling again
      out.push(...this.setFrozen(!this.frozen));
    }
    return out;
  }

  // ---------------- pinch clutch (single hand) ----------------

  private deckFor(side: Side): DeckId {
    return this.handDecks[side];
  }

  private updatePinch(tr: HandTrack, t: number, bothPinch: boolean): ControlEvent[] {
    const out: ControlEvent[] = [];
    const f = tr.f as HandFeatures;
    const deck = this.deckFor(tr.side);
    const pinching =
      tr.pose === 'pinch' &&
      (tr.pinch !== null || t - (tr.pinchSeen ?? t) >= this.cfg.pinchConfirmMs);

    if (!pinching) {
      if (tr.pinch) out.push(...this.releasePinch(tr, t));
      tr.history = [];
      return out;
    }

    // velocity history for flicks
    tr.history.push({ t, x: f.wrist.x });
    while (tr.history.length > 1 && t - (tr.history[0]?.t ?? t) > 120) tr.history.shift();

    if (!tr.pinch) {
      // pinch start
      const isDouble =
        this.enabled.doublePinch &&
        this.map.doublePinch !== 'none' &&
        tr.lastPinchWasTap &&
        t - tr.lastPinchEnd <= this.cfg.doublePinchWindowMs;
      tr.pinch = {
        mode: isDouble ? 'consumed' : 'pending',
        startT: t,
        startPoint: { ...f.wrist },
        startRoll: f.rollDeg,
        startValue: 0,
        target: 'none',
        centreLatched: false,
        lastValue: 0,
        moved: false,
        flicked: false,
      };
      tr.lastPinchWasTap = false;
      if (isDouble) {
        out.push({
          type: 'trigger',
          gesture: 'doublePinch',
          side: tr.side,
          deck,
          action: this.map.doublePinch,
        });
      }
      return out;
    }

    const p = tr.pinch;
    if (bothPinch || p.mode === 'consumed') return out;

    // flick (velocity, not position)
    if (this.enabled.pinchFlick && this.map.pinchFlick !== 'none' && tr.history.length >= 2) {
      const first = tr.history[0] as { t: number; x: number };
      const last = tr.history[tr.history.length - 1] as { t: number; x: number };
      const dt = (last.t - first.t) / 1000;
      const other = this.tracks[tr.side === 'left' ? 'right' : 'left'];
      if (dt > 0.03 && other.pose !== 'pinch') {
        const vx = (last.x - first.x) / dt;
        if (Math.abs(vx) > this.cfg.flickVelocity && t - tr.lastFlick > this.cfg.flickCooldownMs) {
          tr.lastFlick = t;
          p.flicked = true;
          const dir = Math.sign(vx);
          const action =
            this.map.pinchFlick === 'tempoNudge' ? 'tempoNudge' : dir > 0 ? 'cueNext' : 'cuePrev';
          out.push({
            type: 'trigger',
            gesture: 'pinchFlick',
            side: tr.side,
            deck,
            action,
            direction: dir,
          });
          if (p.mode === 'pending') p.mode = 'consumed';
          return out;
        }
      }
    }

    // Movement is measured at the wrist: the pinch point itself shifts as the fingers settle.
    const dy = f.wrist.y - p.startPoint.y;
    const dx = f.wrist.x - p.startPoint.x;
    const dRoll = angleDiffDeg(f.rollDeg, p.startRoll);
    if (Math.hypot(dx, dy) > 0.01 || Math.abs(dRoll) > 4) p.moved = true;

    if (p.mode === 'pending') {
      const vOk = this.enabled.pinchVertical && this.map.pinchVertical !== 'none';
      const rOk = this.enabled.pinchRotate && this.map.pinchRotate !== 'none';
      if (vOk && Math.abs(dy) > this.cfg.axisLockMove && Math.abs(dy) > Math.abs(dx)) {
        p.mode = 'vertical';
        p.target = this.map.pinchVertical;
      } else if (rOk && Math.abs(dRoll) > this.cfg.axisLockAngleDeg) {
        p.mode = 'rotate';
        p.target = this.map.pinchRotate;
      } else {
        return out;
      }
      p.startValue = this.readValue(deck, p.target);
      p.lastValue = p.startValue;
      p.centreLatched = this.isCentred(p.target) && Math.abs(p.startValue - 0.5) < 1e-3;
      out.push({
        type: 'active',
        gesture: p.mode === 'vertical' ? 'pinchVertical' : 'pinchRotate',
        side: tr.side,
        deck: p.target === 'crossfader' ? null : deck,
        control: p.target,
      });
    }

    let delta: number;
    let hystUnits: number;
    if (p.mode === 'vertical') {
      const cal = this.calibration?.[tr.side];
      const reach = cal ? Math.max(0.05, cal.yBottom - cal.yTop) : this.cfg.defaultReach;
      const raw = -dy / reach; // up = increase
      const dz = this.cfg.volumeDeadZone;
      delta = Math.abs(raw) <= dz ? 0 : raw - Math.sign(raw) * dz;
      hystUnits = 0.04;
    } else {
      delta = dRoll / (2 * this.cfg.rotateHalfRangeDeg);
      hystUnits = this.cfg.centreHysteresisDeg / (2 * this.cfg.rotateHalfRangeDeg);
    }

    let value = clamp01(p.startValue + delta);
    if (this.isCentred(p.target)) {
      if (p.centreLatched) {
        if (Math.abs(p.startValue + delta - 0.5) > hystUnits) {
          // Leave the centre: re-anchor so the value continues smoothly from 0.5.
          p.centreLatched = false;
          const sign = Math.sign(p.startValue + delta - 0.5);
          p.startValue = 0.5 + sign * 1e-3 - delta;
          value = clamp01(p.startValue + delta);
        } else {
          value = 0.5;
        }
      } else if (Math.sign(value - 0.5) !== Math.sign(p.lastValue - 0.5) && p.lastValue !== 0.5) {
        // Crossing the centre: snap to centre and latch.
        p.centreLatched = true;
        p.startValue = 0.5 - delta;
        value = 0.5;
      }
    }
    if (Math.abs(value - p.lastValue) > 1e-4) {
      p.lastValue = value;
      out.push({
        type: 'set',
        gesture: p.mode === 'vertical' ? 'pinchVertical' : 'pinchRotate',
        side: tr.side,
        deck: p.target === 'crossfader' ? null : deck,
        control: p.target,
        value,
      });
    }
    return out;
  }

  private releasePinch(tr: HandTrack, t: number): ControlEvent[] {
    const p = tr.pinch;
    tr.pinch = null;
    if (!p) return [];
    tr.lastPinchEnd = t;
    tr.lastPinchWasTap =
      p.mode === 'pending' &&
      !p.moved &&
      !p.flicked &&
      t - p.startT <= this.cfg.doublePinchMaxTapMs;
    return p.mode === 'vertical' || p.mode === 'rotate'
      ? [{ type: 'inactive', side: tr.side }]
      : [];
  }

  private readValue(deck: DeckId, target: ContinuousTarget): number {
    if (target === 'crossfader') return this.values.crossfader();
    if (target === 'none') return 0;
    return this.values.deckValue(deck, target);
  }

  private isCentred(target: ContinuousTarget): boolean {
    return CENTRED_TARGETS.includes(target);
  }

  // ---------------- fist hold ----------------

  private updateFist(tr: HandTrack, t: number): ControlEvent[] {
    if (!this.enabled.fistHold || this.map.fistHold === 'none') return [];
    if (tr.pose !== 'fist') {
      tr.fistStart = null;
      tr.fistFired = false;
      return [];
    }
    if (tr.fistStart === null) tr.fistStart = t;
    if (!tr.fistFired && t - tr.fistStart >= this.cfg.fistHoldMs) {
      tr.fistFired = true;
      return [
        {
          type: 'trigger',
          gesture: 'fistHold',
          side: tr.side,
          deck: this.deckFor(tr.side),
          action: this.map.fistHold,
        },
      ];
    }
    return [];
  }

  // ---------------- three fingers: kill switch ----------------

  private updateThree(tr: HandTrack): ControlEvent[] {
    const target = this.map.threeFingerVertical;
    if (!this.enabled.threeFingerVertical || target === 'none') return [];
    const f = tr.f as HandFeatures;
    if (tr.pose !== 'three') {
      tr.threeStartY = null;
      tr.threeState = null;
      return [];
    }
    const y = f.indexTip.y;
    if (tr.threeStartY === null) {
      tr.threeStartY = y;
      return [];
    }
    const d = y - tr.threeStartY;
    let next: number | null = null;
    if (d > this.cfg.threeFingerMove)
      next = 1; // below start point = kill
    else if (d < -this.cfg.threeFingerMove) next = 0; // above = full
    if (next === null || next === tr.threeState) return [];
    tr.threeState = next;
    tr.threeStartY = y; // re-anchor so the opposite move snaps back
    const deck = this.deckFor(tr.side);
    return [
      { type: 'active', gesture: 'threeFingerVertical', side: tr.side, deck, control: target },
      {
        type: 'set',
        gesture: 'threeFingerVertical',
        side: tr.side,
        deck,
        control: target,
        value: next,
      },
    ];
  }

  // ---------------- point + dwell cursor ----------------

  private updateCursor(t: number): ControlEvent[] {
    if (!this.enabled.pointDwell || this.map.pointDwell === 'none') return this.hideCursor();
    const tr = [this.tracks.right, this.tracks.left].find(
      (h) => h.present && h.pose === 'point' && h.f,
    );
    if (!tr || !tr.f) return this.hideCursor();
    const { x, y } = tr.f.indexTip;
    this.cursorVisible = true;
    const d = this.dwell;
    if (!d || Math.hypot(x - d.x, y - d.y) > this.cfg.dwellRadius) {
      this.dwell = { x, y, t, clicked: false };
      return [{ type: 'cursor', visible: true, x, y, progress: 0 }];
    }
    if (d.clicked) return [{ type: 'cursor', visible: true, x, y, progress: 0 }];
    const progress = Math.min(1, (t - d.t) / this.cfg.dwellMs);
    const out: ControlEvent[] = [{ type: 'cursor', visible: true, x, y, progress }];
    if (progress >= 1) {
      d.clicked = true; // move out of the radius to click again
      out.push({ type: 'click', x: d.x, y: d.y });
    }
    return out;
  }

  private hideCursor(): ControlEvent[] {
    this.dwell = null;
    if (!this.cursorVisible) return [];
    this.cursorVisible = false;
    return [{ type: 'cursor', visible: false, x: 0, y: 0, progress: 0 }];
  }

  // ---------------- loss / reset ----------------

  private loseHand(tr: HandTrack): ControlEvent[] {
    const out: ControlEvent[] = [];
    if (tr.pinch) {
      const wasActive = tr.pinch.mode === 'vertical' || tr.pinch.mode === 'rotate';
      tr.pinch = null; // value stays where it is (commit)
      tr.lastPinchWasTap = false;
      if (wasActive) out.push({ type: 'inactive', side: tr.side });
    }
    if (this.xf) {
      this.xf = null;
      this.bothSince = null;
      out.push({ type: 'inactive', side: 'both' });
    }
    tr.fistStart = null;
    tr.fistFired = false;
    tr.threeStartY = null;
    tr.threeState = null;
    tr.palmStart = null;
    tr.history = [];
    tr.f = null;
    tr.pose = 'other';
    tr.pinchSeen = null;
    return out;
  }

  private endAll(): ControlEvent[] {
    const out: ControlEvent[] = [];
    for (const tr of [this.tracks.left, this.tracks.right]) {
      if (tr.pinch && (tr.pinch.mode === 'vertical' || tr.pinch.mode === 'rotate')) {
        out.push({ type: 'inactive', side: tr.side });
      }
      // Keep the pinch but consume it, so resuming mid-pinch never jumps a value.
      if (tr.pinch) tr.pinch.mode = 'consumed';
      tr.fistStart = null;
      tr.threeStartY = null;
    }
    if (this.xf) out.push({ type: 'inactive', side: 'both' });
    this.xf = null;
    this.bothSince = null;
    out.push(...this.hideCursor());
    return out;
  }
}
