/**
 * Mixer-side audio: the master bus in the Mixer's AudioContext, tab-capture deck chains
 * (fallback mode) and master recording.
 *
 * Fallback deck:   tab stream -> DeckChain (same EQ/filter/fx/gain chain) -> master -> speakers
 * Record (in-tab): tab stream (already processed in the tab) -> master -> speakers
 * Recording:       master -> MediaStreamDestination -> MediaRecorder (audio/webm; opus)
 *
 * Tab capture mutes the captured tab, so everything captured is played back via the master bus.
 */
import type { DeckId, DeckParams } from '../shared/protocol';
import { AnalyserTap, DeckChain } from './deck-chain';
import { BpmEstimator } from './bpm';
import { echoDelaySeconds } from './mapping';

interface CaptureEntry {
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  purpose: 'fallback' | 'record';
  chain: DeckChain | null;
  tap: AnalyserTap | null;
  bpm: BpmEstimator | null;
  bpmValue: number | null;
  bpmConfidence: number;
  lastBpmAt: number;
}

/** Opens a tab-capture stream id with getUserMedia (chromeMediaSource 'tab'). */
export async function openTabStream(streamId: string): Promise<MediaStream> {
  // Chrome's legacy constraint syntax is required for tab capture.
  const constraints = {
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
    video: false,
  } as unknown as MediaStreamConstraints;
  return navigator.mediaDevices.getUserMedia(constraints);
}

export class MixerAudio {
  readonly ctx: AudioContext;
  readonly master: GainNode;
  readonly masterMeter: AnalyserNode;
  private readonly captures = new Map<DeckId, CaptureEntry>();
  private recDest: MediaStreamAudioDestinationNode | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private meterBuf: Float32Array<ArrayBuffer>;

  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    this.masterMeter = this.ctx.createAnalyser();
    this.masterMeter.fftSize = 2048;
    this.meterBuf = new Float32Array(this.masterMeter.fftSize);
    this.master.connect(this.masterMeter);
    this.master.connect(this.ctx.destination);
  }

  async resume(): Promise<void> {
    if (this.ctx.state !== 'running') await this.ctx.resume().catch(() => undefined);
  }

  has(deck: DeckId, purpose?: 'fallback' | 'record'): boolean {
    const c = this.captures.get(deck);
    return !!c && (!purpose || c.purpose === purpose);
  }

  /** Attach a captured tab stream for a deck. */
  async attach(
    deck: DeckId,
    streamId: string,
    purpose: 'fallback' | 'record',
    params: DeckParams,
  ): Promise<void> {
    await this.resume();
    this.detach(deck);
    const stream = await openTabStream(streamId);
    const source = this.ctx.createMediaStreamSource(stream);
    let chain: DeckChain | null = null;
    let tap: AnalyserTap | null = null;
    if (purpose === 'fallback') {
      chain = new DeckChain(this.ctx, this.master);
      chain.applyAll(params);
      source.connect(chain.input);
      tap = new AnalyserTap(chain.preAnalyser, this.ctx);
    } else {
      source.connect(this.master);
    }
    this.captures.set(deck, {
      stream,
      source,
      purpose,
      chain,
      tap,
      bpm: purpose === 'fallback' ? new BpmEstimator() : null,
      bpmValue: null,
      bpmConfidence: 0,
      lastBpmAt: 0,
    });
    stream.getAudioTracks().forEach((t) =>
      t.addEventListener('ended', () => {
        if (this.captures.get(deck)?.stream === stream) this.detach(deck);
      }),
    );
  }

  detach(deck: DeckId): void {
    const c = this.captures.get(deck);
    if (!c) return;
    try {
      c.source.disconnect();
    } catch {
      /* ignore */
    }
    c.chain?.disconnect();
    c.stream.getTracks().forEach((t) => t.stop());
    this.captures.delete(deck);
  }

  setParam(deck: DeckId, name: keyof DeckParams, value: number): void {
    this.captures.get(deck)?.chain?.setParam(name, value);
  }

  applyAll(deck: DeckId, params: DeckParams): void {
    this.captures.get(deck)?.chain?.applyAll(params);
  }

  setDuck(deck: DeckId, on: boolean): void {
    this.captures.get(deck)?.chain?.setDuck(on);
  }

  /** Levels + BPM for a fallback deck; call on each poll (~15 Hz) while it plays. */
  analyse(
    deck: DeckId,
    playing: boolean,
  ): { rms: number; peak: number; bpm: number | null; confidence: number } | null {
    const c = this.captures.get(deck);
    if (!c?.chain || !c.tap || !c.bpm) return null;
    const lv = c.chain.levels();
    const { samples } = c.tap.pull();
    if (playing) c.bpm.push(samples, this.ctx.sampleRate);
    const now = performance.now();
    if (now - c.lastBpmAt > 1000) {
      c.lastBpmAt = now;
      const est = c.bpm.estimate();
      if (est) {
        c.bpmValue = est.bpm;
        c.bpmConfidence = est.confidence;
        c.chain.setEchoTime(echoDelaySeconds(est.bpm));
      }
    }
    return { rms: lv.rms, peak: lv.peak, bpm: c.bpmValue, confidence: c.bpmConfidence };
  }

  resetBpm(deck: DeckId): void {
    const c = this.captures.get(deck);
    if (c?.bpm) {
      c.bpm.reset();
      c.bpmValue = null;
      c.bpmConfidence = 0;
    }
  }

  masterLevels(): { rms: number; peak: number } {
    this.masterMeter.getFloatTimeDomainData(this.meterBuf);
    let sum = 0;
    let peak = 0;
    for (const v of this.meterBuf) {
      sum += v * v;
      peak = Math.max(peak, Math.abs(v));
    }
    return { rms: Math.sqrt(sum / this.meterBuf.length), peak };
  }

  // ---------------- recording ----------------

  get recording(): boolean {
    return this.recorder?.state === 'recording';
  }

  startRecording(): void {
    if (this.recording) return;
    this.recDest = this.ctx.createMediaStreamDestination();
    this.master.connect(this.recDest);
    const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : 'audio/webm';
    this.chunks = [];
    this.recorder = new MediaRecorder(this.recDest.stream, {
      mimeType: mime,
      audioBitsPerSecond: 192000,
    });
    this.recorder.ondataavailable = (e) => {
      if (e.data.size) this.chunks.push(e.data);
    };
    this.recorder.start(1000);
  }

  stopRecording(): Promise<Blob> {
    return new Promise((resolve) => {
      const rec = this.recorder;
      if (!rec) {
        resolve(new Blob([], { type: 'audio/webm' }));
        return;
      }
      rec.onstop = () => {
        resolve(new Blob(this.chunks, { type: 'audio/webm' }));
        this.chunks = [];
      };
      rec.stop();
      this.recorder = null;
      if (this.recDest) {
        try {
          this.master.disconnect(this.recDest);
        } catch {
          /* ignore */
        }
        this.recDest = null;
      }
      // Release record-only tab captures so the tabs play through their own output again.
      for (const [deck, c] of this.captures) if (c.purpose === 'record') this.detach(deck);
    });
  }

  recordedBytes(): number {
    return this.chunks.reduce((n, b) => n + b.size, 0);
  }
}
