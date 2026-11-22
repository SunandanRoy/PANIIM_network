/**
 * Main-thread camera pump: getUserMedia (640x480 @ 30 fps) -> createImageBitmap -> transfer to
 * the gesture worker. At most one frame is in flight, so the worker never queues up stale frames.
 * Detection itself never runs on the main thread.
 */
import type { WorkerIn, WorkerOut } from './worker';
import type { RawHand } from './landmarks';

export interface CameraResult {
  t: number;
  hands: RawHand[];
  brightness: number | null;
  inferMs: number;
}

export interface CameraStats {
  delegate: 'GPU' | 'CPU' | null;
  /** Result of the worker's delegate benchmark, for the debug panel. */
  delegateNote: string;
  fps: number;
  inferMs: number;
  brightness: number | null;
  inFlight: boolean;
  framesSent: number;
  framesSkipped: number;
}

type Status = 'off' | 'starting' | 'running' | 'error';

export class GestureCamera {
  readonly video: HTMLVideoElement;
  stream: MediaStream | null = null;
  status: Status = 'off';
  error: string | null = null;
  stats: CameraStats = {
    delegate: null,
    delegateNote: '',
    fps: 0,
    inferMs: 0,
    brightness: null,
    inFlight: false,
    framesSent: 0,
    framesSkipped: 0,
  };
  onResult: (r: CameraResult) => void = () => undefined;
  onStatus: (s: Status, error: string | null) => void = () => undefined;

  private worker: Worker | null = null;
  private running = false;
  private resultTimes: number[] = [];
  private frameNo = 0;
  private rvfcHandle = 0;

  constructor() {
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
  }

  private setStatus(s: Status, err: string | null = null): void {
    this.status = s;
    this.error = err;
    this.onStatus(s, err);
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.setStatus('starting');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } },
        audio: false,
      });
    } catch (e) {
      this.setStatus('error', `Camera unavailable: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    this.video.srcObject = this.stream;
    await this.video.play().catch(() => undefined);

    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<WorkerOut>) => this.onWorker(ev.data);
    this.worker.onerror = (ev) => this.setStatus('error', `Gesture worker error: ${ev.message}`);
    this.post({ type: 'init', preferGpu: true });
    this.running = true;
  }

  stop(): void {
    this.running = false;
    if (this.rvfcHandle) this.video.cancelVideoFrameCallback(this.rvfcHandle);
    this.rvfcHandle = 0;
    this.post({ type: 'close' });
    this.worker?.terminate();
    this.worker = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.stats = { ...this.stats, delegate: null, fps: 0, inFlight: false };
    this.setStatus('off');
  }

  private post(msg: WorkerIn, transfer: Transferable[] = []): void {
    this.worker?.postMessage(msg, transfer);
  }

  private onWorker(msg: WorkerOut): void {
    if (msg.type === 'ready') {
      this.stats.delegate = msg.delegate;
      if (msg.note) this.stats.delegateNote = msg.note;
      if (this.status !== 'running') {
        this.setStatus('running');
        this.schedule();
      } else {
        this.onStatus('running', null);
      }
      return;
    }
    if (msg.type === 'error') {
      this.stats.inFlight = false;
      if (this.status !== 'running')
        this.setStatus('error', `Hand tracking failed to start: ${msg.message}`);
      else console.warn('[AirDeck camera] worker error', msg.message);
      return;
    }
    this.stats.inFlight = false;
    const now = performance.now();
    this.resultTimes.push(now);
    while (this.resultTimes.length && now - (this.resultTimes[0] ?? now) > 1000)
      this.resultTimes.shift();
    this.stats.fps = this.resultTimes.length;
    this.stats.inferMs = msg.inferMs;
    if (msg.brightness !== null) this.stats.brightness = msg.brightness;
    this.onResult({ t: msg.t, hands: msg.hands, brightness: msg.brightness, inferMs: msg.inferMs });
  }

  private schedule(): void {
    if (!this.running) return;
    this.rvfcHandle = this.video.requestVideoFrameCallback(() => void this.pump());
  }

  private async pump(): Promise<void> {
    if (!this.running) return;
    // Hidden tab: gesture input is paused, don't feed the worker.
    if (document.hidden || this.stats.inFlight || this.video.readyState < 2) {
      if (this.stats.inFlight) this.stats.framesSkipped++;
      this.schedule();
      return;
    }
    try {
      const t = performance.now();
      const bitmap = await createImageBitmap(this.video);
      this.stats.inFlight = true;
      this.stats.framesSent++;
      this.frameNo++;
      this.post({ type: 'frame', bitmap, t, measureBrightness: this.frameNo % 15 === 0 }, [bitmap]);
    } catch {
      /* frame not ready */
    }
    this.schedule();
  }
}
