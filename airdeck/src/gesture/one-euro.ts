/**
 * One Euro filter (Casiez, Roussel, Vogel 2012): an adaptive low-pass whose cutoff rises with
 * speed, so slow movements are smooth and fast movements have little lag.
 */
const alpha = (cutoff: number, dt: number): number => {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
};

export class OneEuroFilter {
  private x: number | null = null;
  private dx = 0;
  private lastT: number | null = null;

  constructor(
    public minCutoff = 1.0,
    public beta = 0.007,
    public dCutoff = 1.0,
  ) {}

  /** @param value sample  @param tSeconds timestamp in seconds (monotonic) */
  filter(value: number, tSeconds: number): number {
    if (this.x === null || this.lastT === null) {
      this.x = value;
      this.dx = 0;
      this.lastT = tSeconds;
      return value;
    }
    const dt = tSeconds - this.lastT;
    if (dt <= 0) return this.x; // duplicate / out-of-order timestamp
    this.lastT = tSeconds;
    const rawDx = (value - this.x) / dt;
    this.dx = this.dx + alpha(this.dCutoff, dt) * (rawDx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x = this.x + alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }

  reset(): void {
    this.x = null;
    this.lastT = null;
    this.dx = 0;
  }

  get value(): number | null {
    return this.x;
  }
}
