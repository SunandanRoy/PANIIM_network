/**
 * Mixer controller: the single place where UI, keyboard and gestures turn into actions.
 * Talks to the service worker (runtime messages) and to each deck tab (chrome.tabs.connect Port).
 */
import {
  CUE_COUNT,
  DECK_IDS,
  DEFAULT_PARAMS,
  PORT_DECK,
  clamp01,
  parseAgentMessage,
  parseSwBroadcast,
  type AgentCommand,
  type AgentMessage,
  type DeckId,
  type DeckParams,
  type ParamName,
  type Registry,
  type SwRequest,
  type SwResponse,
} from '../shared/protocol';
import { loadSettings, saveSettings, type Settings } from '../shared/storage';
import { crossfadeGain, tempoToRate } from '../audio/mapping';
import { TapTempo } from '../audio/bpm';
import { MixerAudio } from '../audio/master-recorder';
import { store, type DeckUi } from './store';

const POLL_MS = 66; // ~15 Hz state polling
const CAPTURE_HINT =
  'Chrome only allows capturing a tab after you click the extension on it: switch to that YouTube tab and click the AirDeck toolbar button once. AirDeck will come straight back.';

class Controller {
  private ports = new Map<DeckId, chrome.runtime.Port>();
  private sentAt = new Map<DeckId, Map<number, number>>();
  private seq = 0;
  private taps = new Map<DeckId, TapTempo>();
  private reconnectTimers = new Map<DeckId, ReturnType<typeof setTimeout>>();
  private pollTimer: ReturnType<typeof setInterval> | undefined;
  private recTimer: ReturnType<typeof setInterval> | undefined;
  private _audio: MixerAudio | null = null;

  get audio(): MixerAudio {
    if (!this._audio) this._audio = new MixerAudio();
    return this._audio;
  }

  async init(): Promise<void> {
    const settings = await loadSettings();
    store.set({ settings, overlay: settings.onboardingDone ? 'none' : 'onboarding' });
    chrome.runtime.onMessage.addListener((raw: unknown, sender) => {
      if (sender.id !== chrome.runtime.id) return false;
      const msg = parseSwBroadcast(raw);
      if (!msg) return false;
      switch (msg.type) {
        case 'tracksChanged':
          void this.refreshTracks();
          break;
        case 'registry':
          this.reconcile(msg.registry);
          break;
        case 'captureStream':
          void this.onCaptureStream(msg.tabId, msg.streamId, msg.purpose);
          break;
        case 'captureError':
          store.log(`capture error for tab ${msg.tabId}: ${msg.message}`);
          store.set({ toast: `Tab capture failed: ${msg.message}` });
          break;
      }
      return false;
    });
    const hello = await this.sw({ type: 'mixerHello' });
    if (hello.ok) {
      store.set({ mixerTabId: hello.mixerTabId ?? null });
      if (hello.registry) this.reconcile(hello.registry);
    }
    await this.refreshTracks();
    this.pollTimer = setInterval(() => this.poll(), POLL_MS);
    store.set({ ready: true });
    store.log('mixer ready');
  }

  dispose(): void {
    clearInterval(this.pollTimer);
    clearInterval(this.recTimer);
    for (const p of this.ports.values()) p.disconnect();
  }

  // ---------------- service worker ----------------

  private async sw(req: SwRequest): Promise<SwResponse> {
    try {
      const res = (await chrome.runtime.sendMessage(req)) as SwResponse | undefined;
      return res ?? { ok: false, error: 'no response' };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async refreshTracks(): Promise<void> {
    const res = await this.sw({ type: 'listTracks' });
    if (res.ok && res.tracks) store.set({ tracks: res.tracks });
  }

  focusTab(tabId: number): void {
    void this.sw({ type: 'focusTab', tabId });
  }

  // ---------------- settings ----------------

  async updateSettings(patch: Partial<Settings> | ((s: Settings) => Settings)): Promise<void> {
    const cur = store.get().settings;
    const next = typeof patch === 'function' ? patch(cur) : { ...cur, ...patch };
    store.set({ settings: next });
    await saveSettings(next);
    if (next.xfAssign !== cur.xfAssign) this.applyCrossfader();
  }

  // ---------------- deck assignment ----------------

  async assign(deck: DeckId, tabId: number | null): Promise<void> {
    if (tabId === null) {
      this.send(deck, { type: 'release' });
      this.audio.detach(deck);
    }
    const res = await this.sw({ type: 'assignDeck', deck, tabId });
    if (res.ok && res.registry) this.reconcile(res.registry);
  }

  /** Brings ports in line with the registry (handles closed tabs, reassignment, restarts). */
  private reconcile(registry: Registry): void {
    for (const d of DECK_IDS) {
      const want = registry[d];
      const cur = store.get().decks[d];
      if (cur.tabId === want) {
        if (want !== null && !this.ports.has(d)) this.connect(d, want);
        continue;
      }
      // tab changed or removed
      this.disconnect(d);
      this.audio.detach(d);
      const keyLock = store.get().settings.keyLockDefault ? 1 : 0;
      store.updateDeck(d, {
        tabId: want,
        connected: false,
        state: null,
        mode: 'none',
        captureActive: false,
        captureHint: null,
        rttMs: null,
        tapBpm: null,
        mixerBpm: null,
        params: { ...DEFAULT_PARAMS, keyLock, xfGain: this.xfGainFor(d) },
      });
      if (want === null && cur.tabId !== null)
        store.log(`deck ${d}: tab ${cur.tabId} gone, deck is empty`);
      if (want !== null) this.connect(d, want);
    }
  }

  private connect(deck: DeckId, tabId: number): void {
    let port: chrome.runtime.Port;
    try {
      port = chrome.tabs.connect(tabId, { name: PORT_DECK });
    } catch (e) {
      store.log(`deck ${deck}: connect failed ${String(e)}`);
      return;
    }
    this.ports.set(deck, port);
    this.sentAt.set(deck, new Map());
    port.onMessage.addListener((raw: unknown) => {
      const msg = parseAgentMessage(raw);
      if (msg) this.onAgent(deck, msg);
    });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError; // reading it silences "Unchecked runtime.lastError"
      if (this.ports.get(deck) !== port) return;
      this.ports.delete(deck);
      store.updateDeck(deck, { connected: false });
      // Tab reloading or the agent not injected yet: retry while the tab is still assigned.
      clearTimeout(this.reconnectTimers.get(deck));
      this.reconnectTimers.set(
        deck,
        setTimeout(() => {
          const d = store.get().decks[deck];
          if (d.tabId === tabId && !this.ports.has(deck)) this.connect(deck, tabId);
        }, 1000),
      );
    });
    const d = store.get().decks[deck];
    this.send(deck, {
      type: 'assign',
      deck,
      params: { ...d.params, xfGain: this.xfGainFor(deck) },
      audioMode:
        store.get().settings.audioModePref === 'capture' || d.captureActive ? 'capture' : 'auto',
    });
  }

  private disconnect(deck: DeckId): void {
    const p = this.ports.get(deck);
    this.ports.delete(deck);
    clearTimeout(this.reconnectTimers.get(deck));
    try {
      p?.disconnect();
    } catch {
      /* ignore */
    }
  }

  private send(deck: DeckId, cmd: AgentCommand): void {
    const p = this.ports.get(deck);
    if (!p) return;
    try {
      p.postMessage(cmd);
    } catch {
      this.ports.delete(deck);
    }
  }

  private onAgent(deck: DeckId, msg: AgentMessage): void {
    if (msg.type === 'log') {
      store.log(`deck ${deck}: ${msg.message}`);
      return;
    }
    if (msg.type === 'event') {
      this.onAgentEvent(deck, msg.event, msg.detail);
      return;
    }
    const sent = this.sentAt.get(deck);
    const t0 = sent?.get(msg.seq);
    const rtt = t0 !== undefined ? performance.now() - t0 : undefined;
    if (t0 !== undefined) sent?.delete(msg.seq);
    const prev = store.get().decks[deck];
    const s = msg.state;
    const patch: Partial<DeckUi> = { state: s, connected: true };
    if (rtt !== undefined) patch.rttMs = rtt;
    if (!prev.captureActive) patch.mode = s.audioMode;
    store.updateDeck(deck, patch);
  }

  private onAgentEvent(deck: DeckId, event: string, detail: string): void {
    // audioMode changes are already logged by the agent's own log message
    if (event !== 'audioMode') store.log(`deck ${deck}: ${event}${detail ? ` (${detail})` : ''}`);
    const d = store.get().decks[deck];
    switch (event) {
      case 'navigated':
        this.taps.get(deck)?.reset();
        store.updateDeck(deck, { tapBpm: null });
        this.audio.resetBpm(deck);
        void this.refreshTracks();
        break;
      case 'adStart':
        // The agent ducks its own graph; in capture mode the mixer ducks.
        if (d.captureActive) this.audio.setDuck(deck, true);
        break;
      case 'adEnd':
        if (d.captureActive) this.audio.setDuck(deck, false);
        break;
      case 'stillWatchingDismissed':
        store.set({ toast: `Deck ${deck}: dismissed YouTube's "still watching?" dialog` });
        break;
    }
  }

  private poll(): void {
    const s = store.get();
    for (const d of DECK_IDS) {
      const deck = s.decks[d];
      if (deck.tabId === null || !this.ports.has(d)) continue;
      const seq = ++this.seq;
      const sent = this.sentAt.get(d);
      if (sent) {
        sent.set(seq, performance.now());
        if (sent.size > 50) sent.delete(sent.keys().next().value as number);
      }
      this.send(d, { type: 'getState', seq });
      if (deck.captureActive) {
        const playing = !!deck.state && !deck.state.paused && !deck.state.isAd;
        const a = this.audio.analyse(d, playing);
        if (a) {
          store.updateDeck(d, {
            mixerRms: a.rms,
            mixerPeak: a.peak,
            mixerBpm: a.bpm,
            mixerBpmConfidence: a.confidence,
          });
        }
      }
    }
  }

  // ---------------- transport ----------------

  togglePlay(deck: DeckId): void {
    const d = store.get().decks[deck];
    if (!d.tabId) return;
    void this._audio?.resume();
    this.send(deck, { type: d.state?.paused === false ? 'pause' : 'play' });
  }

  seek(deck: DeckId, time: number): void {
    this.send(deck, { type: 'seek', time });
  }

  setCue(deck: DeckId, index: number): void {
    this.send(deck, { type: 'setCue', index });
  }

  deleteCue(deck: DeckId, index: number): void {
    this.send(deck, { type: 'deleteCue', index });
  }

  /** Jumps to a cue, or sets it if it is empty (like a DJ hot-cue pad). */
  hotCue(deck: DeckId, index: number): void {
    const c = store.get().decks[deck].state?.cues[index];
    if (typeof c === 'number') this.send(deck, { type: 'jumpToCue', index });
    else this.setCue(deck, index);
  }

  cueStep(deck: DeckId, dir: number): void {
    const st = store.get().decks[deck].state;
    if (!st) return;
    const set = st.cues
      .map((c, i) => ({ c, i }))
      .filter((x): x is { c: number; i: number } => typeof x.c === 'number')
      .sort((a, b) => a.c - b.c);
    const target =
      dir > 0
        ? set.find((x) => x.c > st.currentTime + 0.5)
        : [...set].reverse().find((x) => x.c < st.currentTime - 0.5);
    if (target) this.send(deck, { type: 'jumpToCue', index: target.i });
  }

  bpmOf(deck: DeckId): number | null {
    const d = store.get().decks[deck];
    return d.tapBpm ?? (d.captureActive ? d.mixerBpm : (d.state?.bpm ?? null));
  }

  /** Seek-based loop of N beats from now (approximate). */
  toggleLoop(deck: DeckId, beats = 4): void {
    const d = store.get().decks[deck];
    if (!d.state) return;
    if (d.state.loop) {
      this.send(deck, { type: 'clearLoop' });
      return;
    }
    const bpm = this.bpmOf(deck) ?? 120;
    const start = d.state.currentTime;
    this.send(deck, { type: 'setLoop', start, end: start + (beats * 60) / bpm });
  }

  clearLoop(deck: DeckId): void {
    this.send(deck, { type: 'clearLoop' });
  }

  nudge(deck: DeckId, direction: number): void {
    const amt = store.get().settings.gestureOverrides.nudgeAmount ?? 0.04;
    this.send(deck, { type: 'nudgeTempo', direction: Math.sign(direction) * amt });
  }

  tapTempo(deck: DeckId): void {
    let t = this.taps.get(deck);
    if (!t) {
      t = new TapTempo();
      this.taps.set(deck, t);
    }
    // Taps are made against what you hear (effective tempo); store the track's own BPM.
    const bpm = t.tap(performance.now());
    const rate = store.get().decks[deck].state?.playbackRate ?? 1;
    if (bpm !== null) store.updateDeck(deck, { tapBpm: bpm / rate });
  }

  clearTap(deck: DeckId): void {
    this.taps.get(deck)?.reset();
    store.updateDeck(deck, { tapBpm: null });
    this.send(deck, { type: 'resetBpm' });
    this.audio.resetBpm(deck);
  }

  // ---------------- params ----------------

  setParam(deck: DeckId, name: ParamName, value: number): void {
    const v =
      name.startsWith('kill') || name === 'keyLock' ? (value >= 0.5 ? 1 : 0) : clamp01(value);
    const d = store.get().decks[deck];
    if (d.params[name] === v) return;
    store.updateDeck(deck, { params: { ...d.params, [name]: v } });
    this.send(deck, { type: 'setParam', name, value: v });
    if (d.captureActive) this.audio.setParam(deck, name, v);
  }

  adjust(deck: DeckId, name: ParamName, delta: number): void {
    this.setParam(deck, name, store.get().decks[deck].params[name] + delta);
  }

  toggle(deck: DeckId, name: 'killLow' | 'killMid' | 'killHigh' | 'keyLock'): void {
    this.setParam(deck, name, store.get().decks[deck].params[name] >= 0.5 ? 0 : 1);
  }

  resetParam(deck: DeckId, name: ParamName): void {
    this.setParam(deck, name, DEFAULT_PARAMS[name]);
  }

  private xfGainFor(deck: DeckId): number {
    const s = store.get();
    return crossfadeGain(s.crossfader, s.settings.xfAssign[deck]);
  }

  setCrossfader(x: number): void {
    store.set({ crossfader: clamp01(x) });
    this.applyCrossfader();
  }

  private applyCrossfader(): void {
    for (const d of DECK_IDS) {
      if (store.get().decks[d].tabId !== null) this.setParam(d, 'xfGain', this.xfGainFor(d));
    }
  }

  focus(deck: DeckId): void {
    store.set({ focusedDeck: deck });
  }

  effectiveRate(deck: DeckId): number {
    const d = store.get().decks[deck];
    return d.state?.playbackRate ?? tempoToRate(d.params.tempo);
  }

  // ---------------- tab capture (fallback + recording) ----------------

  private async getStreamId(tabId: number): Promise<string> {
    const consumerTabId = store.get().mixerTabId ?? undefined;
    return chrome.tabCapture.getMediaStreamId({
      targetTabId: tabId,
      ...(consumerTabId !== undefined ? { consumerTabId } : {}),
    });
  }

  /** "Enable audio for this deck": must be called from a click handler (user gesture). */
  async enableCapture(deck: DeckId): Promise<void> {
    const d = store.get().decks[deck];
    if (d.tabId === null) return;
    void this.audio.resume();
    try {
      const id = await this.getStreamId(d.tabId);
      await this.startFallback(deck, id);
    } catch (e) {
      store.log(
        `deck ${deck}: direct capture refused (${e instanceof Error ? e.message : String(e)}); arming toolbar grant`,
      );
      await this.sw({ type: 'armCapture', tabId: d.tabId, purpose: 'fallback' });
      store.updateDeck(deck, { captureHint: CAPTURE_HINT });
    }
  }

  async disableCapture(deck: DeckId): Promise<void> {
    const d = store.get().decks[deck];
    this.audio.detach(deck);
    store.updateDeck(deck, { captureActive: false, captureHint: null });
    this.send(deck, { type: 'setAudioMode', mode: 'inTab' });
    if (d.tabId !== null) await this.sw({ type: 'disarmCapture', tabId: d.tabId });
    store.log(`deck ${deck}: tab capture off, back to in-tab audio`);
  }

  private async startFallback(deck: DeckId, streamId: string): Promise<void> {
    const d = store.get().decks[deck];
    // Tell the agent first so the tab output becomes neutral before we process it here.
    this.send(deck, { type: 'setAudioMode', mode: 'capture' });
    await this.audio.attach(deck, streamId, 'fallback', d.params);
    if (d.state?.isAd) this.audio.setDuck(deck, true);
    store.updateDeck(deck, { captureActive: true, captureHint: null, mode: 'capture' });
    store.log(`deck ${deck}: audio mode -> capture (tab audio processed in the Mixer)`);
  }

  private async onCaptureStream(
    tabId: number,
    streamId: string,
    purpose: 'fallback' | 'record',
  ): Promise<void> {
    const deck = DECK_IDS.find((d) => store.get().decks[d].tabId === tabId);
    if (!deck) return;
    try {
      if (purpose === 'fallback') await this.startFallback(deck, streamId);
      else await this.attachRecordCapture(deck, streamId);
    } catch (e) {
      store.log(`deck ${deck}: opening capture stream failed: ${String(e)}`);
      store.set({ toast: `Could not open tab audio for deck ${deck}` });
    }
  }

  // ---------------- recording ----------------

  /** Called from the "Start recording" button in the personal-use notice (user gesture). */
  async startRecording(): Promise<void> {
    await this.audio.resume();
    const waiting: number[] = [];
    for (const d of DECK_IDS) {
      const deck = store.get().decks[d];
      if (deck.tabId === null || deck.captureActive) continue; // fallback decks are already in the mix
      try {
        const id = await this.getStreamId(deck.tabId);
        await this.attachRecordCapture(d, id);
      } catch {
        waiting.push(deck.tabId);
        await this.sw({ type: 'armCapture', tabId: deck.tabId, purpose: 'record' });
      }
    }
    this.audio.startRecording();
    store.set((s) => ({
      overlay: 'none',
      recording: {
        ...s.recording,
        state: 'recording',
        startedAt: Date.now(),
        url: null,
        waitingTabs: waiting,
        error: null,
      },
    }));
    store.log(
      `recording started${waiting.length ? `; waiting for toolbar grant on tabs ${waiting.join(', ')}` : ''}`,
    );
    clearInterval(this.recTimer);
    this.recTimer = setInterval(() => {
      store.set((s) => ({ recording: { ...s.recording, sizeBytes: this.audio.recordedBytes() } }));
    }, 1000);
  }

  private async attachRecordCapture(deck: DeckId, streamId: string): Promise<void> {
    await this.audio.attach(deck, streamId, 'record', store.get().decks[deck].params);
    const tabId = store.get().decks[deck].tabId;
    store.set((s) => ({
      recording: {
        ...s.recording,
        waitingTabs: s.recording.waitingTabs.filter((t) => t !== tabId),
      },
    }));
    store.log(`deck ${deck}: captured for recording`);
  }

  async stopRecording(): Promise<void> {
    clearInterval(this.recTimer);
    const blob = await this.audio.stopRecording();
    for (const t of store.get().recording.waitingTabs)
      await this.sw({ type: 'disarmCapture', tabId: t });
    const old = store.get().recording.url;
    if (old) URL.revokeObjectURL(old);
    const url = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    store.set((s) => ({
      recording: {
        ...s.recording,
        state: 'done',
        url,
        filename: `airdeck-mix-${stamp}.webm`,
        sizeBytes: blob.size,
        waitingTabs: [],
      },
    }));
    store.log(`recording stopped (${(blob.size / 1e6).toFixed(2)} MB)`);
  }

  /** Save via chrome.downloads only if the user grants the optional permission. */
  async saveRecording(): Promise<'downloads' | 'link'> {
    const { url, filename } = store.get().recording;
    if (!url || !filename) return 'link';
    let granted = false;
    try {
      granted = await chrome.permissions.request({ permissions: ['downloads'] });
    } catch {
      granted = false;
    }
    if (granted && chrome.downloads) {
      await chrome.downloads.download({ url, filename, saveAs: true });
      return 'downloads';
    }
    return 'link';
  }

  discardRecording(): void {
    const { url } = store.get().recording;
    if (url) URL.revokeObjectURL(url);
    store.set((s) => ({
      recording: { ...s.recording, state: 'idle', url: null, filename: null, sizeBytes: 0 },
    }));
  }

  // ---------------- debug ----------------

  debugReport(): string {
    const s = store.get();
    return JSON.stringify(
      {
        when: new Date().toISOString(),
        version: chrome.runtime.getManifest().version,
        userAgent: navigator.userAgent,
        decks: DECK_IDS.map((d) => {
          const x = s.decks[d];
          return {
            deck: d,
            tabId: x.tabId,
            connected: x.connected,
            mode: x.mode,
            captureActive: x.captureActive,
            rttMs: x.rttMs !== null ? Math.round(x.rttMs * 10) / 10 : null,
            contextState: x.state?.contextState,
            rms: x.state?.rms,
            peak: x.state?.peak,
            audioSilent: x.state?.audioSilent,
            isAd: x.state?.isAd,
            bpm: this.bpmOf(d),
            params: x.params,
          };
        }),
        crossfader: s.crossfader,
        gesture: s.gesture,
        longTasks: s.longTasks,
        settings: { ...s.settings, calibration: s.settings.calibration ? 'set' : null },
        logs: s.logs.slice(-60),
      },
      null,
      2,
    );
  }

  cueCount = CUE_COUNT;
  defaults: DeckParams = DEFAULT_PARAMS;
}

export const controller = new Controller();
