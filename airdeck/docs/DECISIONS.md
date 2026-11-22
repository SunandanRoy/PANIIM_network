# AirDeck: decision log

Non-obvious decisions made while building AirDeck, newest last. Each entry: what, why, consequences.

## D-001 Project location and git

The session started inside an unrelated repository (`PANIIM_network`, which has its own `CLAUDE.md`
with different rules). Overwriting that file or re-initialising that repo would destroy another
project's state, so AirDeck lives in a self-contained `airdeck/` folder with its own `CLAUDE.md` (the
spec, verbatim), `package.json`, lockfile and `.gitignore`. Commits are made on the session branch
of the enclosing repository instead of a nested `git init`: a nested repo could not be pushed, and the
cloud container is ephemeral. To split it out later: `git subtree split -P airdeck -b airdeck`.

## D-002 Toolchain versions

Vite 6, @crxjs/vite-plugin 2.7, React 19, Vitest 3, TypeScript 5.9, ESLint 9 (flat config). These
are well-trodden together. TypeScript 7 (native) was skipped because typescript-eslint support is newer.

## D-003 MediaPipe version pinned to 0.10.35 (not 1.x)

`@mediapipe/tasks-vision` 1.x contains a usage logger that POSTs to `odml.pa.googleapis.com` every
60 s, with no option to disable it. That violates "the extension makes no network calls at all".
0.10.35 has the same HandLandmarker API without the logger, so it is pinned exactly (`-E`).
Defense in depth: the gesture worker replaces `fetch`/`XMLHttpRequest` with versions that refuse
any non-extension URL, and `scripts/check-dist.mjs` (run by `npm run build`) fails the build if a
remote URL or a known telemetry endpoint appears in the bundle.

## D-004 Module worker + module wasm loader

The gesture worker is an ES module worker (Vite's default). MediaPipe's classic loader uses
`importScripts`, which module workers lack; `FilesetResolver.forVisionTasks(base, true)` selects
`vision_wasm_module_internal.js`, which MediaPipe loads with dynamic `import()`. Only those two
files (+ the model) are copied into `public/mediapipe/`. Chrome supports wasm SIMD, so the no-SIMD
build is not shipped.

## D-005 Thumbnails are captured locally, not loaded from i.ytimg.com

Loading `https://i.ytimg.com/...` thumbnails from the Mixer would be a network call made by the
extension. Instead the deck agent draws the current video frame into a 160x90 canvas and returns a
JPEG data URL. Tabs that have not rendered a frame yet show a letter placeholder.

## D-006 Mixer talks to deck tabs directly over `chrome.tabs.connect`

The spec asks for a `chrome.runtime` Port to each deck agent. The Mixer (an extension page) opens
it with `chrome.tabs.connect(tabId)`, so commands do not hop through the service worker. Lower
latency, and the SW can sleep. The SW still owns the registry and the track list.

## D-007 State is polled by the Mixer (~15 Hz), not pushed on a timer

Background tabs throttle timers to ~1/s. The Mixer (foreground) sends `getState` every 66 ms and
the agent answers from the message handler, so the agent is purely event-driven (Port messages,
media events, MutationObservers). It also pushes state immediately on play/pause/ad changes. The
tempo-nudge "ramp back" and seek-based loops are stepped on these polls/`timeupdate` events, never
`setTimeout`.

## D-008 BPM from raw analyser samples, pre-fader

A dedicated pre-EQ, pre-fader `AnalyserNode` (fftSize 32768, ~0.7 s of history) is read on each
poll; only the samples produced since the previous poll (measured on the AudioContext clock) are
fed to the estimator. So BPM ignores fader moves and kills, and irregular polls do not
double-count. The estimator: 100 Hz onset envelope (log-energy rises, full band + 150 Hz low band),
twice smoothed, autocorrelation over a 10 s window with a mild 120 BPM prior and an octave check
that prefers the faster tempo when the half lag is nearly as periodic. Range 70-180 BPM. Tested on
click tracks from 90 to 174 BPM at 44.1 and 48 kHz (within 1.5 BPM).

## D-009 Never route a video into a suspended AudioContext

`createMediaElementSource` permanently re-routes the element. If the tab's AudioContext is
suspended (autoplay policy, no user activation in that tab), the video would go silent. The agent
only creates the source once the context is running; otherwise it reports `suspended`, resumes on
the first pointer/key event in that tab, and the Mixer offers the tab-capture fallback.

## D-010 Tab-capture fallback flow

The Mixer first calls `chrome.tabCapture.getMediaStreamId({targetTabId, consumerTabId})` itself
from the button's click (user gesture). Chrome may refuse capturing a tab the extension was not
invoked on. Then the Mixer "arms" that tab via the SW and asks the user to click the AirDeck
toolbar button on it; the action click is a gesture on that tab, so the SW obtains the stream ID
there (as the spec describes) and hands it to the Mixer. In capture mode the agent sets its own
chain to neutral (unity, flat EQ, filter off) so processing happens once, in the Mixer.

## D-011 Re-injection / extension reload

After an extension reload, the old content script is orphaned but its MediaElementSource still owns
the `<video>`; a new one cannot be created. New agents dispatch an `airdeck-takeover-request` DOM
event; old agents go neutral. The new agent then reports `failed`, and the UI suggests tab capture
or reloading the YouTube tab.

## D-012 DJ filter type switch

A single BiquadFilter cannot change `type` on the audio clock. At the centre the knob maps to a
lowpass at 20 kHz (bypass). When the knob crosses the centre, the type changes at the new type's
transparent frequency (LP 20 kHz / HP 20 Hz) and then sweeps with `setTargetAtTime`. A small
±0.02 dead band at centre plus the gesture's 8° hysteresis keeps it from flapping.

## D-013 Gesture filtering in pixel units, classification on raw landmarks

One Euro (minCutoff 1.0, beta 0.007) is defined for pixel-scale signals; on normalised 0..1
coordinates beta 0.007 would do nothing. Landmarks are filtered in 640x480 pixel units. Pose
_classification_ (pinch, fist, ...) uses the raw landmarks: filtering delayed quick pinches by
several frames, breaking the 350 ms double pinch. Pinch hysteresis (0.35 on / 0.5 off, in
hand-scale units) plus a 30 ms confirm time debounce transitions. Hand _movement_ is measured at
the wrist, which does not shift as the fingers close.

## D-014 Relative mappings everywhere, including the crossfader

Volume, filter and crossfader all map relative to the value when the clutch engaged ("soft
takeover"), so nothing jumps when a gesture starts. For the crossfader that means the midpoint of
the two pinch points moves the fader relative to where both pinches engaged (sensitivity 1.6),
rather than mapping the absolute midpoint.

## D-015 Axis lock for a single-hand pinch

Pinch + up/down (volume) and pinch + rotate (filter) share the clutch. A pinch starts "pending"
and locks to whichever axis moves first past a threshold (3% of frame height, or 12° roll). The
other axis is ignored until release. The rotation lock also covers the 8° centre hysteresis when
starting from centre.

## D-016 Handedness

Current MediaPipe docs say labels refer to the subject's real hands for un-mirrored input. Older
releases behaved the opposite way. Rather than guessing, calibration step 1 asks for the left hand
and stores `handednessSwap`. It can also be flipped in Settings. When both hands get the same label,
their screen position decides.

## D-017 Palm-facing test

"Open palm facing the camera" uses the sign of the 2D cross product (wrist→index MCP) ×
(wrist→pinky MCP) in the mirrored view, which flips when the back of the hand faces the camera.
The expected sign is a setting (`palmFacingSign`) in case a camera inverts it.

## D-018 Keyboard map

Spec: "Q/A W/S E/D = EQ kills". Read as columns per band: Q/W/E = low/mid/high kill on the
left-hand deck, A/S/D = low/mid/high kill on the right-hand deck (A/B by default, following the
hand mapping). Full list in the help overlay and README.

## D-019 Volume taper and EQ ranges

Fader gain = v² (close to perceptual). EQ knobs: centre flat, -26 dB at minimum, +6 dB at maximum;
a kill forces -40 dB (BiquadFilter's practical floor for shelves).

## D-020 Recording graph

All Mixer-side audio (fallback decks and record-only tab captures) sums into one master gain that
feeds both the speakers and, while recording, a MediaStreamDestination for MediaRecorder
(`audio/webm;codecs=opus`, 192 kbps). In-tab decks are captured _after_ their in-tab processing
(tab output), so the recording sounds like what you hear. Saving uses `chrome.downloads` only after
the user grants the optional `downloads` permission; otherwise a blob link is shown.

## D-021 Minimum Chrome 124

Vertical `<input type="range">` via `writing-mode: vertical-lr` (used for the volume faders) needs
Chrome 124.

## D-022 No extra runtime dependencies

Only `react`, `react-dom` and `@mediapipe/tasks-vision`. State uses a 60-line
`useSyncExternalStore` store, icons are generated by a script, and no UI library is used.

## D-023 Tab capture really needs the toolbar click (verified)

Verified in Chromium: `getMediaStreamId` from the Mixer fails with "Extension has not been invoked
for the current page (see activeTab permission)" for a YouTube tab the user never clicked the
extension on. So D-010's toolbar-click path is the normal route for the fallback and for recording
in-tab decks, not an edge case. The UI says exactly what to click. The grant lasts until that tab
reloads, so later captures of the same tab work directly.

## D-024 Automated browser smoke test

`npm run smoke` loads `dist/` into Playwright's Chromium (new headless, fake camera,
`--autoplay-policy=no-user-gesture-required`). It answers `https://www.youtube.com/*` with a minimal
fake watch page playing a generated 120 BPM click track. It checks the real extension end to end
(service worker, content script, ports, Web Audio graph, BPM, ad ducking, cues, camera worker,
recording, fallback UI) and fails on console errors or any request to an external host. It
complements, and does not replace, docs/TESTING.md: it cannot see hands or hear audio, and it
cannot click the toolbar button.

## D-025 Delegate benchmark in the worker

"GPU delegate with automatic CPU fallback" is implemented in two parts. The CPU delegate is used if
GPU initialisation throws. Also, after a 20-frame warm-up, if the median inference time exceeds
45 ms, the other delegate is created, measured, and the faster one kept. This avoids a slow
software-GL "GPU" path (seen in headless Chromium: ~120-170 ms per frame).

## D-026 Second landmarker in one worker; MediaPipe log lines

MediaPipe loads its module loader with `import()`, which runs only once per worker, and then clears
`self.ModuleFactory`. A second `createFromOptions` in the same worker (CPU fallback after a GPU
failure, or the delegate benchmark) then failed with "ModuleFactory not set". The worker now
restores `ModuleFactory` from the cached module's default export before each create. Verified in
Chromium: the benchmark measured GPU (software GL) 117-150 ms vs CPU 34-46 ms and switched to CPU.
MediaPipe also prints informational glog lines (e.g. "INFO: Created TensorFlow Lite XNNPACK
delegate") through `console.error`, which Chrome would list as extension errors. The worker routes
lines starting with `INFO:`, `I0000` or `W0000` to `console.debug`. Real errors are untouched.
