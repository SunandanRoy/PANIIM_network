import { describe, expect, it } from 'vitest';
import { classify, features } from '../src/gesture/classifier';
import { DEFAULT_CONFIG } from '../src/gesture/config';
import type { Side } from '../src/gesture/landmarks';
import { loadFixture } from './helpers';

/** Classify the middle frame of each 300 ms block of the pose gallery fixture (no filtering). */
function gallery() {
  const fx = loadFixture('pose_gallery');
  const per = Math.round((300 * fx.fps) / 1000);
  const out: string[] = [];
  for (let i = 0; i * per < fx.frames.length; i++) {
    const fr = fx.frames[i * per + Math.floor(per / 2)];
    const h = fr?.hands[0];
    if (!h) continue;
    const side: Side = h.handedness === 'Left' ? 'left' : 'right';
    const lm = h.landmarks.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z }));
    const f = features(lm, side, DEFAULT_CONFIG);
    if (!f) throw new Error('no features');
    out.push(classify(f, false, DEFAULT_CONFIG));
  }
  return out;
}

describe('pose classifier', () => {
  it('recognises every pose in the gallery, for both hands', () => {
    expect(gallery()).toEqual([
      'openPalm', // right open (palm facing)
      'other', // relaxed, thumb tucked
      'pinch',
      'pinch', // pinch with other fingers closed is still a pinch, not a fist
      'fist',
      'three',
      'point',
      'openPalm', // left
      'pinch',
      'fist',
      'three',
      'point',
      'other', // back of the hand towards the camera is not "palm facing"
    ]);
  });

  it('applies pinch hysteresis', () => {
    const fx = loadFixture('pose_gallery');
    const h = fx.frames[14]?.hands[0]; // pinch block
    if (!h) throw new Error('fixture');
    const lm = h.landmarks.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z }));
    const f = features(lm, 'right', DEFAULT_CONFIG);
    if (!f) throw new Error('features');
    const between = { ...f, pinchDist: (DEFAULT_CONFIG.pinchOn + DEFAULT_CONFIG.pinchOff) / 2 };
    expect(classify(between, false, DEFAULT_CONFIG)).not.toBe('pinch');
    expect(classify(between, true, DEFAULT_CONFIG)).toBe('pinch');
  });

  it('measures wrist roll from the index-MCP -> pinky-MCP vector', () => {
    const fx = loadFixture('pinch_rotate_filter');
    const toF = (i: number) => {
      const h = fx.frames[i]?.hands[0];
      if (!h) throw new Error('fixture');
      return features(
        h.landmarks.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z })),
        'left',
        DEFAULT_CONFIG,
      );
    };
    const start = toF(10)?.rollDeg ?? 0;
    const atTop = toF(40)?.rollDeg ?? 0; // after +40 deg roll
    let d = atTop - start;
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    expect(d).toBeGreaterThan(36);
    expect(d).toBeLessThan(44);
  });
});
