/** Camera preview (mirrored) with the ghost-hand skeleton, fps, tracking status and warnings. */
import { useEffect, useRef, useState } from 'react';
import { gestures } from '../gestures';
import { store, useStore } from '../store';
import { HAND_CONNECTIONS, type Point3, type Side } from '../../gesture/landmarks';
import { mergeConfig } from '../../gesture/config';

const COLORS: Record<Side, string> = { left: '#00d6aa', right: '#ff4d8d' };

export function drawHands(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  hands: { side: Side; landmarks: Point3[]; pose: string }[],
  alpha = 1,
  lineWidth = 3,
): void {
  g.clearRect(0, 0, w, h);
  g.globalAlpha = alpha;
  for (const hand of hands) {
    const lm = hand.landmarks;
    g.strokeStyle = COLORS[hand.side];
    g.fillStyle = COLORS[hand.side];
    g.lineWidth = lineWidth;
    g.lineCap = 'round';
    g.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      const pa = lm[a];
      const pb = lm[b];
      if (!pa || !pb) continue;
      g.moveTo(pa.x * w, pa.y * h);
      g.lineTo(pb.x * w, pb.y * h);
    }
    g.stroke();
    for (const p of lm) {
      g.beginPath();
      g.arc(p.x * w, p.y * h, lineWidth * 1.2, 0, Math.PI * 2);
      g.fill();
    }
    const wrist = lm[0];
    if (wrist) {
      g.font = `bold ${Math.max(12, lineWidth * 5)}px system-ui, sans-serif`;
      g.fillText(
        `${hand.side === 'left' ? 'L' : 'R'} · ${hand.pose}`,
        wrist.x * w + 8,
        wrist.y * h + 22,
      );
    }
    if (hand.pose === 'pinch') {
      const t = lm[4];
      const i = lm[8];
      if (t && i) {
        g.beginPath();
        g.arc(((t.x + i.x) / 2) * w, ((t.y + i.y) / 2) * h, lineWidth * 4, 0, Math.PI * 2);
        g.lineWidth = lineWidth;
        g.stroke();
      }
    }
  }
  g.globalAlpha = 1;
}

export function CameraPanel() {
  const g = useStore((s) => s.gesture);
  const handDecks = useStore((s) => s.settings.handDecks);
  const darkThreshold = useStore((s) => mergeConfig(s.settings.gestureOverrides).darkThreshold);
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const on = g.status === 'running' || g.status === 'starting';
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    const el = host.current;
    if (!el || !on) return;
    const v = gestures.camera.video;
    v.className = 'cam-video';
    el.prepend(v);
    let raf = 0;
    const tick = () => {
      const c = canvas.current;
      const ctx = c?.getContext('2d');
      if (c && ctx) {
        const r = c.getBoundingClientRect();
        if (c.width !== Math.round(r.width) || c.height !== Math.round(r.height)) {
          c.width = Math.round(r.width);
          c.height = Math.round(r.height);
        }
        drawHands(ctx, c.width, c.height, gestures.engine.debug().hands, 1, 3);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      v.remove();
    };
  }, [on]);

  if (!on && g.status !== 'error') return null;
  const dark = g.brightness !== null && g.brightness < darkThreshold;
  const handTag = (side: 'left' | 'right') => {
    const h = g[side];
    return (
      <span
        className={`hand-tag ${h.present ? 'is-on' : ''}`}
        style={{ borderColor: COLORS[side] }}
      >
        {side === 'left' ? 'L' : 'R'}→{handDecks[side]}:{' '}
        {h.present ? (h.mode !== 'idle' ? h.mode : h.pose) : 'not seen'}
      </span>
    );
  };
  return (
    <div
      className={`campanel ${collapsed ? 'is-collapsed' : ''}`}
      aria-label="Camera preview with tracked hands"
    >
      <div className="cam-stage" ref={host}>
        <canvas ref={canvas} className="cam-canvas" />
        {g.frozen && (
          <div className="cam-lock" aria-label="Gestures frozen">
            🔒
          </div>
        )}
      </div>
      <div className="cam-status">
        <span className={g.fps >= 25 ? 'ok' : g.fps >= 15 ? 'meh' : 'bad'}>{g.fps} fps</span>
        <span>{g.delegate ?? '…'}</span>
        {handTag('left')}
        {handTag('right')}
      </div>
      {g.status === 'error' && <div className="cam-warn">{g.error}</div>}
      {dark && (
        <div className="cam-warn">
          The image is too dark for reliable tracking. Add light in front of you.
        </div>
      )}
      {g.paused && <div className="cam-warn">Paused: the Mixer tab is hidden.</div>}
      <div className="cam-actions">
        <button
          type="button"
          className="link-btn"
          onClick={() => store.set({ overlay: 'calibration' })}
        >
          Calibrate
        </button>
        <button
          type="button"
          className="link-btn"
          onClick={() => setCollapsed(!collapsed)}
          aria-pressed={collapsed}
        >
          {collapsed ? 'Show preview' : 'Hide preview'}
        </button>
      </div>
    </div>
  );
}

/** Faint full-screen ghost hands over the whole mixer, so you always see what the system sees. */
export function GhostHands() {
  const on = useStore((s) => s.gesture.status === 'running');
  const show = useStore((s) => s.settings.showCamera);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!on || !show) return;
    let raf = 0;
    const tick = () => {
      const c = canvas.current;
      const ctx = c?.getContext('2d');
      if (c && ctx) {
        if (c.width !== window.innerWidth || c.height !== window.innerHeight) {
          c.width = window.innerWidth;
          c.height = window.innerHeight;
        }
        drawHands(ctx, c.width, c.height, gestures.engine.debug().hands, 0.28, 6);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [on, show]);
  if (!on || !show) return null;
  return <canvas ref={canvas} className="ghost" aria-hidden="true" />;
}
