import { useState } from 'react';
import { controller } from '../controller';
import { gestures } from '../gestures';
import { store, useStore } from '../store';
import { CheatSheet } from './CheatSheet';
import { Modal } from './Modal';

export function Onboarding() {
  const [step, setStep] = useState(0);
  const tracks = useStore((s) => s.tracks.length);
  const cam = useStore((s) => s.gesture.status);
  const finish = (calibrate: boolean) => {
    void controller.updateSettings({ onboardingDone: true });
    store.set({ overlay: calibrate ? 'calibration' : 'none' });
  };
  const steps = [
    {
      title: '1 · Assign tabs to decks',
      body: (
        <>
          <p>
            Open a few YouTube videos in tabs of this window. They appear in the{' '}
            <strong>Tracks</strong> list on the left.
          </p>
          <p>
            Click <strong>→ A</strong> or <strong>→ B</strong> on a track to load it on a deck.
            AirDeck then controls that tab’s player and sound. The tabs keep playing in the
            background.
          </p>
          <p className="muted">
            {tracks ? `${tracks} YouTube tab(s) found.` : 'No YouTube tabs found yet.'}
          </p>
        </>
      ),
    },
    {
      title: '2 · Turn on the camera',
      body: (
        <>
          <p>
            AirDeck tracks your hands with the webcam.{' '}
            <strong>Camera frames never leave this computer</strong>; hand tracking runs locally and
            the extension makes no network calls.
          </p>
          <p>
            Stand or sit about 1–1.5 m from the camera with your hands visible. Keep this Mixer tab
            visible while you play.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void gestures.start()}
            disabled={cam === 'running' || cam === 'starting'}
          >
            {cam === 'running' ? '✓ Camera on' : cam === 'starting' ? 'Starting…' : 'Enable camera'}
          </button>
        </>
      ),
    },
    {
      title: '3 · Calibrate (about 20 s)',
      body: (
        <>
          <p>
            Calibration learns which hand is which and how far you comfortably reach up and down, so
            a full arm movement maps to 0–100%.
          </p>
          <p className="muted">You can re-run it any time from Settings or the camera panel.</p>
        </>
      ),
    },
    { title: 'Gesture cheat sheet', body: <CheatSheet /> },
  ];
  const s = steps[step] ?? steps[0];
  return (
    <Modal title={`Welcome to AirDeck · ${s?.title ?? ''}`} wide={step === 3}>
      <div className="onboarding">{s?.body}</div>
      <div className="modal-actions">
        <span className="muted">
          {step + 1} / {steps.length}
        </span>
        {step > 0 && (
          <button type="button" className="btn" onClick={() => setStep(step - 1)}>
            Back
          </button>
        )}
        {step === 2 ? (
          <>
            <button type="button" className="btn" onClick={() => setStep(3)}>
              Skip for now
            </button>
            <button type="button" className="btn btn-primary" onClick={() => finish(true)}>
              Calibrate now
            </button>
          </>
        ) : step < steps.length - 1 ? (
          <button type="button" className="btn btn-primary" onClick={() => setStep(step + 1)}>
            Next
          </button>
        ) : (
          <button type="button" className="btn btn-primary" onClick={() => finish(false)}>
            Start mixing
          </button>
        )}
      </div>
    </Modal>
  );
}
