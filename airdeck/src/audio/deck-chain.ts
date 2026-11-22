/**
 * The per-deck Web Audio chain, shared by the in-tab deck agent and the mixer's tab-capture
 * fallback:
 *
 * input -> lowshelf 250 Hz -> peaking 1 kHz (Q 1) -> highshelf 4 kHz -> DJ filter
 *   -> [dry + delay send/return (echo)] -> [dry + convolver send/return (reverb)]
 *   -> deck gain -> crossfade gain -> analyser (meter) -> output
 *
 * A second analyser taps the input (pre-EQ, pre-fader) for BPM detection and silence detection.
 * Every parameter change is scheduled with setTargetAtTime (RAMP_TIME_CONSTANT = 40 ms).
 */
import { DEFAULT_PARAMS, type DeckParams, type ParamName } from '../shared/protocol';
import { createImpulse } from './impulse';
import {
  ECHO_FEEDBACK,
  RAMP_TIME_CONSTANT,
  bypassFrequency,
  echoDelaySeconds,
  echoSendGain,
  eqToDb,
  mapFilterKnob,
  reverbSendGain,
  volumeToGain,
} from './mapping';

export function ramp(
  param: AudioParam,
  value: number,
  ctx: BaseAudioContext,
  tc = RAMP_TIME_CONSTANT,
): void {
  const now = ctx.currentTime;
  param.cancelScheduledValues(now);
  // Anchor at the current value so the exponential approach starts from where we are.
  param.setValueAtTime(param.value, now);
  param.setTargetAtTime(value, now, tc);
}

export interface Levels {
  rms: number;
  peak: number;
}

export class DeckChain {
  readonly input: GainNode;
  readonly preAnalyser: AnalyserNode;
  readonly meter: AnalyserNode;
  private readonly low: BiquadFilterNode;
  private readonly mid: BiquadFilterNode;
  private readonly high: BiquadFilterNode;
  private readonly filter: BiquadFilterNode;
  private readonly echoSend: GainNode;
  private readonly delay: DelayNode;
  private readonly feedback: GainNode;
  private readonly reverbSend: GainNode;
  private readonly deckGain: GainNode;
  private readonly xfGain: GainNode;
  private readonly nodes: AudioNode[];
  private params: DeckParams = { ...DEFAULT_PARAMS };
  private ducked = false;
  private meterBuf: Float32Array<ArrayBuffer>;

  constructor(
    private readonly ctx: BaseAudioContext,
    output: AudioNode,
  ) {
    const c = ctx;
    this.input = c.createGain();
    this.preAnalyser = c.createAnalyser();
    this.preAnalyser.fftSize = 32768;
    this.preAnalyser.smoothingTimeConstant = 0;

    this.low = new BiquadFilterNode(c, { type: 'lowshelf', frequency: 250, gain: 0 });
    this.mid = new BiquadFilterNode(c, { type: 'peaking', frequency: 1000, Q: 1, gain: 0 });
    this.high = new BiquadFilterNode(c, { type: 'highshelf', frequency: 4000, gain: 0 });
    this.filter = new BiquadFilterNode(c, { type: 'lowpass', frequency: 20000, Q: 0.707 });

    const echoIn = c.createGain();
    const echoOut = c.createGain();
    this.echoSend = new GainNode(c, { gain: 0 });
    this.delay = new DelayNode(c, { maxDelayTime: 2, delayTime: echoDelaySeconds(null) });
    this.feedback = new GainNode(c, { gain: ECHO_FEEDBACK });
    const echoReturn = c.createGain();

    const revIn = c.createGain();
    const revOut = c.createGain();
    this.reverbSend = new GainNode(c, { gain: 0 });
    const convolver = new ConvolverNode(c, { buffer: createImpulse(c) });
    const revReturn = new GainNode(c, { gain: 0.7 });

    this.deckGain = new GainNode(c, { gain: volumeToGain(this.params.volume) });
    this.xfGain = new GainNode(c, { gain: 1 });
    this.meter = c.createAnalyser();
    this.meter.fftSize = 2048;
    this.meterBuf = new Float32Array(this.meter.fftSize);

    // wiring
    this.input.connect(this.preAnalyser);
    this.input
      .connect(this.low)
      .connect(this.mid)
      .connect(this.high)
      .connect(this.filter)
      .connect(echoIn);
    echoIn.connect(echoOut);
    echoIn.connect(this.echoSend).connect(this.delay).connect(echoReturn).connect(echoOut);
    this.delay.connect(this.feedback).connect(this.delay);
    echoOut.connect(revIn);
    revIn.connect(revOut);
    revIn.connect(this.reverbSend).connect(convolver).connect(revReturn).connect(revOut);
    revOut.connect(this.deckGain).connect(this.xfGain).connect(this.meter).connect(output);

    this.nodes = [
      this.input,
      this.preAnalyser,
      this.low,
      this.mid,
      this.high,
      this.filter,
      echoIn,
      echoOut,
      this.echoSend,
      this.delay,
      this.feedback,
      echoReturn,
      revIn,
      revOut,
      this.reverbSend,
      convolver,
      revReturn,
      this.deckGain,
      this.xfGain,
      this.meter,
    ];
  }

  get current(): DeckParams {
    return { ...this.params };
  }

  applyAll(p: DeckParams): void {
    this.params = { ...p };
    this.updateEq();
    this.updateFilter();
    this.updateGain();
    ramp(this.xfGain.gain, p.xfGain, this.ctx);
    ramp(this.echoSend.gain, echoSendGain(p.echo), this.ctx);
    ramp(this.reverbSend.gain, reverbSendGain(p.reverb), this.ctx);
  }

  setParam(name: ParamName, value: number): void {
    this.params[name] = value;
    switch (name) {
      case 'eqLow':
      case 'eqMid':
      case 'eqHigh':
      case 'killLow':
      case 'killMid':
      case 'killHigh':
        this.updateEq();
        break;
      case 'filter':
        this.updateFilter();
        break;
      case 'volume':
        this.updateGain();
        break;
      case 'xfGain':
        ramp(this.xfGain.gain, value, this.ctx);
        break;
      case 'echo':
        ramp(this.echoSend.gain, echoSendGain(value), this.ctx);
        break;
      case 'reverb':
        ramp(this.reverbSend.gain, reverbSendGain(value), this.ctx);
        break;
      case 'tempo':
      case 'keyLock':
        break; // handled on the <video> element by the deck agent
    }
  }

  /** Ad ducking: silence the deck without touching the stored volume, restore afterwards. */
  setDuck(on: boolean): void {
    this.ducked = on;
    this.updateGain();
  }

  setEchoTime(seconds: number): void {
    ramp(this.delay.delayTime, seconds, this.ctx, 0.08);
  }

  /** RMS and peak of the post-fader signal (what the listener hears from this deck). */
  levels(): Levels {
    this.meter.getFloatTimeDomainData(this.meterBuf);
    let sum = 0;
    let peak = 0;
    for (const v of this.meterBuf) {
      sum += v * v;
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
    return { rms: Math.sqrt(sum / this.meterBuf.length), peak };
  }

  disconnect(): void {
    for (const n of this.nodes) {
      try {
        n.disconnect();
      } catch {
        /* already disconnected */
      }
    }
  }

  private updateEq(): void {
    const p = this.params;
    ramp(this.low.gain, eqToDb(p.eqLow, p.killLow >= 0.5), this.ctx);
    ramp(this.mid.gain, eqToDb(p.eqMid, p.killMid >= 0.5), this.ctx);
    ramp(this.high.gain, eqToDb(p.eqHigh, p.killHigh >= 0.5), this.ctx);
  }

  private updateFilter(): void {
    const m = mapFilterKnob(this.params.filter);
    if (this.filter.type !== m.type) {
      // Switch type at the transparent end of the new type, then sweep (see DECISIONS.md D-012).
      const now = this.ctx.currentTime;
      this.filter.frequency.cancelScheduledValues(now);
      this.filter.type = m.type;
      this.filter.frequency.setValueAtTime(bypassFrequency(m.type), now);
      this.filter.frequency.setTargetAtTime(m.frequency, now, RAMP_TIME_CONSTANT);
    } else {
      ramp(this.filter.frequency, m.frequency, this.ctx);
    }
    ramp(this.filter.Q, m.Q, this.ctx);
  }

  private updateGain(): void {
    ramp(this.deckGain.gain, this.ducked ? 0 : volumeToGain(this.params.volume), this.ctx);
  }
}

/** Reads the newest `count` samples of an analyser's time-domain buffer. */
export class AnalyserTap {
  private buf: Float32Array<ArrayBuffer>;
  private lastTime = -1;
  constructor(
    private readonly analyser: AnalyserNode,
    private readonly ctx: BaseAudioContext,
  ) {
    this.buf = new Float32Array(analyser.fftSize);
  }
  /** Returns the samples produced since the previous call (bounded by the analyser size). */
  pull(): { samples: Float32Array; peak: number } {
    const now = this.ctx.currentTime;
    const dt = this.lastTime < 0 ? 0.066 : now - this.lastTime;
    this.lastTime = now;
    this.analyser.getFloatTimeDomainData(this.buf);
    const n = Math.min(this.buf.length, Math.max(0, Math.round(dt * this.ctx.sampleRate)));
    const samples = this.buf.subarray(this.buf.length - n);
    let peak = 0;
    for (const v of samples) {
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
    return { samples, peak };
  }
  reset(): void {
    this.lastTime = -1;
  }
}
