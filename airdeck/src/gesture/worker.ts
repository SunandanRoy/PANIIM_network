/**
 * Gesture worker: runs MediaPipe HandLandmarker off the main thread.
 * - runningMode VIDEO, numHands 2, GPU delegate with automatic CPU fallback.
 * - Receives camera frames as transferred ImageBitmaps, returns landmarks, handedness, scores.
 * - wasm + model are bundled in the extension (public/mediapipe): nothing is fetched remotely.
 */
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type { RawHand } from './landmarks';

export type WorkerIn =
  | { type: 'init'; preferGpu: boolean }
  | { type: 'frame'; bitmap: ImageBitmap; t: number; measureBrightness: boolean }
  | { type: 'close' };

export type WorkerOut =
  | { type: 'ready'; delegate: 'GPU' | 'CPU' }
  | { type: 'error'; message: string }
  | {
      type: 'result';
      t: number;
      hands: RawHand[];
      brightness: number | null;
      inferMs: number;
    };

/** Minimal view of the dedicated worker scope (the project compiles against the DOM lib). */
interface WorkerScope {
  location: Location;
  postMessage(msg: unknown): void;
  onmessage: ((ev: MessageEvent<WorkerIn>) => void) | null;
}
const ctx = self as unknown as WorkerScope;

/**
 * Defense in depth for "no network calls": only extension-local URLs may be fetched from this
 * worker (wasm + model). Anything else is refused before it leaves the device.
 */
(function guardNetwork() {
  const origin = ctx.location.origin;
  const allowed = (u: string | URL | Request): boolean => {
    const href = typeof u === 'string' ? u : u instanceof URL ? u.href : u.url;
    try {
      return new URL(href, origin).origin === origin;
    } catch {
      return false;
    }
  };
  const g = self as unknown as { fetch: typeof fetch; XMLHttpRequest: typeof XMLHttpRequest };
  const realFetch = g.fetch.bind(self);
  g.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (!allowed(input)) return Promise.reject(new TypeError('AirDeck: network access blocked'));
    return realFetch(input, init);
  };
  if (g.XMLHttpRequest) {
    const open = g.XMLHttpRequest.prototype.open;
    g.XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
      if (!allowed(url)) throw new TypeError('AirDeck: network access blocked');
      return (open as (...a: unknown[]) => void).call(this, method, url, ...rest);
    } as typeof open;
  }
})();
let landmarker: HandLandmarker | null = null;
let lastTs = 0;
let probe: OffscreenCanvasRenderingContext2D | null = null;

function post(msg: WorkerOut): void {
  ctx.postMessage(msg);
}

async function create(delegate: 'GPU' | 'CPU'): Promise<HandLandmarker> {
  const base = `${ctx.location.origin}/mediapipe`;
  // `true` = load the ES-module build of the wasm loader (this is a module worker).
  const fileset = await FilesetResolver.forVisionTasks(`${base}/wasm`, true);
  return HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: `${base}/hand_landmarker.task`, delegate },
    ...(delegate === 'GPU' ? { canvas: new OffscreenCanvas(1, 1) } : {}),
    runningMode: 'VIDEO',
    numHands: 2,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
}

async function init(preferGpu: boolean): Promise<void> {
  if (preferGpu) {
    try {
      landmarker = await create('GPU');
      post({ type: 'ready', delegate: 'GPU' });
      return;
    } catch (e) {
      console.warn('[AirDeck worker] GPU delegate failed, falling back to CPU', e);
    }
  }
  try {
    landmarker = await create('CPU');
    post({ type: 'ready', delegate: 'CPU' });
  } catch (e) {
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
}

function brightness(bitmap: ImageBitmap): number | null {
  try {
    if (!probe) probe = new OffscreenCanvas(32, 24).getContext('2d', { willReadFrequently: true });
    if (!probe) return null;
    probe.drawImage(bitmap, 0, 0, 32, 24);
    const d = probe.getImageData(0, 0, 32, 24).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += 0.299 * (d[i] ?? 0) + 0.587 * (d[i + 1] ?? 0) + 0.114 * (d[i + 2] ?? 0);
    return sum / (d.length / 4);
  } catch {
    return null;
  }
}

ctx.onmessage = (ev: MessageEvent<WorkerIn>) => {
  const msg = ev.data;
  if (msg.type === 'init') {
    void init(msg.preferGpu);
    return;
  }
  if (msg.type === 'close') {
    landmarker?.close();
    landmarker = null;
    return;
  }
  if (msg.type === 'frame') {
    const { bitmap } = msg;
    if (!landmarker) {
      bitmap.close();
      return;
    }
    // VIDEO mode needs strictly increasing timestamps.
    const ts = Math.max(lastTs + 1, Math.round(msg.t));
    lastTs = ts;
    const t0 = performance.now();
    try {
      const r = landmarker.detectForVideo(bitmap, ts);
      const hands: RawHand[] = r.landmarks.map((lm, i) => {
        const cat = r.handedness[i]?.[0];
        return {
          landmarks: lm.map((p) => ({ x: p.x, y: p.y, z: p.z })),
          handedness: cat?.categoryName === 'Left' ? 'Left' : 'Right',
          score: cat?.score ?? 0,
        };
      });
      const b = msg.measureBrightness ? brightness(bitmap) : null;
      post({ type: 'result', t: msg.t, hands, brightness: b, inferMs: performance.now() - t0 });
    } catch (e) {
      post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
    } finally {
      bitmap.close();
    }
  }
};
