/** Keyboard shortcuts. The list below is rendered verbatim in the help overlay (press ?). */
import { DECK_IDS, type DeckId } from '../shared/protocol';
import { controller } from './controller';
import { gestures } from './gestures';
import { store } from './store';

export const SHORTCUTS: { keys: string; action: string }[] = [
  { keys: 'Space', action: 'Play / pause the focused deck' },
  { keys: '1 2 3 4', action: 'Focus deck A / B / C / D' },
  { keys: 'Q W E', action: 'Low / mid / high kill on the left-hand deck (A by default)' },
  { keys: 'A S D', action: 'Low / mid / high kill on the right-hand deck (B by default)' },
  { keys: '← →', action: 'Crossfader (hold Shift for fine steps)' },
  { keys: 'Home / End', action: 'Crossfader fully A / fully B' },
  { keys: '↑ ↓', action: 'Volume of the focused deck' },
  { keys: 'Z / X', action: 'Filter down (lowpass) / up (highpass); C = filter off' },
  { keys: 'R F / T G / Y H', action: 'Low / mid / high EQ up / down on the focused deck' },
  { keys: ', / .', action: 'Tempo down / up (focused deck); / = reset to 0%' },
  { keys: '[ / ]', action: 'Tempo nudge - / + (short push, then back)' },
  { keys: 'B', action: 'Tap tempo (focused deck)' },
  { keys: 'K', action: 'Key lock on / off (focused deck)' },
  { keys: '5 6 7 8', action: 'Hot cue 1-4: jump, or set if empty (focused deck)' },
  { keys: 'Shift + 5-8', action: 'Set hot cue 1-4 at the current position' },
  { keys: 'Alt + 5-8', action: 'Delete hot cue 1-4' },
  { keys: 'L', action: 'Loop 4 beats on / off (approximate, seek-based)' },
  { keys: 'V / N', action: 'Echo / reverb amount up (Shift = down)' },
  { keys: 'P', action: 'Camera (gesture control) on / off' },
  { keys: 'Shift + F', action: 'Freeze / unfreeze gesture input' },
  { keys: 'O', action: 'Open settings' },
  { keys: '?', action: 'This help' },
  { keys: 'Ctrl + Shift + D', action: 'Debug panel' },
  { keys: 'Esc', action: 'Close overlays' },
];

const isTyping = (el: Element | null) =>
  !!el &&
  (el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLInputElement &&
      !['range', 'checkbox', 'radio', 'button'].includes(el.type)) ||
    el instanceof HTMLSelectElement ||
    (el as HTMLElement).isContentEditable);

export function installKeyboard(): () => void {
  const onKey = (e: KeyboardEvent) => {
    const s = store.get();
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      store.set({ debugOpen: !s.debugOpen });
      return;
    }
    if (e.key === 'Escape') {
      store.set({
        overlay: s.overlay === 'onboarding' || s.overlay === 'calibration' ? s.overlay : 'none',
        debugOpen: false,
      });
      return;
    }
    if (e.ctrlKey || e.metaKey) return;
    if (isTyping(document.activeElement)) return;
    if (s.overlay !== 'none' && e.key !== '?') return;

    const f: DeckId = s.focusedDeck;
    const left = s.settings.handDecks.left;
    const right = s.settings.handDecks.right;
    const k = e.key;
    const step = e.shiftKey ? 0.01 : 0.05;
    let handled = true;
    switch (k) {
      case ' ':
        controller.togglePlay(f);
        break;
      case '1':
      case '2':
      case '3':
      case '4': {
        const d = DECK_IDS[Number(k) - 1];
        if (d && DECK_IDS.indexOf(d) < s.settings.deckCount) controller.focus(d);
        break;
      }
      case 'ArrowLeft':
        controller.setCrossfader(s.crossfader - step);
        break;
      case 'ArrowRight':
        controller.setCrossfader(s.crossfader + step);
        break;
      case 'Home':
        controller.setCrossfader(0);
        break;
      case 'End':
        controller.setCrossfader(1);
        break;
      case 'ArrowUp':
        controller.adjust(f, 'volume', step);
        break;
      case 'ArrowDown':
        controller.adjust(f, 'volume', -step);
        break;
      case ',':
        controller.adjust(f, 'tempo', -1 / 160);
        break;
      case '.':
        controller.adjust(f, 'tempo', 1 / 160);
        break;
      case '/':
        controller.resetParam(f, 'tempo');
        break;
      case '[':
        controller.nudge(f, -1);
        break;
      case ']':
        controller.nudge(f, 1);
        break;
      case '?':
        store.set({ overlay: s.overlay === 'help' ? 'none' : 'help' });
        break;
      default:
        handled = false;
    }
    if (!handled) {
      handled = true;
      switch (e.code) {
        case 'Digit5':
        case 'Digit6':
        case 'Digit7':
        case 'Digit8': {
          const i = Number(e.code.slice(5)) - 5;
          if (e.altKey) controller.deleteCue(f, i);
          else if (e.shiftKey) controller.setCue(f, i);
          else controller.hotCue(f, i);
          break;
        }
        case 'KeyQ':
          controller.toggle(left, 'killLow');
          break;
        case 'KeyW':
          controller.toggle(left, 'killMid');
          break;
        case 'KeyE':
          controller.toggle(left, 'killHigh');
          break;
        case 'KeyA':
          controller.toggle(right, 'killLow');
          break;
        case 'KeyS':
          controller.toggle(right, 'killMid');
          break;
        case 'KeyD':
          controller.toggle(right, 'killHigh');
          break;
        case 'KeyZ':
          controller.adjust(f, 'filter', -step);
          break;
        case 'KeyX':
          controller.adjust(f, 'filter', step);
          break;
        case 'KeyC':
          controller.resetParam(f, 'filter');
          break;
        case 'KeyR':
          controller.adjust(f, 'eqLow', step);
          break;
        case 'KeyF':
          if (e.shiftKey) gestures.setFrozen(!store.get().gesture.frozen);
          else controller.adjust(f, 'eqLow', -step);
          break;
        case 'KeyT':
          controller.adjust(f, 'eqMid', step);
          break;
        case 'KeyG':
          controller.adjust(f, 'eqMid', -step);
          break;
        case 'KeyY':
          controller.adjust(f, 'eqHigh', step);
          break;
        case 'KeyH':
          controller.adjust(f, 'eqHigh', -step);
          break;
        case 'KeyB':
          controller.tapTempo(f);
          break;
        case 'KeyK':
          controller.toggle(f, 'keyLock');
          break;
        case 'KeyL':
          controller.toggleLoop(f, 4);
          break;
        case 'KeyV':
          controller.adjust(f, 'echo', e.shiftKey ? -0.1 : 0.1);
          break;
        case 'KeyN':
          controller.adjust(f, 'reverb', e.shiftKey ? -0.1 : 0.1);
          break;
        case 'KeyP':
          gestures.toggle();
          break;
        case 'KeyO':
          store.set({ overlay: 'settings' });
          break;
        default:
          handled = false;
      }
    }
    if (handled) e.preventDefault();
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
