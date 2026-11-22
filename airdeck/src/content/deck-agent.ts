/**
 * Deck agent: runs in every YouTube tab, owns that tab's <video> and (once assigned) its
 * Web Audio graph. Driven entirely by events: Port messages from the Mixer (which polls
 * getState ~15x/s), media element events and DOM observers. No timers, because background
 * tabs throttle them to ~1/s. Audio changes are scheduled on the AudioContext clock.
 */
import {
  CUE_COUNT,
  DEFAULT_PARAMS,
  NEUTRAL_PARAMS,
  PORT_DECK,
  parseAgentCommand,
  parseProbe,
  type AgentCommand,
  type AgentEventName,
  type AgentMessage,
  type AudioMode,
  type DeckId,
  type DeckParams,
  type DeckState,
  type TrackMeta,
} from '../shared/protocol';
import { loadCues, saveCues } from '../shared/storage';
import { AnalyserTap, DeckChain } from '../audio/deck-chain';
import { BpmEstimator } from '../audio/bpm';
import { echoDelaySeconds, tempoToRate } from '../audio/mapping';
import { youtube } from './youtube-adapter';

declare global {
  var __airdeckAgent: boolean | undefined;
}

/** Silence for this many consecutive polls (~2 s at 15 Hz) while playing triggers the fallback. */
const SILENT_POLLS = 30;
const SILENCE_PEAK = 1e-5;
const NUDGE_RAMP_BACK_S = 0.25;

class DeckAgent {
  private port: chrome.runtime.Port | null = null;
  private deck: DeckId | null = null;
  private params: DeckParams = { ...DEFAULT_PARAMS };
  private modePref: 'auto' | 'capture' = 'auto';
  private audioMode: AudioMode = 'none';
  private ctx: AudioContext | null = null;
  private chain: DeckChain | null = null;
  private preTap: AnalyserTap | null = null;
  private readonly sources = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
  private video: HTMLVideoElement | null = null;
  private connectedSource: MediaElementAudioSourceNode | null = null;
  private videoId: string | null = null;
  private cues: (number | null)[] = Array.from({ length: CUE_COUNT }, () => null);
  private loop: { start: number; end: number } | null = null;
  private bpm = new BpmEstimator();
  private bpmValue: number | null = null;
  private bpmConfidence = 0;
  private lastBpmCalc = 0;
  private silentPolls = 0;
  private audioSilent = false;
  private isAd = false;
  /** Nudge state, measured on the AudioContext/performance clock (no timers). */
  private nudge: { factor: number; until: number } | null = null;
  private thumbnail: string | null = null;
  private thumbFor: string | null = null;
  private pollCount = 0;
  private resumeListenerInstalled = false;
  private observer: ReturnType<typeof youtube.observe> | null = null;

  start(): void {
    chrome.runtime.onConnect.addListener((port) => this.onConnect(port));
    chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
      if (sender.id !== chrome.runtime.id) return false;
      if (!parseProbe(raw)) return false;
      sendResponse(this.meta());
      return false;
    });
    // Ask any older (orphaned, after an extension reload) agent on this page to go neutral, and
    // listen for newer agents asking the same of us.
    document.dispatchEvent(new CustomEvent('airdeck-takeover-request'));
    document.addEventListener('airdeck-takeover-request', () => this.onTakenOver());

    this.observer = youtube.observe({
      navigate: () => this.onNavigate(),
      playerChange: () => this.checkAd(),
      popup: () => this.checkDialog(),
    });
    this.onNavigate();
  }

  // ---------------- connection ----------------

  private onConnect(port: chrome.runtime.Port): void {
    if (port.name !== PORT_DECK || port.sender?.id !== chrome.runtime.id) return;
    if (this.port && this.port !== port) {
      try {
        this.port.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.port = port;
    port.onMessage.addListener((raw: unknown) => {
      const cmd = parseAgentCommand(raw);
      if (!cmd) {
        this.log('warn', `rejected invalid command ${JSON.stringify(raw).slice(0, 120)}`);
        return;
      }
      void this.handle(cmd);
    });
    port.onDisconnect.addListener(() => {
      if (this.port === port) {
        this.port = null;
        // Mixer closed or reloaded: keep playing exactly as is (never jump values).
      }
    });
  }

  private send(msg: AgentMessage): void {
    try {
      this.port?.postMessage(msg);
    } catch {
      this.port = null;
    }
  }

  private event(event: AgentEventName, detail = ''): void {
    this.send({ type: 'event', event, detail });
  }

  private log(level: 'info' | 'warn' | 'error', message: string): void {
    if (level === 'error') console.error('[AirDeck agent]', message);
    else if (level === 'warn') console.warn('[AirDeck agent]', message);
    else console.info('[AirDeck agent]', message);
    this.send({ type: 'log', level, message });
  }

  // ---------------- commands ----------------

  private async handle(cmd: AgentCommand): Promise<void> {
    const v = youtube.video();
    switch (cmd.type) {
      case 'assign':
        this.deck = cmd.deck;
        this.params = { ...cmd.params };
        this.modePref = cmd.audioMode;
        if (youtube.disableAutoplay()) this.event('autoplayDisabled');
        await this.ensureAudio();
        this.applyVideoParams();
        this.pushState(0);
        break;
      case 'release':
        this.deck = null;
        this.chain?.applyAll(NEUTRAL_PARAMS);
        this.chain?.setDuck(false);
        if (v) {
          v.playbackRate = 1;
          v.preservesPitch = true;
        }
        this.loop = null;
        break;
      case 'play':
        await this.resumeContext();
        await v?.play().catch((e: unknown) => this.log('warn', `play() failed: ${String(e)}`));
        this.pushState(0);
        break;
      case 'pause':
        v?.pause();
        this.pushState(0);
        break;
      case 'seek':
        if (v && Number.isFinite(cmd.time)) v.currentTime = Math.max(0, cmd.time);
        break;
      case 'setCue':
        if (v && this.videoId) {
          this.cues[cmd.index] = v.currentTime;
          await saveCues(this.videoId, this.cues);
          this.pushState(0);
        }
        break;
      case 'deleteCue':
        if (this.videoId) {
          this.cues[cmd.index] = null;
          await saveCues(this.videoId, this.cues);
          this.pushState(0);
        }
        break;
      case 'jumpToCue': {
        const t = this.cues[cmd.index];
        if (v && typeof t === 'number') v.currentTime = t;
        break;
      }
      case 'setLoop':
        if (cmd.end > cmd.start + 0.05) this.loop = { start: cmd.start, end: cmd.end };
        break;
      case 'clearLoop':
        this.loop = null;
        break;
      case 'setParam':
        this.params[cmd.name] = cmd.value;
        if (cmd.name === 'tempo' || cmd.name === 'keyLock') this.applyVideoParams();
        else if (this.audioMode === 'inTab') this.chain?.setParam(cmd.name, cmd.value);
        break;
      case 'nudgeTempo':
        this.nudge = {
          factor: 1 + Math.sign(cmd.direction) * Math.min(0.08, Math.abs(cmd.direction) || 0.04),
          until: performance.now() + 300,
        };
        this.applyVideoParams();
        break;
      case 'setAudioMode':
        this.modePref = cmd.mode === 'capture' ? 'capture' : 'auto';
        if (cmd.mode === 'capture') this.enterCaptureMode();
        else await this.ensureAudio();
        break;
      case 'resetBpm':
        this.bpm.reset();
        this.bpmValue = null;
        this.bpmConfidence = 0;
        break;
      case 'getState':
        this.onPoll(cmd.seq);
        break;
    }
  }

  // ---------------- audio graph ----------------

  private async resumeContext(): Promise<boolean> {
    if (!this.ctx) return false;
    if (this.ctx.state === 'running') return true;
    try {
      await Promise.race([this.ctx.resume(), new Promise((r) => setTimeout(r, 300))]);
    } catch {
      /* not allowed yet */
    }
    return (this.ctx.state as string) === 'running';
  }

  private installResumeOnInteraction(): void {
    if (this.resumeListenerInstalled) return;
    this.resumeListenerInstalled = true;
    const onUser = () => {
      void this.resumeContext().then((ok) => {
        if (ok) {
          window.removeEventListener('pointerdown', onUser, true);
          window.removeEventListener('keydown', onUser, true);
          this.resumeListenerInstalled = false;
          void this.ensureAudio();
        }
      });
    };
    window.addEventListener('pointerdown', onUser, true);
    window.addEventListener('keydown', onUser, true);
  }

  private setMode(mode: AudioMode, why: string): void {
    if (this.audioMode === mode) return;
    this.audioMode = mode;
    this.log('info', `audio mode -> ${mode} (${why})`);
    this.event('audioMode', `${mode}: ${why}`);
  }

  /** Builds the graph (once) and connects the current <video>. Safe to call repeatedly. */
  private async ensureAudio(): Promise<void> {
    if (!this.deck) return;
    if (this.modePref === 'capture') {
      this.enterCaptureMode();
      return;
    }
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
    }
    // Never route the element into a suspended context: that would silence it.
    if (!(await this.resumeContext())) {
      this.setMode('suspended', 'AudioContext needs a click in this tab (or use tab capture)');
      this.installResumeOnInteraction();
      return;
    }
    if (!this.chain) {
      this.chain = new DeckChain(this.ctx, this.ctx.destination);
      this.preTap = new AnalyserTap(this.chain.preAnalyser, this.ctx);
    }
    const v = youtube.video();
    if (!v) {
      this.setMode('none', 'no video element yet');
      return;
    }
    if (v !== this.video || !this.connectedSource) {
      let src = this.sources.get(v);
      if (!src) {
        try {
          src = this.ctx.createMediaElementSource(v);
          this.sources.set(v, src);
        } catch (e) {
          // Element already has a MediaElementSource from another context (e.g. a previous
          // AirDeck instance after an extension reload, or another extension).
          this.setMode(
            'failed',
            `createMediaElementSource failed: ${e instanceof Error ? e.message : String(e)}`,
          );
          return;
        }
      }
      try {
        this.connectedSource?.disconnect();
      } catch {
        /* ignore */
      }
      src.connect(this.chain.input);
      this.connectedSource = src;
      if (this.video && this.video !== v) this.event('videoElementChanged');
      this.attachVideo(v);
    }
    this.chain.applyAll(this.params);
    this.chain.setDuck(this.isAd);
    this.silentPolls = 0;
    this.audioSilent = false;
    this.setMode('inTab', 'MediaElementSource connected');
  }

  /** Tab-capture mode: the mixer processes the captured tab audio, so stay neutral here. */
  private enterCaptureMode(): void {
    this.chain?.applyAll(NEUTRAL_PARAMS);
    this.chain?.setDuck(false);
    const v = youtube.video();
    if (v) this.attachVideo(v);
    this.setMode('capture', 'tab audio is processed in the Mixer');
  }

  private onTakenOver(): void {
    // Neutralise so a newer agent / tab capture hears the raw element.
    if (!this.chain) return;
    this.chain.applyAll(NEUTRAL_PARAMS);
    this.chain.setDuck(false);
    this.deck = null;
  }

  private readonly onMediaEvent = (e: Event) => {
    if (e.type === 'loadstart' || e.type === 'emptied') {
      this.onNavigate();
      return;
    }
    if (e.type === 'pause') this.checkDialog();
    if (e.type === 'timeupdate') this.checkLoopAndNudge();
    if (e.type === 'play' || e.type === 'pause' || e.type === 'ratechange') this.pushState(0);
  };

  private attachVideo(v: HTMLVideoElement): void {
    if (this.video === v) return;
    const evs = ['play', 'pause', 'timeupdate', 'ratechange', 'loadstart', 'emptied'];
    for (const t of evs) this.video?.removeEventListener(t, this.onMediaEvent);
    this.video = v;
    for (const t of evs) v.addEventListener(t, this.onMediaEvent);
  }

  private applyVideoParams(): void {
    const v = youtube.video();
    if (!v || !this.deck) return;
    let rate = tempoToRate(this.params.tempo);
    if (this.nudge) rate *= this.nudge.factor;
    v.preservesPitch = this.params.keyLock >= 0.5;
    if (Math.abs(v.playbackRate - rate) > 1e-4) v.playbackRate = rate;
  }

  // ---------------- polling (driven by the mixer) ----------------

  private onPoll(seq: number): void {
    this.pollCount++;
    this.checkLoopAndNudge();
    if (this.pollCount % 15 === 0) {
      this.observer?.refresh();
      if (this.deck) this.checkDialog();
      if (this.deck && youtube.disableAutoplay()) this.event('autoplayDisabled');
    }
    const v = youtube.video();
    if (this.deck && v && v !== this.video && this.audioMode !== 'capture') void this.ensureAudio();

    // BPM + silence detection from the pre-fader tap.
    if (this.preTap && this.ctx && this.audioMode === 'inTab') {
      const { samples, peak } = this.preTap.pull();
      const playing = !!v && !v.paused && !v.muted && v.volume > 0 && v.readyState >= 3;
      if (playing && !this.isAd) {
        this.bpm.push(samples, this.ctx.sampleRate);
        if (peak < SILENCE_PEAK) this.silentPolls++;
        else this.silentPolls = 0;
        const silent = this.silentPolls >= SILENT_POLLS;
        if (silent !== this.audioSilent) {
          this.audioSilent = silent;
          if (silent)
            this.log(
              'warn',
              'in-tab graph reads silence while playing: tab capture fallback suggested',
            );
        }
      } else {
        this.preTap.reset();
      }
      const now = performance.now();
      if (now - this.lastBpmCalc > 1000) {
        this.lastBpmCalc = now;
        const est = this.bpm.estimate();
        if (est) {
          this.bpmValue = est.bpm;
          this.bpmConfidence = est.confidence;
          this.chain?.setEchoTime(echoDelaySeconds(est.bpm));
        }
      }
    }
    this.pushState(seq);
  }

  private checkLoopAndNudge(): void {
    const v = youtube.video();
    if (!v) return;
    if (this.loop && v.currentTime >= this.loop.end) v.currentTime = this.loop.start;
    if (this.nudge && performance.now() >= this.nudge.until) {
      // Ramp back towards the base rate in steps on each poll (~15 Hz) rather than with a timer.
      const f = this.nudge.factor;
      const step = (1 / 15 / NUDGE_RAMP_BACK_S) * Math.abs(f - 1) + 0.002;
      const next = f > 1 ? Math.max(1, f - step) : Math.min(1, f + step);
      this.nudge = Math.abs(next - 1) < 1e-3 ? null : { factor: next, until: this.nudge.until };
      this.applyVideoParams();
    }
  }

  private checkAd(): void {
    const ad = youtube.isAdShowing();
    if (ad === this.isAd) return;
    this.isAd = ad;
    if (this.deck) this.chain?.setDuck(ad);
    this.event(ad ? 'adStart' : 'adEnd');
    this.pushState(0);
  }

  private checkDialog(): void {
    if (!this.deck) return;
    if (youtube.dismissStillWatching()) {
      this.event('stillWatchingDismissed');
      void youtube
        .video()
        ?.play()
        .catch(() => undefined);
    }
  }

  private onNavigate(): void {
    this.observer?.refresh();
    const id = youtube.videoId();
    if (id !== this.videoId) {
      this.videoId = id;
      this.loop = null;
      this.bpm.reset();
      this.bpmValue = null;
      this.bpmConfidence = 0;
      this.thumbnail = null;
      this.thumbFor = null;
      this.cues = Array.from({ length: CUE_COUNT }, () => null);
      if (id) {
        void loadCues(id).then((c) => {
          if (this.videoId === id) {
            this.cues = c;
            this.pushState(0);
          }
        });
      }
      this.event('navigated', id ?? '');
      if (this.deck && youtube.disableAutoplay()) this.event('autoplayDisabled');
    }
    const v = youtube.video();
    if (this.deck && v && (v !== this.video || this.audioMode === 'none')) void this.ensureAudio();
    if (v) this.attachVideo(v);
    this.applyVideoParams();
    this.checkAd();
  }

  // ---------------- state ----------------

  private state(): DeckState {
    const v = youtube.video();
    const lv = this.chain && this.audioMode === 'inTab' ? this.chain.levels() : { rms: 0, peak: 0 };
    return {
      videoId: this.videoId,
      title: youtube.title(),
      channel: youtube.channel(),
      currentTime: v?.currentTime ?? 0,
      duration: Number.isFinite(v?.duration) ? (v?.duration ?? 0) : 0,
      paused: v?.paused ?? true,
      playbackRate: v?.playbackRate ?? 1,
      muted: v?.muted ?? false,
      rms: lv.rms,
      peak: lv.peak,
      isAd: this.isAd,
      audioMode: this.audioMode,
      audioSilent: this.audioSilent,
      contextState: this.ctx?.state ?? 'none',
      bpm: this.bpmValue,
      bpmConfidence: this.bpmConfidence,
      cues: [...this.cues],
      loop: this.loop ? { ...this.loop } : null,
      ts: performance.now(),
    };
  }

  private pushState(seq: number): void {
    if (!this.port) return;
    this.send({ type: 'state', seq, state: this.state() });
  }

  private meta(): TrackMeta {
    const v = youtube.video();
    if (this.thumbFor !== this.videoId || !this.thumbnail) {
      const t = youtube.captureThumbnail(v);
      if (t) {
        this.thumbnail = t;
        this.thumbFor = this.videoId;
      }
    }
    return {
      tabId: -1, // filled in by the service worker
      windowId: -1,
      videoId: youtube.videoId(),
      title: youtube.title(),
      channel: youtube.channel(),
      duration: Number.isFinite(v?.duration) ? (v?.duration ?? 0) : 0,
      paused: v?.paused ?? true,
      thumbnail: this.thumbnail,
      active: !document.hidden,
    };
  }
}

if (!globalThis.__airdeckAgent) {
  globalThis.__airdeckAgent = true;
  new DeckAgent().start();
}
