/** Wires camera -> worker -> engine -> controller, and keeps the gesture UI state current. */
import { GestureCamera, type CameraResult } from '../gesture/camera';
import { GestureEngine, type ControlEvent } from '../gesture/engine';
import { mergeConfig } from '../gesture/config';
import type { RawHand, Side } from '../gesture/landmarks';
import type { DeckId, ParamName } from '../shared/protocol';
import type { Settings } from '../shared/storage';
import { controller } from './controller';
import { store } from './store';

type FrameListener = (r: CameraResult, assigned: { side: Side; hand: RawHand }[]) => void;

class Gestures {
  readonly camera = new GestureCamera();
  readonly engine: GestureEngine;
  private frameListeners = new Set<FrameListener>();
  private activeClear: ReturnType<typeof setTimeout> | undefined;
  private lastUiUpdate = 0;
  private wasHidden = false;

  constructor() {
    this.engine = new GestureEngine({
      deckValue: (deck, control) => {
        const p = store.get().decks[deck].params;
        return control in p ? p[control as ParamName] : 0.5;
      },
      crossfader: () => store.get().crossfader,
    });
    this.camera.onResult = (r) => this.onResult(r);
    this.camera.onStatus = (status, error) =>
      store.updateGesture({ status, error, delegate: this.camera.stats.delegate });
    document.addEventListener('visibilitychange', () => this.onVisibility());
    store.subscribe(() => this.syncSettings(store.get().settings));
    this.syncSettings(store.get().settings);
  }

  private lastSettings: Settings | null = null;
  private syncSettings(s: Settings): void {
    if (s === this.lastSettings) return;
    this.lastSettings = s;
    this.engine.configure({
      config: mergeConfig(s.gestureOverrides),
      map: s.gestureMap,
      enabled: s.gestureEnabled,
      handDecks: s.handDecks,
      calibration: s.calibration,
      handednessSwap: s.handednessSwap,
    });
  }

  get running(): boolean {
    return this.camera.status === 'running' || this.camera.status === 'starting';
  }

  async start(): Promise<void> {
    await this.camera.start();
  }

  stop(): void {
    this.handle(this.engine.setPaused(true));
    this.camera.stop();
    this.engine.setPaused(false);
  }

  toggle(): void {
    if (this.running) this.stop();
    else void this.start();
  }

  setFrozen(frozen: boolean): void {
    this.handle(this.engine.setFrozen(frozen));
  }

  onFrame(l: FrameListener): () => void {
    this.frameListeners.add(l);
    return () => this.frameListeners.delete(l);
  }

  private onVisibility(): void {
    if (document.hidden) {
      this.handle(this.engine.setPaused(true));
      this.wasHidden = this.running;
      store.updateGesture({ paused: true });
    } else {
      this.engine.setPaused(false);
      store.updateGesture({ paused: false });
      if (this.wasHidden) {
        store.set({
          banner:
            'Gesture input was paused while the Mixer tab was hidden. All values were frozen where they were. Keep the Mixer visible while you play with gestures.',
        });
      }
      this.wasHidden = false;
    }
  }

  private onResult(r: CameraResult): void {
    const events = this.engine.process({ t: r.t, hands: r.hands });
    this.handle(events);
    if (this.frameListeners.size) {
      const assigned = this.engine.assignSides(r.hands);
      for (const l of this.frameListeners) l(r, assigned);
    }
    const now = performance.now();
    if (now - this.lastUiUpdate > 200) {
      this.lastUiUpdate = now;
      const dbg = this.engine.debug();
      const st = this.camera.stats;
      store.updateGesture({
        fps: st.fps,
        inferMs: st.inferMs,
        brightness: st.brightness,
        delegate: st.delegate,
        left: { present: dbg.left.present, pose: dbg.left.pose, mode: dbg.left.mode },
        right: { present: dbg.right.present, pose: dbg.right.pose, mode: dbg.right.mode },
      });
    }
  }

  private setActive(
    deck: DeckId | null,
    control: string,
    side: 'left' | 'right' | 'both',
    value: number | null,
  ): void {
    clearTimeout(this.activeClear);
    store.updateGesture({ active: { deck, control, side, value, since: performance.now() } });
  }

  private clearActiveSoon(ms = 700): void {
    clearTimeout(this.activeClear);
    this.activeClear = setTimeout(() => store.updateGesture({ active: null }), ms);
  }

  handle(events: ControlEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'set':
          if (ev.control === 'none') break;
          if (ev.control === 'crossfader') controller.setCrossfader(ev.value);
          else if (ev.deck) controller.setParam(ev.deck, ev.control, ev.value);
          this.setActive(ev.deck, ev.control, ev.side, ev.value);
          if (ev.gesture === 'threeFingerVertical') this.clearActiveSoon(900);
          break;
        case 'active':
          this.setActive(ev.deck, ev.control, ev.side, null);
          break;
        case 'inactive':
          this.clearActiveSoon();
          break;
        case 'trigger':
          this.trigger(ev);
          break;
        case 'cursor':
          store.updateGesture({
            cursor: { visible: ev.visible, x: ev.x, y: ev.y, progress: ev.progress },
          });
          break;
        case 'click':
          this.dwellClick(ev.x, ev.y);
          break;
        case 'freeze':
          store.updateGesture({ frozen: ev.frozen, palmProgress: 0 });
          store.log(ev.frozen ? 'gesture input frozen (open palm)' : 'gesture input unfrozen');
          break;
        case 'palm':
          store.updateGesture({ palmProgress: ev.progress });
          break;
      }
    }
  }

  private trigger(ev: Extract<ControlEvent, { type: 'trigger' }>): void {
    const d = ev.deck;
    const label = (s: string) => {
      this.setActive(d, s, ev.side, null);
      this.clearActiveSoon(900);
    };
    switch (ev.action) {
      case 'playPause':
        controller.togglePlay(d);
        label('play/pause');
        break;
      case 'cue1':
      case 'cue2':
      case 'cue3':
      case 'cue4': {
        const i = Number(ev.action.slice(3)) - 1;
        controller.hotCue(d, i);
        label(`cue ${i + 1}`);
        break;
      }
      case 'tapTempo':
        controller.tapTempo(d);
        label('tap tempo');
        break;
      case 'toggleKeyLock':
        controller.toggle(d, 'keyLock');
        label('key lock');
        break;
      case 'killLow':
      case 'killMid':
      case 'killHigh':
        controller.toggle(d, ev.action);
        label(ev.action);
        break;
      case 'tempoNudge':
        controller.nudge(d, ev.direction ?? 1);
        label((ev.direction ?? 1) > 0 ? 'nudge +' : 'nudge -');
        break;
      case 'cueNext':
      case 'cuePrev':
        controller.cueStep(d, ev.action === 'cueNext' ? 1 : -1);
        label(ev.action);
        break;
      case 'none':
        break;
    }
  }

  /** Dwell click: index tip is a cursor over the mixer UI (user-space coords are already mirrored). */
  private dwellClick(x: number, y: number): void {
    const px = x * window.innerWidth;
    const py = y * window.innerHeight;
    const el = document.elementFromPoint(px, py);
    const target = el?.closest<HTMLElement>(
      'button, [role="button"], [role="slider"], input, select, a, label',
    );
    if (!target) return;
    target.focus();
    if (target instanceof HTMLInputElement && target.type === 'range') return; // focus only
    target.click();
    store.log(
      `dwell click on ${target.getAttribute('aria-label') ?? target.textContent?.trim().slice(0, 30) ?? target.tagName}`,
    );
  }
}

export const gestures = new Gestures();
