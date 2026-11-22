/** Generated reverb impulse response (no files): exponentially decaying stereo noise. */

/** Deterministic PRNG so the impulse is identical every time (mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function impulseChannels(
  sampleRate: number,
  seconds = 2.2,
  decay = 3.2,
  seed = 1234,
): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const len = Math.max(1, Math.floor(sampleRate * seconds));
  const rnd = mulberry32(seed);
  const l = new Float32Array(len);
  const r = new Float32Array(len);
  const preDelay = Math.floor(sampleRate * 0.012);
  for (let i = preDelay; i < len; i++) {
    const env = Math.pow(1 - (i - preDelay) / (len - preDelay), decay);
    l[i] = (rnd() * 2 - 1) * env;
    r[i] = (rnd() * 2 - 1) * env;
  }
  return [l, r];
}

export function createImpulse(ctx: BaseAudioContext): AudioBuffer {
  const [l, r] = impulseChannels(ctx.sampleRate);
  const buf = ctx.createBuffer(2, l.length, ctx.sampleRate);
  buf.copyToChannel(l, 0);
  buf.copyToChannel(r, 1);
  return buf;
}
