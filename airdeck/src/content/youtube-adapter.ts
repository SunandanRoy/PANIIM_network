/**
 * The ONLY module that touches YouTube's DOM. If YouTube changes its markup, fix it here.
 * Everything is defensive: every query can fail and returns a neutral value instead of throwing.
 */
import { videoIdFromUrl } from '../shared/protocol';

const SEL = {
  player: '#movie_player, .html5-video-player',
  video: '#movie_player video.html5-main-video, .html5-video-player video, video.html5-main-video',
  title: [
    'ytd-watch-metadata h1 yt-formatted-string',
    'ytd-watch-metadata #title h1',
    'h1.ytd-watch-metadata',
    '#container > h1 > yt-formatted-string',
  ],
  channel: [
    'ytd-watch-metadata ytd-channel-name a',
    '#owner ytd-channel-name a',
    'ytd-video-owner-renderer ytd-channel-name a',
  ],
  autoplayOn: '.ytp-autonav-toggle-button[aria-checked="true"]',
  popupContainer: 'ytd-popup-container',
  /** "Video paused. Continue watching?" dialog. */
  stillWatchingDialog: 'yt-confirm-dialog-renderer, ytd-confirm-dialog-renderer',
  dialogConfirm: '#confirm-button button, #confirm-button yt-button-shape button, #confirm-button',
} as const;

function q<T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T | null {
  try {
    return root.querySelector<T>(sel);
  } catch {
    return null;
  }
}

function firstText(selectors: readonly string[]): string {
  for (const s of selectors) {
    const t = q(s)?.textContent?.trim();
    if (t) return t;
  }
  return '';
}

function visible(el: Element): boolean {
  const h = el as HTMLElement;
  if (h.hidden) return false;
  const r = h.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

export const youtube = {
  isWatchPage(): boolean {
    return location.pathname === '/watch';
  },

  videoId(): string | null {
    return videoIdFromUrl(location.href);
  },

  player(): HTMLElement | null {
    return q(SEL.player);
  },

  video(): HTMLVideoElement | null {
    return q<HTMLVideoElement>(SEL.video) ?? q<HTMLVideoElement>('video');
  },

  title(): string {
    return (
      firstText(SEL.title) || document.title.replace(/^\(\d+\)\s*/, '').replace(/ - YouTube$/, '')
    );
  },

  channel(): string {
    return firstText(SEL.channel);
  },

  /** True while YouTube plays an ad (the player gets the `ad-showing` class). */
  isAdShowing(): boolean {
    const p = youtube.player();
    return !!p && (p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting'));
  },

  /** Turns YouTube's autoplay toggle off. Returns true if it was on and got clicked. */
  disableAutoplay(): boolean {
    const btn = q<HTMLElement>(SEL.autoplayOn);
    if (!btn) return false;
    btn.click();
    return true;
  },

  /** Dismisses the "Are you still watching? / Continue watching?" dialog if visible. */
  dismissStillWatching(): boolean {
    const container = q(SEL.popupContainer);
    if (!container) return false;
    const dialogs = container.querySelectorAll(SEL.stillWatchingDialog);
    for (const d of Array.from(dialogs)) {
      if (!visible(d)) continue;
      const btn = q<HTMLElement>(SEL.dialogConfirm, d);
      if (btn) {
        btn.click();
        return true;
      }
    }
    return false;
  },

  /** Small JPEG of the current video frame, captured locally (no network). */
  captureThumbnail(video: HTMLVideoElement | null): string | null {
    if (!video || video.readyState < 2 || !video.videoWidth) return null;
    try {
      const c = document.createElement('canvas');
      c.width = 160;
      c.height = 90;
      const g = c.getContext('2d');
      if (!g) return null;
      g.drawImage(video, 0, 0, c.width, c.height);
      const px = g.getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      for (let i = 0; i < px.length; i += 64)
        sum += (px[i] ?? 0) + (px[i + 1] ?? 0) + (px[i + 2] ?? 0);
      if (sum / (px.length / 64) < 12) return null; // black frame, try again later
      return c.toDataURL('image/jpeg', 0.6);
    } catch {
      return null; // tainted canvas or no frame yet
    }
  },

  /**
   * Calls handlers on in-app navigation (yt-navigate-finish, popstate) and on player/popup DOM
   * changes (ad state, dialogs). Event-driven: no timers. `refresh()` re-attaches observers if
   * YouTube replaced the player or popup container (call it on navigation / polls).
   */
  observe(handlers: { navigate: () => void; playerChange: () => void; popup: () => void }): {
    refresh: () => void;
    stop: () => void;
  } {
    const onNav = () => handlers.navigate();
    document.addEventListener('yt-navigate-finish', onNav);
    document.addEventListener('yt-page-data-updated', onNav);
    window.addEventListener('popstate', onNav);

    let playerObs: MutationObserver | null = null;
    let observedPlayer: HTMLElement | null = null;
    let popupObs: MutationObserver | null = null;
    let observedPopup: Element | null = null;
    const refresh = () => {
      const p = youtube.player();
      if (p && p !== observedPlayer) {
        playerObs?.disconnect();
        observedPlayer = p;
        playerObs = new MutationObserver(() => handlers.playerChange());
        playerObs.observe(p, { attributes: true, attributeFilter: ['class'] });
        handlers.playerChange();
      }
      const pc = q(SEL.popupContainer);
      if (pc && pc !== observedPopup) {
        popupObs?.disconnect();
        observedPopup = pc;
        popupObs = new MutationObserver(() => handlers.popup());
        popupObs.observe(pc, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['hidden', 'style', 'opened'],
        });
      }
    };
    refresh();

    return {
      refresh,
      stop: () => {
        document.removeEventListener('yt-navigate-finish', onNav);
        document.removeEventListener('yt-page-data-updated', onNav);
        window.removeEventListener('popstate', onNav);
        playerObs?.disconnect();
        popupObs?.disconnect();
      },
    };
  },
};

export type YouTubeAdapter = typeof youtube;
