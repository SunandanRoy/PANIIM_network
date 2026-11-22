/** Reusable controls: rotary knob, level meter, toggle button. All work with mouse + keyboard. */
import { useEffect, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { store, useStore } from '../store';
import type { DeckId } from '../../shared/protocol';

/** True while a gesture is driving this control (it lights up). */
export function useGestureActive(deck: DeckId | null, control: string): boolean {
  return useStore((s) => {
    const a = s.gesture.active;
    return !!a && a.control === control && (a.deck === deck || control === 'crossfader');
  });
}

interface KnobProps {
  label: string;
  value: number;
  onChange: (v: number) => void;
  defaultValue?: number;
  deck: DeckId;
  control: string;
  format?: (v: number) => string;
  bipolar?: boolean;
  size?: number;
  disabled?: boolean;
}

export function Knob({
  label,
  value,
  onChange,
  defaultValue = 0.5,
  deck,
  control,
  format,
  bipolar,
  size = 64,
  disabled,
}: KnobProps) {
  const drag = useRef<{ y: number; v: number } | null>(null);
  const active = useGestureActive(deck, control);
  const angle = -135 + value * 270;
  const r = size / 2 - 6;
  const arc = (from: number, to: number) => {
    const a0 = ((from - 90) * Math.PI) / 180;
    const a1 = ((to - 90) * Math.PI) / 180;
    const c = size / 2;
    const large = Math.abs(to - from) > 180 ? 1 : 0;
    const sweep = to > from ? 1 : 0;
    return `M ${c + r * Math.cos(a0)} ${c + r * Math.sin(a0)} A ${r} ${r} 0 ${large} ${sweep} ${c + r * Math.cos(a1)} ${c + r * Math.sin(a1)}`;
  };
  const start = bipolar ? 0 : -135;
  const onDown = (e: PointerEvent) => {
    if (disabled) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, v: value };
  };
  const onMove = (e: PointerEvent) => {
    if (!drag.current) return;
    const dv = (drag.current.y - e.clientY) / (e.shiftKey ? 600 : 180);
    onChange(Math.min(1, Math.max(0, drag.current.v + dv)));
  };
  const onUp = () => {
    drag.current = null;
  };
  const onKey = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.01 : 0.05;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') onChange(Math.min(1, value + step));
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') onChange(Math.max(0, value - step));
    else if (e.key === 'Home') onChange(0);
    else if (e.key === 'End') onChange(1);
    else if (e.key === 'Enter' || e.key === 'Delete') onChange(defaultValue);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const text = format ? format(value) : `${Math.round(value * 100)}%`;
  return (
    <div className={`knob ${active ? 'is-active' : ''} ${disabled ? 'is-disabled' : ''}`}>
      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={`${label} deck ${deck}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(value * 100)}
        aria-valuetext={text}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={() => onChange(defaultValue)}
        onWheel={(e) => onChange(Math.min(1, Math.max(0, value - Math.sign(e.deltaY) * 0.02)))}
        onKeyDown={onKey}
        style={{ width: size, height: size }}
        title={`${label}: drag, scroll or use arrow keys. Double-click to reset.`}
      >
        <svg width={size} height={size} aria-hidden="true">
          <path d={arc(-135, 135)} className="knob-track" />
          {Math.abs(angle - start) > 0.5 && (
            <path
              d={angle >= start ? arc(start, angle) : arc(angle, start)}
              className="knob-value"
            />
          )}
          <line
            x1={size / 2}
            y1={size / 2}
            x2={size / 2 + (r - 4) * Math.sin((angle * Math.PI) / 180)}
            y2={size / 2 - (r - 4) * Math.cos((angle * Math.PI) / 180)}
            className="knob-pointer"
          />
        </svg>
      </div>
      <div className="knob-label">{label}</div>
      <div className="knob-text">{text}</div>
    </div>
  );
}

/** Level meter driven by requestAnimationFrame (reads the latest level without re-rendering). */
export function Meter({
  read,
  vertical = true,
  label,
}: {
  read: () => number;
  vertical?: boolean;
  label: string;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const peak = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    let shown = 0;
    let hold = 0;
    let holdT = 0;
    const tick = () => {
      const lv = Math.min(1, read());
      // dBFS-ish scale: -48 dB .. 0 dB
      const db = lv > 0 ? 20 * Math.log10(lv) : -96;
      const target = Math.max(0, Math.min(1, (db + 48) / 48));
      shown = target > shown ? target : shown * 0.9 + target * 0.1;
      const now = performance.now();
      if (target >= hold || now - holdT > 1200) {
        hold = target;
        holdT = now;
      }
      if (bar.current)
        bar.current.style.transform = vertical ? `scaleY(${shown})` : `scaleX(${shown})`;
      if (peak.current) {
        peak.current.style[vertical ? 'bottom' : 'left'] = `${hold * 100}%`;
        peak.current.dataset.clip = hold > 0.98 ? '1' : '0';
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [read, vertical]);
  return (
    <div className={`meter ${vertical ? 'meter-v' : 'meter-h'}`} role="img" aria-label={label}>
      <div className="meter-bar" ref={bar} />
      <div className="meter-peak" ref={peak} />
    </div>
  );
}

export function ToggleButton({
  on,
  onClick,
  children,
  label,
  className = '',
  active,
}: {
  on: boolean;
  onClick: () => void;
  children: ReactNode;
  label: string;
  className?: string;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      className={`toggle ${on ? 'is-on' : ''} ${active ? 'is-active' : ''} ${className}`}
      aria-pressed={on}
      aria-label={label}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export const fmtTime = (s: number): string => {
  if (!Number.isFinite(s) || s < 0) return '0:00';
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const h = Math.floor(m / 60);
  return h
    ? `${h}:${String(m % 60).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
    : `${m}:${String(sec).padStart(2, '0')}`;
};

export const fmtDb = (db: number): string =>
  db <= -39.5 ? 'KILL' : `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`;

export function readDeckPeak(deck: DeckId): () => number {
  return () => {
    const d = store.get().decks[deck];
    return d.captureActive ? d.mixerPeak : (d.state?.peak ?? 0);
  };
}
