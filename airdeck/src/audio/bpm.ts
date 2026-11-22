/**
 * Approximate live BPM estimation: onset-strength envelope (spectral-flux-like log-energy
 * differences on a full-band and a kick-emphasised low band) + autocorrelation over a rolling
 * ~10 s window, with a mild log-Gaussian tempo prior around 120 BPM to resolve octave errors.
 * Pure TypeScript; fed with raw samples read from an AnalyserNode.
 */

export interface BpmEstimate {
  bpm: number;
  /** 0..1 */
  confidence: number;
}

export interface BpmOptions {
  envelopeRate?: number; // frames per second
  windowSeconds?: number;
  minBpm?: number;
  maxBpm?: number;
  minSeconds?: number;
}

export class BpmEstimator {
  private readonly fps: number;
  private readonly capacity: number;
  private readonly minBpm: number;
  private readonly maxBpm: number;
  private readonly minFrames: number;
  private env: Float32Array;
  private writeIdx = 0;
  private filled = 0;
  private frameSize = 0;
  private sampleRate = 0;
  private acc = 0;
  private accLow = 0;
  private accN = 0;
  private lp = 0;
  private lpCoef = 0;
  private prevLog = 0;
  private prevLogLow = 0;
  private history: number[] = [];

  constructor(opts: BpmOptions = {}) {
    this.fps = opts.envelopeRate ?? 100;
    this.capacity = Math.round((opts.windowSeconds ?? 10) * this.fps);
    this.minBpm = opts.minBpm ?? 70;
    this.maxBpm = opts.maxBpm ?? 180;
    this.minFrames = Math.round((opts.minSeconds ?? 4) * this.fps);
    this.env = new Float32Array(this.capacity);
  }

  reset(): void {
    this.env.fill(0);
    this.writeIdx = 0;
    this.filled = 0;
    this.acc = this.accLow = this.accN = 0;
    this.lp = 0;
    this.prevLog = this.prevLogLow = 0;
    this.history = [];
  }

  get secondsBuffered(): number {
    return this.filled / this.fps;
  }

  push(samples: Float32Array, sampleRate: number): void {
    if (sampleRate !== this.sampleRate) {
      this.sampleRate = sampleRate;
      this.frameSize = Math.max(1, Math.round(sampleRate / this.fps));
      // one-pole lowpass at ~150 Hz for kick emphasis
      this.lpCoef = 1 - Math.exp((-2 * Math.PI * 150) / sampleRate);
    }
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i] ?? 0;
      this.lp += this.lpCoef * (s - this.lp);
      this.acc += s * s;
      this.accLow += this.lp * this.lp;
      this.accN++;
      if (this.accN >= this.frameSize) {
        const e = this.acc / this.accN;
        const el = this.accLow / this.accN;
        const l = Math.log10(e + 1e-7);
        const ll = Math.log10(el + 1e-7);
        const onset = Math.max(0, l - this.prevLog) + Math.max(0, ll - this.prevLogLow);
        this.prevLog = l;
        this.prevLogLow = ll;
        this.env[this.writeIdx] = onset;
        this.writeIdx = (this.writeIdx + 1) % this.capacity;
        if (this.filled < this.capacity) this.filled++;
        this.acc = this.accLow = this.accN = 0;
      }
    }
  }

  /** Returns null until enough audio is buffered or when no periodicity is found. */
  estimate(): BpmEstimate | null {
    const n = this.filled;
    if (n < this.minFrames) return null;
    // Linearize ring buffer, remove mean.
    const x = new Float32Array(n);
    const start = (this.writeIdx - n + this.capacity) % this.capacity;
    let mean = 0;
    for (let i = 0; i < n; i++) {
      const v = this.env[(start + i) % this.capacity] ?? 0;
      x[i] = v;
      mean += v;
    }
    // Smooth twice with a [1 2 1]/4 kernel so fractional-frame periods don't split across lags.
    for (let pass = 0; pass < 2; pass++) {
      let prev = x[0] ?? 0;
      for (let i = 1; i < n - 1; i++) {
        const cur = x[i] ?? 0;
        x[i] = 0.25 * prev + 0.5 * cur + 0.25 * (x[i + 1] ?? 0);
        prev = cur;
      }
    }
    mean /= n;
    let r0 = 0;
    for (let i = 0; i < n; i++) {
      const v = (x[i] ?? 0) - mean;
      x[i] = v;
      r0 += v * v;
    }
    if (r0 < 1e-9) return null;

    const minLag = Math.floor((60 * this.fps) / (this.maxBpm * 1.0));
    const maxLag = Math.ceil((60 * this.fps) / (this.minBpm / 2)); // allow half-tempo lags for harmonics
    const ac = new Float32Array(maxLag * 2 + 2);
    const acAt = (lag: number): number => {
      if (lag >= n) return 0;
      let s = 0;
      for (let i = 0; i + lag < n; i++) s += (x[i] ?? 0) * (x[i + lag] ?? 0);
      return s / (r0 * ((n - lag) / n));
    };
    const top = Math.min(ac.length - 1, n - 1);
    for (let lag = minLag; lag <= top; lag++) ac[lag] = acAt(lag);

    const minLagT = Math.floor((60 * this.fps) / this.maxBpm);
    const maxLagT = Math.ceil((60 * this.fps) / this.minBpm);
    let best = -Infinity;
    let bestLag = -1;
    const scores: number[] = [];
    for (let lag = minLagT; lag <= maxLagT; lag++) {
      const r = ac[lag] ?? 0;
      const r2 = 2 * lag <= top ? (ac[2 * lag] ?? 0) : 0;
      const bpm = (60 * this.fps) / lag;
      const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2));
      const score = (r + 0.5 * r2) * (0.6 + 0.4 * prior);
      scores.push(score);
      if (score > best) {
        best = score;
        bestLag = lag;
      }
    }
    if (bestLag < 0 || best <= 0) return null;
    // Octave check: if half the lag (double tempo) is in range and nearly as periodic, prefer it.
    const half = Math.round(bestLag / 2);
    if (half >= minLagT) {
      const rHalf = Math.max(ac[half - 1] ?? 0, ac[half] ?? 0, ac[half + 1] ?? 0);
      if (rHalf >= 0.8 * (ac[bestLag] ?? 0)) {
        bestLag = [half - 1, half, half + 1].reduce((a, b) =>
          (ac[b] ?? 0) > (ac[a] ?? 0) ? b : a,
        );
      }
    }
    // Parabolic interpolation on the raw autocorrelation for sub-frame precision.
    const y0 = ac[bestLag - 1] ?? 0;
    const y1 = ac[bestLag] ?? 0;
    const y2 = ac[bestLag + 1] ?? 0;
    const denom = y0 - 2 * y1 + y2;
    const delta = denom !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / denom)) : 0;
    let bpm = (60 * this.fps) / (bestLag + delta);
    while (bpm < this.minBpm) bpm *= 2;
    while (bpm > this.maxBpm) bpm /= 2;

    const sorted = [...scores].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    const peakiness = Math.max(0, Math.min(1, (best - median) / 0.6));
    this.history.push(bpm);
    if (this.history.length > 5) this.history.shift();
    const stable =
      this.history.length >= 3 && this.history.every((h) => Math.abs(h - bpm) / bpm < 0.02)
        ? 1
        : 0.6;
    const fill = Math.min(1, n / this.capacity);
    return { bpm, confidence: Math.max(0, Math.min(1, peakiness * stable * (0.5 + 0.5 * fill))) };
  }
}

/** Tap tempo: average of the most recent intervals; a pause longer than 2 s starts over. */
export class TapTempo {
  private taps: number[] = [];
  tap(nowMs: number): number | null {
    const last = this.taps[this.taps.length - 1];
    if (last !== undefined && nowMs - last > 2000) this.taps = [];
    this.taps.push(nowMs);
    if (this.taps.length > 8) this.taps.shift();
    if (this.taps.length < 2) return null;
    const first = this.taps[0] ?? nowMs;
    const avg = (nowMs - first) / (this.taps.length - 1);
    return avg > 0 ? 60000 / avg : null;
  }
  reset(): void {
    this.taps = [];
  }
}
