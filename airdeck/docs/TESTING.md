# AirDeck: manual test checklist (Chrome)

Run this top to bottom in a fresh Chrome profile. Each step says what to do, what you should
**see** and what you should **hear**. If something is off, open the debug panel
(**Ctrl+Shift+D**), click **Copy report**, and paste the report into your bug note.

Automated coverage, for reference: `npm test` (63 unit tests: gesture engine, classifier, One Euro
filter, crossfader/filter math, BPM, protocol). `npm run smoke` drives the built extension in
Chromium against a simulated YouTube page (27 checks). Neither can see your camera or hear your
speakers, which is what this list is for.

## 0. Setup

- [ ] `npm install`, `npm run setup-mediapipe`, `npm run build` finish without errors. The last line
      reads `check-dist: OK (no remote URLs, MediaPipe assets bundled, CSP as specified)`.
- [ ] `chrome://extensions` → Developer mode → **Load unpacked** → `dist/`.
      **See:** AirDeck card with no "Errors" button. Click "service worker" → console shows
      `[AirDeck SW] service worker started` and nothing red.
- [ ] Open 3 YouTube videos in tabs of the same window (music with a clear beat helps, e.g. house
      at 120–128 BPM). Start at least one playing.
- [ ] Use headphones or speakers at a moderate volume.

## 1. Mixer tab and onboarding

- [ ] Click the AirDeck toolbar button. **See:** a new "AirDeck Mixer" tab with a dark UI and the
      onboarding dialog "Welcome to AirDeck · 1 · Assign tabs to decks". It says how many YouTube
      tabs were found.
- [ ] Switch to a YouTube tab and click the toolbar button again. **See:** the existing Mixer tab
      comes to the front (no second Mixer tab).
- [ ] Onboarding step 2 → **Enable camera** → Chrome asks for camera permission → Allow.
      **See:** "✓ Camera on" and a camera preview (mirrored like a mirror) bottom right.
- [ ] Step 3 → **Skip for now** → cheat sheet → **Start mixing**. Reload the Mixer: onboarding does
      not come back. (Settings → Decks → "Show onboarding again" re-opens it.)

## 2. Track list

- [ ] **See:** each YouTube watch tab of this window as a card with title, channel, duration
      and ▶ playing / ❚❚ paused. Thumbnails appear for videos that have rendered a frame
      (captured locally); others show a letter.
- [ ] Open another YouTube video in a new tab. **See:** it appears within about a second. Close it:
      it disappears.
- [ ] A YouTube tab in a _different_ window does not appear.

## 3. Decks with mouse

- [ ] Click **→ A** on track 1, **→ B** on track 2. **See:** deck panels show title, channel,
      "In-tab audio", time, and the track card says "On A" / "On B".
      In the YouTube tabs the autoplay toggle (bottom of the player) is now **off**.
- [ ] **Play/pause** each deck. **Hear:** the track starts and stops. Time counts up.
- [ ] Drag the seek bar. **Hear:** the jump.
- [ ] Volume fader: drag down to 0. **Hear:** that deck fades out smoothly (no click).
      **See:** its level meter drops to nothing.
- [ ] EQ knobs (drag up/down, scroll, or focus + arrow keys; double-click resets):
      LOW down → less bass; HIGH down → duller; MID down → hollow. Values show in dB.
- [ ] **KILL** buttons: LOW KILL → bass gone instantly but smoothly; click again → bass back.
- [ ] FILTER knob: turn left → lowpass sweep (muffled down to ~200 Hz, label "LP …"); centre →
      "OFF" (unchanged sound); turn right → highpass (thin, label "HP …"). No clicks when
      crossing the centre.
- [ ] ECHO up → repeating echoes (dotted eighths once a BPM is found). REVERB up → room tail.
      Back to 0 → dry.
- [ ] TEMPO slider: moves ±8% (label shows e.g. "TEMPO 3.2%"); **hear** it speed up with the same
      key while 🔒 KEY is on. Turn key lock off → pitch rises with tempo. Double-click → 0%.
- [ ] − / + nudge: a short push slower/faster (~0.3 s), then smoothly back.
- [ ] BPM: after ~5–10 s of playback a value appears with "≈" and confidence bars. For a steady
      house track it should be within a few BPM of the real tempo (half/double happens; that is a
      known limitation). Change the tempo slider: the shown (effective) BPM follows.
- [ ] **TAP** 4+ times in time with the beat → BPM shows "(tapped)". **re-detect** clears it.
- [ ] Hot cues: click **1** (shows "set") → it stores the position (pad turns pink with the time).
      Later click **1** → **hear** a jump back. Shift+click sets it anew, Alt+click deletes.
      Reload the YouTube tab, re-assign it: the cues are still there (stored per video).
- [ ] **⟳ 4** loops 4 beats (approximate; may overshoot slightly). Click again to release.
- [ ] Crossfader (bottom): far left → only A; far right → only B; centre → both at equal
      loudness (labels show A 71% / B 71%: equal power). No dip in loudness while sweeping.
- [ ] Deck "Crossfader side" A / THRU / B: set deck A to THRU → A ignores the crossfader.

## 4. Keyboard

- [ ] Press **?** → help overlay lists all shortcuts and gestures. Esc closes it.
- [ ] Click deck A (blue outline = focused), **Space** play/pause; **1**/**2** switch focus.
- [ ] **Q W E** toggle low/mid/high kill on deck A; **A S D** on deck B (the KILL buttons light).
- [ ] **← →** move the crossfader, Shift for fine steps, **Home/End** to the ends.
- [ ] **↑ ↓** volume, **Z X C** filter, **R F / T G / Y H** EQ, **, . /** tempo, **[ ]** nudge,
      **B** tap, **K** key lock, **5–8** hot cues, **L** loop, **V / N** echo / reverb,
      **P** camera, **O** settings.

## 5. Edge cases

- [ ] **Tab closed:** close deck B's YouTube tab. **See:** deck B becomes "Empty deck" right away.
- [ ] **Navigate to a new video** in deck A's tab (click a suggested video). **See:** deck A's title
      updates within ~1 s. Audio is still controlled (volume fader works), cues reset to the new
      video's cues, BPM re-detects.
- [ ] **Ad:** when an ad plays on an assigned tab, **see** the yellow "AD · muted" badge.
      **Hear** silence from that deck. When the ad ends, the deck returns to its previous volume.
- [ ] **"Are you still watching?"** (appears after long sessions): the dialog is dismissed
      automatically; a toast says so. Hard to trigger on demand.
- [ ] **Autoplay:** in an assigned tab, turn YouTube autoplay back on. Within ~1 s AirDeck turns it
      off again.
- [ ] **Extension reload:** reload AirDeck in chrome://extensions, then reload the Mixer.
      Decks reconnect. If a deck says "In-tab audio unavailable", reload that YouTube tab (or use
      "Enable audio for this deck").
- [ ] **Service-worker restart:** chrome://extensions → AirDeck → "service worker" → stop
      it (or wait ~30 s idle). Use the Mixer again: assignments are intact (registry in session
      storage).

## 6. Tab-capture fallback

To force it: **Settings → Decks → Audio mode for new decks: Always tab capture**, then eject a deck
(⏏) and load the track again.

- [ ] **See:** "This deck is set to tab-capture mode." and **Enable audio for this deck**.
- [ ] Click it. Either:
  - it works immediately (mode label "Tab capture (processed in Mixer)"), or
  - **see** the hint "switch to that YouTube tab and click the AirDeck toolbar button once". Do that.
    **See:** AirDeck comes back to the Mixer, mode is "Tab capture (processed in Mixer)".
- [ ] **Hear:** the track continues (now played by the Mixer). EQ, kills, filter, volume and
      crossfader all still work. The level meter moves. Debug panel: mode `capture`, ctx `mixer`.
- [ ] "Switch back to in-tab audio" returns to normal. Set the setting back to Automatic.
- [ ] The log in the debug panel says which mode each deck uses (`audio mode -> …`).

## 7. Camera and gestures

Stand ~1–1.5 m from the camera with good front light. Keep the Mixer tab visible.

- [ ] **See** the preview with coloured skeletons: teal = left hand, pink = right hand, label like
      "L · pinch". Large faint ghost hands follow you over the whole Mixer.
- [ ] Status line shows **fps** (green at 25+) and GPU/CPU. Below 15 fps it turns red. Debug panel
      shows inference time.
- [ ] Cover the camera or dim the room: "The image is too dark…" warning.
- [ ] **Calibrate** (camera panel or Settings): raise only your left hand 2 s, then move each hand
      up/down 8 s. **See:** "✓ Calibration saved" with your reach. If your left hand showed up as
      "R" before, it is now correct (label swap).
- [ ] **Pinch + up/down (left hand):** deck A's volume follows, relative to where you pinched; the
      VOL area lights up amber and a big "Deck A · Volume 63%" readout appears. Tiny wobbles do
      nothing. Release → the value stays. Move your open hand → nothing changes.
- [ ] Same with the right hand for deck B.
- [ ] **Pinch + rotate wrist:** filter knob lights and sweeps (LP one way, HP the other). Through the
      centre it sticks at OFF for a few degrees before continuing.
- [ ] **Both hands pinch, hold, move left/right together:** the crossfader follows. Pinching both
      for less than ~0.15 s does nothing.
- [ ] **Fist ~0.5 s:** that deck toggles play/pause once. A quick fist does nothing.
- [ ] **Three fingers up (index+middle+ring), move down:** LOW KILL on; move up: off.
- [ ] **Pinch + quick flick right/left:** "nudge +/−" shows, tempo pushes for ~0.3 s. A slow drag
      does not nudge.
- [ ] **Two quick pinches:** hot cue 1 (sets it if empty, otherwise jumps).
- [ ] **Point with the index finger:** an amber ring cursor follows your fingertip; hold still
      0.6 s over a button → the ring fills and the button is clicked.
- [ ] **Open palm to the camera 1 s:** "🔒 Gestures frozen" badge + lock on the preview; all
      gestures are ignored. Open palm 1 s again → unlocked. Back of the hand does not freeze.
- [ ] **Tracking loss:** while pinching and moving, drop the hand out of view. The value stays
      exactly where it was (never jumps to 0).
- [ ] **Hidden Mixer:** switch to another tab for a few seconds, come back. **See:** a banner
      "Gesture input was paused while the Mixer tab was hidden…". Nothing changed while away.
- [ ] **Decks C/D:** Settings → Decks → 4 decks. Load tracks on C/D. Press **L** on deck C: your
      left hand now drives C (badge "✋ Left hand" moves to C).

## 8. Settings and presets

- [ ] **Gestures tab:** uncheck "Fist held" → fists do nothing. Remap "Pinch + move up/down" to
      "High EQ" → pinch up/down now moves the HIGH knob. Reset to defaults.
- [ ] **Thresholds tab:** every threshold has a slider; changed ones turn amber. E.g. set "Fist hold"
      to 1200 ms → a fist needs longer. "Reset all thresholds".
- [ ] **Decks tab:** deck count 2/3/4, hand → deck mapping, crossfader side per deck, audio mode, key
      lock default, ghost hands on/off, handedness swap, calibration re-run / clear.
- [ ] **Presets tab:** save "test", change something, load "test" → restored. Delete it.

## 9. Recording

- [ ] Top bar **● Record mix** → **see** the notice "Recordings are for personal use only."
      → **● Start recording**.
- [ ] If a deck tab could not be captured directly, the top bar shows "N deck(s) waiting: click the
      AirDeck toolbar button on each deck tab". Do so for each deck tab; you return to the Mixer
      each time and the count drops.
- [ ] **See:** pulsing red dot, elapsed time counting, a moving level meter and the file size.
      **Hear:** everything as before (captured tabs are played back by the Mixer).
- [ ] Mix for ~30 s, **■ Stop**. **See:** "Mix ready (… KB/MB)", an audio player, **Save .webm**.
- [ ] Play it in the inline player: **hear** your mix including EQ/filter moves.
- [ ] **Save .webm** → Chrome asks for the "Manage your downloads" permission. Allow → a Save dialog
      for `airdeck-mix-<date>.webm`. Deny → a **Download link** appears instead and works.
- [ ] After stopping, the YouTube tabs play through their own output again.

## 10. Privacy and performance

- [ ] DevTools on the Mixer → Network tab, reload, use everything for a minute: only
      `chrome-extension://` requests (and `blob:`). No requests to Google or anywhere else.
- [ ] Debug panel → "main-thread long tasks (>50 ms)" stays at 0 or close during normal use (a
      few during startup are expected).
- [ ] With two hands in view, fps should be 25+ on a recent laptop. If fps is low on GPU, the
      worker benchmarks CPU automatically and keeps the faster one (status shows GPU/CPU).

## Reporting a problem

Press **Ctrl+Shift+D** → **Copy report** and paste it, plus which step above failed and what
you saw/heard instead. The report contains each deck's audio mode, levels, round-trip latency,
BPM, worker fps/inference time, raw gesture state and the last 60 log lines (which can include
YouTube video IDs). It never contains camera images.
