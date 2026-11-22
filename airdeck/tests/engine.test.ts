import { describe, expect, it } from 'vitest';
import { FakeMixer, run } from './helpers';
import {
  DEFAULT_CONFIG,
  DEFAULT_GESTURE_ENABLED,
  DEFAULT_GESTURE_MAP,
} from '../src/gesture/config';
import { GestureEngine } from '../src/gesture/engine';

const sets = (events: ReturnType<typeof run>['events'], control?: string) =>
  events.filter((e) => e.type === 'set' && (!control || e.control === control)) as Extract<
    (typeof events)[number],
    { type: 'set' }
  >[];
const triggers = (events: ReturnType<typeof run>['events']) =>
  events.filter((e) => e.type === 'trigger') as Extract<
    (typeof events)[number],
    { type: 'trigger' }
  >[];

describe('pinch + vertical -> deck volume', () => {
  it('raises the right-hand deck (B) volume relative to the pinch start, scaled by reach', () => {
    const m = new FakeMixer({ 'B.volume': 0.3 });
    const { events } = run('pinch_volume_up', m);
    const vol = sets(events, 'volume');
    expect(vol.length).toBeGreaterThan(5);
    expect(vol.every((e) => e.deck === 'B' && e.side === 'right')).toBe(true);
    // moved up 0.25 with default reach 0.5 => +0.5, minus the 2% dead zone
    expect(m.values['B.volume']).toBeGreaterThan(0.75);
    expect(m.values['B.volume']).toBeLessThan(0.81);
    // values only increase and never jump
    for (let i = 1; i < vol.length; i++) {
      expect((vol[i]?.value ?? 0) - (vol[i - 1]?.value ?? 0)).toBeGreaterThanOrEqual(-0.005); // tracker jitter only
      expect(Math.abs((vol[i]?.value ?? 0) - (vol[i - 1]?.value ?? 0))).toBeLessThan(0.1);
    }
    expect(events.some((e) => e.type === 'active' && e.control === 'volume')).toBe(true);
    expect(events.some((e) => e.type === 'inactive' && e.side === 'right')).toBe(true);
  });

  it('release freezes: moving the open hand afterwards changes nothing', () => {
    const { events } = run('pinch_volume_up');
    const inactive = events.find((e) => e.type === 'inactive');
    expect(inactive).toBeDefined();
    expect(sets(events).filter((e) => e.t > (inactive?.t ?? 0))).toHaveLength(0);
  });

  it('uses the calibrated reach', () => {
    const m = new FakeMixer({ 'B.volume': 0.2 });
    run('pinch_volume_up', m, {
      calibration: { left: { yTop: 0.2, yBottom: 0.95 }, right: { yTop: 0.45, yBottom: 0.7 } },
    });
    // reach 0.25: moving up 0.25 maps to the full range => clamps at 1
    expect(m.values['B.volume']).toBe(1);
  });

  it('respects the 2% dead zone (tiny wobble changes nothing)', () => {
    const { events } = run('pinch_dead_zone');
    expect(sets(events)).toHaveLength(0);
  });
});

describe('pinch + rotate -> filter', () => {
  it('sweeps the left-hand deck (A) filter with centre hysteresis', () => {
    const m = new FakeMixer({ 'A.filter': 0.5 });
    const { events } = run('pinch_rotate_filter', m);
    const f = sets(events, 'filter');
    expect(f.length).toBeGreaterThan(5);
    expect(f.every((e) => e.deck === 'A')).toBe(true);
    const max = Math.max(...f.map((e) => e.value));
    // The knob stays at centre until the rotation axis locks (12 deg, which also exceeds the 8 deg
    // centre hysteresis), then follows: +40 deg => about 0.5 + 28/120 = 0.73
    expect(max).toBeGreaterThan(0.7);
    expect(max).toBeLessThan(0.77);
    // coming back across the centre it snaps to exactly 0.5 first
    const idxMax = f.findIndex((e) => e.value === max);
    expect(f.slice(idxMax).some((e) => e.value === 0.5)).toBe(true);
    // and ends on the lowpass side (relative mapping, 8 deg held at centre on the way through)
    const last = f[f.length - 1]?.value ?? 0;
    expect(last).toBeLessThan(0.3);
    expect(last).toBeGreaterThan(0.15);
    // while latched at centre the value is held for several frames
    expect(f.filter((e) => e.value === 0.5).length).toBeGreaterThanOrEqual(1);
  });
});

describe('both hands -> crossfader', () => {
  it('engages only after both pinches are held 150 ms, then follows the midpoint', () => {
    const m = new FakeMixer();
    const { events } = run('both_pinch_crossfader', m);
    const active = events.find((e) => e.type === 'active' && e.control === 'crossfader');
    expect(active).toBeDefined();
    const firstPinchT = 1000 + 300; // relaxed block length
    expect((active?.t ?? 0) - firstPinchT).toBeGreaterThanOrEqual(150);
    // moved 0.15 with sensitivity 1.6 => +0.24
    expect(m.xf).toBeGreaterThan(0.7);
    expect(m.xf).toBeLessThan(0.77);
    // no single-hand volume/filter changes while both hands pinch
    expect(sets(events).filter((e) => e.control !== 'crossfader')).toHaveLength(0);
  });

  it('does not engage for a brief 100 ms double pinch', () => {
    const { events } = run('both_pinch_brief');
    expect(events.some((e) => e.type === 'active' && e.control === 'crossfader')).toBe(false);
  });
});

describe('fist hold -> play/pause', () => {
  it('toggles once for a 600 ms fist and ignores a quick 200 ms fist', () => {
    const { events } = run('fist_hold');
    const t = triggers(events);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ action: 'playPause', deck: 'B', gesture: 'fistHold' });
  });
});

describe('three fingers -> low kill', () => {
  it('snaps to kill when moved down and restores when moved up', () => {
    const { events } = run('three_finger_kill');
    const k = sets(events, 'killLow');
    expect(k.map((e) => e.value)).toEqual([1, 0]);
    expect(k.every((e) => e.deck === 'A')).toBe(true);
  });
});

describe('pinch + flick -> tempo nudge', () => {
  it('fires one nudge in the flick direction', () => {
    const { events } = run('pinch_flick');
    const t = triggers(events);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ action: 'tempoNudge', direction: 1, deck: 'B' });
  });
  it('is velocity based: a slow drag over the same distance never nudges', () => {
    expect(triggers(run('slow_pinch_drag').events)).toHaveLength(0);
  });
});

describe('double pinch -> hot cue 1', () => {
  it('fires for two pinches within 350 ms', () => {
    const t = triggers(run('double_pinch').events);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ action: 'cue1', gesture: 'doublePinch', deck: 'B' });
  });
  it('does not fire when the pinches are far apart', () => {
    expect(triggers(run('slow_double_pinch').events)).toHaveLength(0);
  });
});

describe('point + dwell -> click', () => {
  it('shows a cursor with growing progress and clicks exactly once per dwell', () => {
    const { events } = run('point_dwell');
    const clicks = events.filter((e) => e.type === 'click');
    expect(clicks).toHaveLength(1);
    const cursor = events.filter((e) => e.type === 'cursor' && e.visible);
    expect(cursor.length).toBeGreaterThan(10);
    const firstClick = clicks[0]?.t ?? 0;
    const firstCursor = cursor[0]?.t ?? 0;
    expect(firstClick - firstCursor).toBeGreaterThanOrEqual(600);
    expect(events.some((e) => e.type === 'cursor' && !e.visible)).toBe(true);
  });
});

describe('open palm -> global freeze', () => {
  it('locks all gesture input until the palm is shown again', () => {
    const m = new FakeMixer({ 'B.volume': 0.5 });
    const { events } = run('open_palm_freeze', m);
    const freezes = events.filter((e) => e.type === 'freeze');
    expect(freezes.map((e) => (e.type === 'freeze' ? e.frozen : null))).toEqual([true, false]);
    const [on, off] = freezes;
    const during = sets(events).filter((e) => e.t > (on?.t ?? 0) && e.t < (off?.t ?? 0));
    expect(during).toHaveLength(0);
    const after = sets(events).filter((e) => e.t > (off?.t ?? 0));
    expect(after.length).toBeGreaterThan(0);
    // moved down after unfreezing => volume decreased from 0.5
    expect(m.values['B.volume']).toBeLessThan(0.3);
  });

  it('does not freeze when the back of the hand faces the camera', () => {
    expect(run('back_of_hand').events.some((e) => e.type === 'freeze')).toBe(false);
  });
});

describe('tracking loss', () => {
  it('freezes the value where it was; a pinch that reappears does not resume', () => {
    const m = new FakeMixer({ 'B.volume': 0.4 });
    const { events } = run('tracking_loss', m);
    const vol = sets(events, 'volume');
    expect(vol.length).toBeGreaterThan(0);
    const lossT = 1000 + 300 + 200 + 300;
    const beforeLoss = vol.filter((e) => e.t < lossT);
    const lastBefore = beforeLoss[beforeLoss.length - 1]?.value ?? 0;
    // never jumps to 0 or resets
    expect(vol.every((e) => e.value > 0.39)).toBe(true);
    expect(events.some((e) => e.type === 'inactive' && e.side === 'right')).toBe(true);
    // the re-appearing hand starts a NEW pinch from its own start point (relative), so no jump:
    const after = vol.filter((e) => e.t >= lossT);
    if (after.length) expect(Math.abs((after[0]?.value ?? 0) - lastBefore)).toBeLessThan(0.1);
  });
});

describe('gating', () => {
  it('ignores low-confidence hands and hands touching the frame edge', () => {
    const { events, engine } = run('gating');
    expect(events.filter((e) => e.type !== 'cursor')).toHaveLength(0);
    expect(engine.debug().right.present).toBe(false);
  });
});

describe('configuration', () => {
  it('disabled gestures do nothing', () => {
    const { events } = run('fist_hold', new FakeMixer(), {
      enabled: { ...DEFAULT_GESTURE_ENABLED, fistHold: false },
    });
    expect(triggers(events)).toHaveLength(0);
  });

  it('remaps a gesture to another control', () => {
    const m = new FakeMixer({ 'B.eqHigh': 0.5 });
    const { events } = run('pinch_volume_up', m, {
      map: { ...DEFAULT_GESTURE_MAP, pinchVertical: 'eqHigh' },
    });
    expect(sets(events, 'volume')).toHaveLength(0);
    expect(m.values['B.eqHigh']).toBeGreaterThan(0.9);
  });

  it('maps hands to other decks', () => {
    const { events } = run('fist_hold', new FakeMixer(), { handDecks: { left: 'C', right: 'D' } });
    expect(triggers(events)[0]?.deck).toBe('D');
  });

  it('handedness swap moves the right hand to the left deck', () => {
    const m = new FakeMixer({ 'A.volume': 0.3, 'B.volume': 0.3 });
    run('pinch_volume_up', m, { handednessSwap: true });
    expect(m.values['B.volume']).toBe(0.3);
    expect(m.values['A.volume']).toBeGreaterThan(0.7);
  });

  it('thresholds are configurable (a longer fist hold ignores the 600 ms fist)', () => {
    const { events } = run('fist_hold', new FakeMixer(), {
      config: { ...DEFAULT_CONFIG, fistHoldMs: 900 },
    });
    expect(triggers(events)).toHaveLength(0);
  });

  it('pausing (hidden tab) ends clutches without changing values', () => {
    const m = new FakeMixer({ 'B.volume': 0.3 });
    const engine = new GestureEngine(m);
    const ev = engine.setPaused(true);
    expect(ev.filter((e) => e.type === 'set')).toHaveLength(0);
    expect(engine.process({ t: 0, hands: [] })).toHaveLength(0);
  });
});
