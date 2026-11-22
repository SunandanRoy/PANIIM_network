# AirDeck

**Turn YouTube tabs into DJ decks and mix them with your hands.**

AirDeck is a Chrome extension (Manifest V3). Open a few YouTube videos, click the AirDeck toolbar
button, load two to four tabs onto decks, turn on your webcam, and mix: deck volume, crossfader,
filter sweeps, 3-band EQ with kills, tempo, play/pause and hot cues. Every control also works with
the mouse and keyboard. You can optionally record the master mix to a local `.webm` file.

**Privacy.** Hand tracking runs entirely on your computer (MediaPipe in a Web Worker, with the
model and wasm bundled inside the extension). Camera frames never leave the device. The extension
makes no network calls: the build fails if a remote URL shows up in the bundle, and the tracking
worker refuses any non-local request.

---

## Install (from source)

Requirements: Node 20+ and Chrome 124+.

```bash
npm install
```

```bash
npm run setup-mediapipe
```

`setup-mediapipe` copies the MediaPipe wasm files from `node_modules` into `public/mediapipe/` and
downloads `hand_landmarker.task` (float16, ~7.8 MB) once. Nothing is downloaded at runtime.

```bash
npm run build
```

Then load it in Chrome:

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the `dist/` folder.
4. Pin AirDeck to the toolbar (puzzle icon → pin).

Other scripts: `npm run test` (unit tests), `npm run lint`, `npm run typecheck`,
`npm run format:check`, `npm run smoke` (loads `dist/` in Playwright's Chromium against a simulated
YouTube and checks the main flows; needs `playwright` available).

## Usage

1. Open several `youtube.com/watch` tabs in one window.
2. Click the **AirDeck** toolbar button. The Mixer tab opens (or comes to the front). The first
   time, a 3-step onboarding explains the basics.
3. In **Tracks** (left), click **→ A** / **→ B** to load a tab on a deck. AirDeck turns off YouTube
   autoplay in that tab and takes over its audio. The tabs keep playing in the background.
4. Click **📷 Enable camera** and run **Calibrate** (about 20 s) once. Keep the Mixer tab visible
   while you play with gestures.
5. Mix. The control a gesture is driving lights up, and its value is shown in large type.
6. Optional: **● Record mix** (top bar) → read the personal-use notice → **Start recording** →
   **■ Stop** → **Save .webm**.

### When a deck says "Enable audio for this deck"

AirDeck normally processes audio inside the YouTube tab. If that is impossible (Chrome blocked
audio in that tab, or another extension already owns the video's audio), AirDeck can switch the
deck to tab capture: the tab's sound is captured and processed in the Mixer instead. Chrome only
allows capturing a tab after you have clicked the extension _on that tab_. If the button cannot
capture directly, AirDeck asks you to switch to that YouTube tab and click the AirDeck toolbar
button once. It then comes straight back to the Mixer with the deck's audio enabled. The same
one-time click per tab is needed to include in-tab decks in a recording.

## Gesture cheat sheet

Your left hand controls the left deck (A), your right hand the right deck (B). For decks C and D,
press **L** or **R** on that deck (or choose in Settings). **The clutch is a thumb-index pinch:
nothing changes unless you pinch, and releasing keeps the value.**

| Gesture                                 | Does                           | Notes                                                                         |
| --------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------- |
| 🤏 Pinch + move up/down                 | Deck volume                    | Relative to where you pinched, scaled by your calibrated reach. 2% dead zone. |
| 🤏 Pinch + rotate wrist                 | Filter knob                    | One way = lowpass, other way = highpass, centre = off (8° hysteresis).        |
| 🤏🤏 Both hands pinch + move left/right | Crossfader                     | Both pinches held 150 ms before it engages.                                   |
| ✊ Fist held 0.4 s                      | Play / pause that deck         | Quick fists are ignored.                                                      |
| 🤟 Three fingers up + move down / up    | Low kill / restore             | Snaps to killed or full.                                                      |
| 🤏 Pinch + fast flick left/right        | Tempo nudge ±4% for 300 ms     | Uses speed, not distance.                                                     |
| 🤏🤏 Two quick pinches (within 350 ms)  | Hot cue 1                      | Sets cue 1 if it is empty.                                                    |
| ☝️ Point + hold still 0.6 s             | Click                          | Your index tip is a cursor; a ring fills, then it clicks.                     |
| ✋ Open palm to the camera, 1 s         | Freeze / unfreeze all gestures | A lock icon shows while frozen.                                               |

If tracking loses your hand, every value stays where it was. Nothing jumps or resets. Every
gesture can be turned off or remapped to another control in **Settings → Gestures**, and every
threshold can be tuned in **Settings → Thresholds**. Save combinations as named presets.

## Keyboard shortcuts

| Keys             | Action                                                                                       |
| ---------------- | -------------------------------------------------------------------------------------------- |
| Space            | Play / pause the focused deck                                                                |
| 1 2 3 4          | Focus deck A / B / C / D                                                                     |
| Q W E            | Low / mid / high kill on the left-hand deck (A by default)                                   |
| A S D            | Low / mid / high kill on the right-hand deck (B by default)                                  |
| ← →              | Crossfader (Shift = fine) · Home / End = fully A / B                                         |
| ↑ ↓              | Volume of the focused deck                                                                   |
| Z / X / C        | Filter down (lowpass) / up (highpass) / off                                                  |
| R F · T G · Y H  | Low · mid · high EQ up / down                                                                |
| , / . / /        | Tempo down / up / reset                                                                      |
| [ / ]            | Tempo nudge − / +                                                                            |
| B                | Tap tempo                                                                                    |
| K                | Key lock on / off                                                                            |
| 5 6 7 8          | Hot cue 1–4 (jump, or set if empty) · Shift = set · Alt = delete                             |
| L                | Loop 4 beats on / off                                                                        |
| V / N            | Echo / reverb up (Shift = down)                                                              |
| P                | Camera on / off                                                                              |
| Shift + F        | Freeze / unfreeze gestures                                                                   |
| O                | Settings                                                                                     |
| ?                | Help overlay                                                                                 |
| Ctrl + Shift + D | Debug panel (audio mode, levels, latency, worker fps, raw gesture state, log, "Copy report") |
| Esc              | Close overlays                                                                               |

Mouse: drag knobs up/down, scroll on them, or use the arrow keys; double-click resets. Cue pads:
click to jump (or set), Shift+click to set, Alt+click to delete.

## How it works (short)

- `src/background/service-worker.ts`: finds YouTube watch tabs, keeps the deck registry in
  `chrome.storage.session` (survives service-worker restarts), opens the Mixer, grants tab-capture
  stream IDs.
- `src/content/deck-agent.ts` (in each YouTube tab): owns the `<video>` and its Web Audio graph
  (EQ → DJ filter → echo → reverb → deck gain → crossfade gain → analyser). Event-driven, so
  background-tab timer throttling does not matter.
- `src/content/youtube-adapter.ts`: the only file that touches YouTube's DOM.
- `src/gesture/worker.ts`: MediaPipe HandLandmarker in a Web Worker (GPU, with automatic CPU
  fallback and a speed benchmark).
- `src/gesture/engine.ts`: pure TypeScript gesture engine (One Euro filter, classifier, clutch
  state machines), fully unit-tested with synthetic landmark recordings in `tests/fixtures/`.
- `src/mixer/`: the React Mixer UI. `src/audio/`: audio chain, mappings, BPM, recorder.

Design decisions and trade-offs are logged in [`docs/DECISIONS.md`](docs/DECISIONS.md). The
manual test checklist is [`docs/TESTING.md`](docs/TESTING.md).

## Known limitations

- **BPM is approximate.** It is estimated from the audio (onsets + autocorrelation over ~10 s) and
  shown with a confidence indicator. Expect octave mistakes (half or double tempo) on some tracks.
  Use **TAP** to override.
- **Loops and cues are approximate.** They are seek-based on the YouTube player, so a loop can
  overshoot its end by up to ~0.1 s, and seeking may briefly rebuffer.
- **YouTube changes its page.** All YouTube DOM access lives in `youtube-adapter.ts` (title,
  channel, ad detection, autoplay toggle, "still watching?" dialog). If YouTube changes its markup,
  those features may break until that file is updated. Audio control uses the standard `<video>`
  element and is the most robust part.
- **Ads.** During an ad the deck shows an **AD** badge and is ducked to silence, then restored to
  the previous volume. AirDeck does not skip or block ads.
- **Tab capture needs one click on each tab.** Chrome only lets an extension capture a tab after it
  was invoked on that tab, so the fallback and recording may ask for one toolbar click per tab
  (valid until that tab reloads).
- **Keep the Mixer visible.** Chrome throttles hidden tabs. When the Mixer is hidden, gesture input
  pauses and all values freeze; a banner explains this when you come back.
- **Detection speed depends on your machine.** The target is 25+ fps with two hands. The debug panel
  shows the delegate (GPU/CPU), fps and inference time.
- **After updating or reloading the extension, reload your YouTube tabs.** The old content script
  keeps the video's audio connection until the page reloads (or use "Enable audio for this deck").
- Tempo range is ±8% (0.92–1.08) with key lock (pitch preservation) on by default.
- Recording is off by default and for personal use only.
