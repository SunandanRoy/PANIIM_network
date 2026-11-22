Build the complete Chrome extension described below in one go, from an empty folder to a finished, working build. Do not stop between parts to ask for approval. Make reasonable decisions yourself, log every non-obvious decision in docs/DECISIONS.md, and only stop to ask me if something is truly blocked. First, save this whole message as CLAUDE.md in the project root so future sessions keep the same spec.

# AirDeck: gesture-controlled YouTube mixer (Chrome extension, Manifest V3)

## 1. Product
AirDeck turns YouTube tabs into DJ decks that the user plays with their hands, from one Mixer tab.
- The user opens several YouTube watch tabs and clicks the AirDeck toolbar icon. A Mixer tab opens and lists every YouTube watch tab in the current window as a track card (title, thumbnail, channel, duration, play state).
- The user assigns track cards to decks (Deck A and Deck B by default, up to 4 decks). AirDeck then controls that tab's player and audio.
- The user turns on the webcam. A "ghost hands" overlay shows the tracked hands over the mixer, so they always see what the system sees.
- The user mixes with hand gestures: deck volume, crossfader, filter sweep, 3-band EQ and kills, tempo, play/pause, cue points. Every control also works with mouse and keyboard.
- Optional: record the master mix to a local .webm file (off by default, personal use only).
- Privacy: camera frames never leave the device. The extension makes no network calls at all.

## 2. Tech stack
- TypeScript (strict), Vite, @crxjs/vite-plugin, React for the Mixer UI, Vitest for unit tests, ESLint + Prettier.
- @mediapipe/tasks-vision (HandLandmarker). Do NOT use the legacy @mediapipe/hands package: it needs unsafe-eval, which MV3 blocks.
- No other runtime dependencies unless clearly needed; log any you add in DECISIONS.md.

## 3. Manifest and permissions
- manifest_version 3. Action click opens (or focuses) the Mixer tab: mixer.html, an extension page.
- permissions: tabs, scripting, storage, tabCapture (tabCapture is used only for master recording and as the audio fallback).
- host_permissions: *://*.youtube.com/*
- content_scripts: deck-agent on *://*.youtube.com/* (YouTube is a single-page app: handle navigation between videos via the yt-navigate-finish event and URL changes).
- content_security_policy.extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'"
- Bundle the MediaPipe wasm files and hand_landmarker.task (float16) inside the extension under public/mediapipe/. Add an npm script (scripts/fetch-mediapipe.mjs) that copies the wasm from node_modules and downloads the model once at build-setup time, so no remote code or model is ever loaded at runtime.

## 4. Architecture
src/
- background/service-worker.ts: finds YouTube watch tabs in the window (chrome.tabs.query + onUpdated/onRemoved/onActivated), keeps the deck registry (which tab is on which deck) in chrome.storage.session, opens the Mixer tab on action click, routes messages. No DOM, no audio. Must survive service-worker restarts by rebuilding state from storage.
- content/deck-agent.ts: runs in each YouTube tab. Owns that tab's <video>. On first assignment, builds the Web Audio graph:
  MediaElementSource(video) -> lowshelf EQ (250 Hz) -> peaking EQ (1 kHz, Q 1) -> highshelf EQ (4 kHz) -> DJ filter (one BiquadFilter: knob below centre = lowpass sweeping 20 kHz->200 Hz, above centre = highpass sweeping 20 Hz->5 kHz, centre = bypass) -> delay send/return (echo) -> convolver send/return (reverb, generated impulse response, no files) -> deck gain -> crossfade gain -> AnalyserNode (for meters) -> destination.
  Exposes commands over a chrome.runtime Port: play, pause, seek, setCue, jumpToCue, setParam(name, value), nudgeTempo, getState. Sends state back about 15 times a second: currentTime, duration, paused, playbackRate, RMS/peak level, isAd, title.
- content/youtube-adapter.ts: the ONLY file that touches YouTube's DOM (video element, title, ad state via the player's ad-showing class, autoplay toggle, "Are you still watching?" dialog). Everything else uses this adapter so a YouTube change means fixing one file.
- mixer/ (React app in mixer.html): track list, deck panels, crossfader, meters, ghost-hand overlay, recording controls, settings page, onboarding/calibration.
- gesture/worker.ts: Web Worker running HandLandmarker (runningMode VIDEO, numHands 2, GPU delegate with automatic CPU fallback). Receives camera frames as ImageBitmap (transferred), returns landmarks, handedness and confidence. Detection must never run on the main thread.
- gesture/engine.ts: pure TypeScript, no DOM. One Euro filter on landmarks, gesture classifier, clutch state machine, maps gestures to normalized control values 0..1, emits control events. Fully unit-tested.
- gesture/config.ts: all thresholds as named constants, overridable from settings.
- audio/master-recorder.ts: master recording (see section 7).
- shared/protocol.ts: typed message schema (discriminated unions) used by every context. Validate incoming messages at runtime.
- shared/storage.ts: typed wrapper around chrome.storage for settings and presets.

## 5. Audio rules
- Every parameter change uses AudioParam.setTargetAtTime with a 30-50 ms time constant. Never set .value directly during playback (prevents clicks).
- Crossfader uses an equal-power curve: gainA = cos(x * PI/2), gainB = sin(x * PI/2). With 3-4 decks, each deck has an assign switch (A side, B side, or thru).
- Tempo: video.playbackRate in the range 0.92-1.08 with video.preservesPitch = true (key lock, toggleable). Show the effective BPM.
- BPM: estimate live from the AnalyserNode with onset detection plus autocorrelation over a rolling 8-12 s window. Show it with a confidence indicator. Tap-tempo button and tap gesture override it. Label estimates as approximate.
- Cue points: up to 4 hot cues per deck stored by video ID in chrome.storage.local. Loops are seek-based and approximate; say so in the UI.
- Deck tabs play in the background, where timers are throttled to about once a second. Deck-agent logic must therefore be event-driven (Port messages), with audio changes scheduled on the AudioContext clock, never setTimeout.
- Resume the AudioContext on the first user interaction. Handle the case where a tab already has a MediaElementSource (it can only be created once per element) and reconnect cleanly after YouTube's in-app navigation.
- Audio fallback: if createMediaElementSource fails or produces silence on YouTube (detect it: the analyser reads zero while the video plays and is not muted), switch that deck to tabCapture mode. The service worker gets a stream ID with chrome.tabCapture.getMediaStreamId({targetTabId}); the mixer page opens it with getUserMedia (chromeMediaSource 'tab') and runs the same EQ/filter/gain chain in the mixer's AudioContext, routed to its destination (tab capture otherwise mutes the tab). Tab capture needs a user gesture, so show a one-click "Enable audio for this deck" button when this fallback is needed. Log which mode each deck uses.

## 6. Gestures
Left hand controls Deck A, right hand controls Deck B (MediaPipe handedness, corrected for the mirrored selfie view). Decks C/D are mapped by selecting them in the UI first. The clutch is a thumb-index pinch: nothing changes unless a pinch is held. Release commits the value.

| Gesture | Control | Mapping | Guard |
| --- | --- | --- | --- |
| Pinch + move up/down | Deck volume | Relative to where the pinch started, scaled by calibrated reach | 2% dead zone; release freezes |
| Pinch + rotate wrist | Filter knob | Wrist roll angle (index-MCP to pinky-MCP vector); centre = off | 8 degree hysteresis at centre |
| Both hands pinch + move together left/right | Crossfader | Midpoint of the two pinch points on x | Both pinches held 150 ms before it engages |
| Fist held 400 ms | Play/pause that deck | Toggle | Quick fists ignored |
| Three fingers up + move up/down | Low-EQ kill/restore | Below start point = kill bass | Snaps to kill or full |
| Pinch + fast flick left/right | Tempo nudge | playbackRate +/-4% for 300 ms, then ramps back | Velocity threshold, not position |
| Two quick pinches | Jump to hot cue 1 | | Within 350 ms |
| Index point + 600 ms dwell | Click fallback | Index tip is a cursor over the mixer UI | Visible dwell ring |
| Open palm facing camera, 1 s | Global freeze | Locks all gesture input until repeated | Lock icon shown |

Signal rules for all gestures:
- One Euro filter (minCutoff about 1.0, beta about 0.007, both in config).
- Ignore hands with presence confidence under 0.6 and hands touching the frame edge.
- Tracking loss freezes every value. Never jump a value to 0 or reset it.
- First-run calibration (about 20 s, re-runnable from settings): user raises and lowers each hand comfortably; store the reach range so vertical travel maps to the full 0-100%.
- Camera: getUserMedia at 640x480, 30 fps, in the Mixer page. Frames go to the worker via createImageBitmap. Target 25+ fps detection with two hands. Show fps and tracking status in the overlay; warn when the image is too dark.
- The Mixer tab must be the visible tab for the camera to run smoothly. If it is hidden, pause gesture input, freeze values, and show a banner when the user comes back.
- Settings page: remap any gesture to any control, adjust every threshold, turn individual gestures off, choose left/right deck mapping. Save and load named presets.

## 7. Master recording
- Off by default. Starting it shows a notice that recordings are for personal use only.
- In-tab audio mode: when the user clicks Record, capture each deck tab with chrome.tabCapture stream IDs (user gesture), mix them in the mixer's AudioContext into a MediaStreamDestination, play it back so nothing goes silent, and record with MediaRecorder (audio/webm; opus). Save with chrome.downloads only if the user accepts the permission; otherwise offer the file as a blob link from the Mixer page.
- In fallback mode, the mix already lives in the mixer's AudioContext: record that directly.
- Show elapsed time and a level meter while recording.

## 8. Mixer UI
- Dark theme, built for big screens and readable from about 1.5 m away while gesturing.
- Layout: track list (left), 2-4 deck panels (centre: title, thumbnail, time, play/pause, cue buttons, volume fader, EQ knobs with kill buttons, filter knob, tempo slider, BPM, key-lock toggle, level meter), crossfader (bottom centre), camera preview with ghost-hand overlay (corner, resizable), recording controls (top bar).
- Whichever control a gesture is currently driving lights up, and its value is shown big while it changes.
- Keyboard shortcuts for everything (space = play/pause focused deck, Q/A W/S E/D = EQ kills, arrow keys = crossfader, etc.), listed in a help overlay (press ?).
- Handle edge cases visibly: tab closed (deck goes empty), tab navigated to a new video (deck updates), ad playing (deck shows AD badge and auto-ducks to silence until the ad ends, then restores the previous volume), "Are you still watching?" dialog (auto-dismiss via the adapter), YouTube autoplay (turn it off for assigned tabs).
- Onboarding on first open: 3 short screens (assign tabs, enable camera, calibrate) plus the gesture cheat sheet.

## 9. Quality bar
- Unit tests (Vitest): One Euro filter, gesture classifier and clutch state machine (using recorded synthetic landmark sequences in tests/fixtures/), equal-power crossfader math, filter knob mapping, BPM estimator on generated click tracks, protocol validation.
- npm run build produces a dist/ that loads unpacked in Chrome without errors or CSP warnings.
- npm run test, npm run lint and npm run typecheck all pass.
- No main-thread blocking above 50 ms during normal use; detection runs in the worker.
- Write docs/TESTING.md: a step-by-step manual test checklist I can run in Chrome covering every feature and edge case above, including what I should see and hear.
- Write README.md: what it is, install (npm install, npm run setup-mediapipe, npm run build, load dist/ via chrome://extensions with Developer mode on), usage, gesture cheat sheet, keyboard shortcuts, known limitations (approximate loops and BPM, YouTube DOM changes, ads).
- Use git: initialise the repo and commit at sensible milestones with clear messages.

## 10. How to work
- Order your own work: scaffold and manifest -> protocol and storage -> service worker -> YouTube adapter and deck agent -> mixer UI with mouse control -> gesture worker and engine -> gesture-to-control wiring and overlay -> EQ/filter/tempo/BPM/cues -> 4 decks, effects, recording -> settings, presets, calibration, onboarding -> tests, docs, polish.
- You cannot see my camera or hear audio, so build small self-checks where you can: a hidden debug panel in the Mixer (press Ctrl+Shift+D) that shows each deck's audio mode, analyser levels, message round-trip latency, worker fps and raw gesture state. This is how I will report problems to you.
- When finished, give me: (1) a summary of what was built, (2) anything you could not complete or verify, (3) exactly what I should test first in Chrome, in order.
