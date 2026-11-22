import { describe, expect, it } from 'vitest';
import { OneEuroFilter } from '../src/gesture/one-euro';
import { mulberry32 } from '../src/audio/impulse';

describe('OneEuroFilter', () => {
  it('passes the first sample through and holds a constant', () => {
    const f = new OneEuroFilter();
    expect(f.filter(5, 0)).toBe(5);
    for (let i = 1; i < 50; i++) expect(f.filter(5, i / 30)).toBeCloseTo(5, 10);
  });

  it('reduces jitter on a stationary noisy signal', () => {
    const f = new OneEuroFilter(1.0, 0.007);
    const rnd = mulberry32(42);
    let rawVar = 0;
    let outVar = 0;
    for (let i = 0; i < 300; i++) {
      const n = (rnd() - 0.5) * 10; // +/-5 px
      const y = f.filter(320 + n, i / 30);
      if (i > 30) {
        rawVar += n * n;
        outVar += (y - 320) ** 2;
      }
    }
    expect(outVar).toBeLessThan(rawVar * 0.25);
  });

  it('lags less on fast motion than on slow motion (adaptive cutoff)', () => {
    const lagAt = (speedPxPerS: number) => {
      const f = new OneEuroFilter(1.0, 0.007);
      let y = 0;
      for (let i = 0; i <= 30; i++) y = f.filter(speedPxPerS * (i / 30), i / 30);
      return (speedPxPerS - y) / speedPxPerS; // relative lag after 1 s
    };
    expect(lagAt(1500)).toBeLessThan(lagAt(30));
  });

  it('ignores duplicate timestamps and resets cleanly', () => {
    const f = new OneEuroFilter();
    f.filter(1, 0);
    expect(f.filter(100, 0)).toBe(1);
    f.reset();
    expect(f.value).toBeNull();
    expect(f.filter(7, 1)).toBe(7);
  });
});
