/**
 * First-run calibration (~20 s): detects which MediaPipe label is your left hand (handedness
 * swap) and records each hand's comfortable vertical reach, so vertical travel maps to 0-100%.
 */
import { useEffect, useRef, useState } from 'react';
import { controller } from '../controller';
import { gestures } from '../gestures';
import { store, useStore } from '../store';
import { Modal } from './Modal';
import type { ReachRange } from '../../gesture/config';
import { mergeConfig } from '../../gesture/config';

type Step = 'start' | 'which' | 'left' | 'right' | 'done';
const WHICH_MS = 2500;
const REACH_MS = 8000;

const percentile = (xs: number[], p: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))] ?? 0;
};

export function Calibration() {
  const cam = useStore((s) => s.gesture.status);
  const [step, setStep] = useState<Step>('start');
  const [progress, setProgress] = useState(0);
  const [msg, setMsg] = useState('');
  const result = useRef<{ swap: boolean; left: ReachRange | null; right: ReachRange | null }>({
    swap: false,
    left: null,
    right: null,
  });
  const data = useRef<{ t0: number; labels: string[]; ys: number[] }>({
    t0: 0,
    labels: [],
    ys: [],
  });

  useEffect(() => {
    if (step !== 'which' && step !== 'left' && step !== 'right') return;
    data.current = { t0: 0, labels: [], ys: [] };
    setProgress(0);
    const minConf = mergeConfig(store.get().settings.gestureOverrides).minHandConfidence;
    return gestures.onFrame((r) => {
      const hands = r.hands.filter((h) => h.score >= minConf);
      const d = data.current;
      if (step === 'which') {
        if (hands.length !== 1) {
          setMsg(hands.length ? 'Only one hand please.' : 'Raise your LEFT hand into view.');
          return;
        }
        setMsg('Hold it…');
        if (!d.t0) d.t0 = r.t;
        d.labels.push(hands[0]?.handedness ?? 'Right');
        const p = (r.t - d.t0) / WHICH_MS;
        setProgress(Math.min(1, p));
        if (p >= 1) {
          const lefts = d.labels.filter((l) => l === 'Left').length;
          // The hand you raised is your left: if MediaPipe called it "Right", swap labels.
          result.current.swap = lefts < d.labels.length / 2;
          setStep('left');
        }
        return;
      }
      const wantLabel = (step === 'left') !== result.current.swap ? 'Left' : 'Right';
      const h = hands.find((x) => x.handedness === wantLabel);
      if (!h) {
        setMsg(`Show your ${step.toUpperCase()} hand.`);
        return;
      }
      setMsg('Move slowly from your highest comfortable point to your lowest, a few times.');
      if (!d.t0) d.t0 = r.t;
      const wrist = h.landmarks[0];
      if (wrist) d.ys.push(wrist.y);
      const p = (r.t - d.t0) / REACH_MS;
      setProgress(Math.min(1, p));
      if (p >= 1) {
        const top = percentile(d.ys, 0.05);
        const bottom = percentile(d.ys, 0.95);
        const range: ReachRange =
          bottom - top > 0.08 ? { yTop: top, yBottom: bottom } : { yTop: 0.25, yBottom: 0.75 };
        if (bottom - top <= 0.08)
          store.log('calibration: very small reach measured, using default');
        result.current[step] = range;
        setStep(step === 'left' ? 'right' : 'done');
      }
    });
  }, [step]);

  useEffect(() => {
    if (step !== 'done') return;
    const { swap, left, right } = result.current;
    if (left && right) {
      void controller.updateSettings({ handednessSwap: swap, calibration: { left, right } });
      store.log(
        `calibration saved: swap=${swap} left=${left.yTop.toFixed(2)}-${left.yBottom.toFixed(2)} right=${right.yTop.toFixed(2)}-${right.yBottom.toFixed(2)}`,
      );
    }
  }, [step]);

  const close = () => store.set({ overlay: 'none' });
  const r = result.current;
  return (
    <Modal title="Calibration" onClose={close}>
      {cam !== 'running' && step !== 'done' && (
        <div className="callout">
          <span>The camera must be on.</span>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void gestures.start()}
            disabled={cam === 'starting'}
          >
            {cam === 'starting' ? 'Starting…' : 'Enable camera'}
          </button>
        </div>
      )}
      {step === 'start' && (
        <>
          <p>
            About 20 seconds. Stand where you will play, with the camera preview visible (bottom
            right).
          </p>
          <ol>
            <li>
              Raise only your <strong>left</strong> hand (2 s): AirDeck learns which hand is which.
            </li>
            <li>
              Move your <strong>left</strong> hand up and down over your comfortable range (8 s).
            </li>
            <li>
              Same with your <strong>right</strong> hand (8 s).
            </li>
          </ol>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={close}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={cam !== 'running'}
              onClick={() => setStep('which')}
            >
              Start
            </button>
          </div>
        </>
      )}
      {(step === 'which' || step === 'left' || step === 'right') && (
        <>
          <p className="calib-step">
            {step === 'which'
              ? 'Raise only your LEFT hand and hold it still.'
              : `Your ${step.toUpperCase()} hand: up and down, slowly.`}
          </p>
          <div
            className="progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
          >
            <div style={{ width: `${progress * 100}%` }} />
          </div>
          <p className="muted">{msg}</p>
        </>
      )}
      {step === 'done' && (
        <>
          <p>✓ Calibration saved.</p>
          <ul className="muted">
            <li>Handedness labels {r.swap ? 'are swapped (corrected)' : 'match your hands'}.</li>
            {r.left && (
              <li>Left reach: {(r.left.yBottom - r.left.yTop).toFixed(2)} of the frame height.</li>
            )}
            {r.right && (
              <li>
                Right reach: {(r.right.yBottom - r.right.yTop).toFixed(2)} of the frame height.
              </li>
            )}
          </ul>
          <div className="modal-actions">
            <button type="button" className="btn btn-primary" onClick={close}>
              Done
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
