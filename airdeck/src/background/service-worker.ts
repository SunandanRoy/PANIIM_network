/**
 * AirDeck service worker. No DOM, no audio.
 * - Opens / focuses the Mixer tab on action click.
 * - Finds YouTube watch tabs in the Mixer's window and probes them for metadata.
 * - Keeps the deck registry in chrome.storage.session (rebuilt from storage after every restart).
 * - Grants tab-capture stream IDs when the user clicks the action on an "armed" deck tab.
 */
import {
  DECK_IDS,
  isTrackMeta,
  parseSwRequest,
  videoIdFromUrl,
  type Registry,
  type SwBroadcast,
  type SwRequest,
  type SwResponse,
  type TrackMeta,
} from '../shared/protocol';
import { loadSession, saveSession } from '../shared/storage';

const MIXER_URL = chrome.runtime.getURL('mixer.html');
const WATCH_PATTERNS = ['*://*.youtube.com/watch*'];

function log(...args: unknown[]): void {
  console.info('[AirDeck SW]', ...args);
}

function broadcast(msg: SwBroadcast): void {
  chrome.runtime.sendMessage(msg).catch(() => {
    /* no mixer open: fine */
  });
}

// ---------------- mixer tab ----------------

async function findMixerTab(): Promise<chrome.tabs.Tab | null> {
  const { mixerTabId } = await loadSession();
  if (mixerTabId !== null) {
    try {
      const t = await chrome.tabs.get(mixerTabId);
      if (t.url?.startsWith(MIXER_URL)) return t;
    } catch {
      /* closed */
    }
  }
  const tabs = await chrome.tabs.query({ url: `${MIXER_URL}*` });
  return tabs[0] ?? null;
}

async function openOrFocusMixer(windowId?: number): Promise<number | undefined> {
  const existing = await findMixerTab();
  if (existing?.id !== undefined) {
    await chrome.tabs.update(existing.id, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
    await saveSession({ mixerTabId: existing.id });
    return existing.id;
  }
  const created = await chrome.tabs.create({
    url: MIXER_URL,
    ...(windowId !== undefined ? { windowId } : {}),
  });
  if (created.id !== undefined) await saveSession({ mixerTabId: created.id });
  return created.id;
}

// ---------------- tab capture grants ----------------

chrome.action.onClicked.addListener((tab) => {
  void (async () => {
    const session = await loadSession();
    const purpose = tab.id !== undefined ? session.armed[String(tab.id)] : undefined;
    if (tab.id !== undefined && purpose) {
      // The action click is a user gesture on this tab, which allows capturing it.
      const mixer = await findMixerTab();
      try {
        const streamId = await chrome.tabCapture.getMediaStreamId({
          targetTabId: tab.id,
          ...(mixer?.id !== undefined ? { consumerTabId: mixer.id } : {}),
        });
        const armed = { ...session.armed };
        delete armed[String(tab.id)];
        await saveSession({ armed });
        log('capture stream granted for tab', tab.id, purpose);
        await openOrFocusMixer(tab.windowId);
        // Give the mixer a moment to become visible before it consumes the id.
        broadcast({ type: 'captureStream', tabId: tab.id, streamId, purpose });
        return;
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        log('capture failed', message);
        broadcast({ type: 'captureError', tabId: tab.id, message });
      }
    }
    await openOrFocusMixer(tab.windowId);
  })();
});

// ---------------- track discovery ----------------

function contentScriptFiles(): string[] {
  const cs = chrome.runtime.getManifest().content_scripts ?? [];
  return cs.flatMap((c) => c.js ?? []);
}

async function injectAgent(tabId: number): Promise<void> {
  const files = contentScriptFiles();
  if (!files.length) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files });
  } catch (e) {
    log('inject failed', tabId, e instanceof Error ? e.message : e);
  }
}

async function probe(tabId: number): Promise<Partial<TrackMeta> | null> {
  const ask = () =>
    Promise.race([
      chrome.tabs.sendMessage(tabId, { type: 'probe' }) as Promise<unknown>,
      new Promise<null>((r) => setTimeout(() => r(null), 800)),
    ]).catch(() => null);
  let res = await ask();
  if (res === null) {
    await injectAgent(tabId);
    res = await ask();
  }
  return isTrackMeta(res) ? res : null;
}

async function listTracks(windowId: number | undefined): Promise<TrackMeta[]> {
  const tabs = await chrome.tabs.query({
    url: WATCH_PATTERNS,
    ...(windowId !== undefined ? { windowId } : {}),
  });
  const out = await Promise.all(
    tabs.map(async (t): Promise<TrackMeta | null> => {
      if (t.id === undefined) return null;
      const meta = await probe(t.id);
      return {
        tabId: t.id,
        windowId: t.windowId,
        videoId: meta?.videoId ?? videoIdFromUrl(t.url),
        title: meta?.title || (t.title ?? 'YouTube').replace(/ - YouTube$/, ''),
        channel: meta?.channel ?? '',
        duration: meta?.duration ?? 0,
        paused: meta?.paused ?? true,
        thumbnail: meta?.thumbnail ?? null,
        active: t.active,
      };
    }),
  );
  return out.filter((t): t is TrackMeta => t !== null);
}

// ---------------- registry ----------------

async function assignDeck(
  deck: (typeof DECK_IDS)[number],
  tabId: number | null,
): Promise<Registry> {
  const { registry } = await loadSession();
  const next: Registry = { ...registry };
  if (tabId !== null) {
    for (const d of DECK_IDS) if (next[d] === tabId) next[d] = null; // one tab, one deck
  }
  next[deck] = tabId;
  await saveSession({ registry: next });
  broadcast({ type: 'registry', registry: next });
  return next;
}

async function handle(req: SwRequest, sender: chrome.runtime.MessageSender): Promise<SwResponse> {
  switch (req.type) {
    case 'mixerHello': {
      const id = sender.tab?.id;
      if (id !== undefined) await saveSession({ mixerTabId: id });
      const { registry } = await loadSession();
      // Drop registry entries for tabs that no longer exist (e.g. after a browser restart).
      const cleaned: Registry = { ...registry };
      for (const d of DECK_IDS) {
        const t = cleaned[d];
        if (t === null) continue;
        try {
          await chrome.tabs.get(t);
        } catch {
          cleaned[d] = null;
        }
      }
      await saveSession({ registry: cleaned });
      return { ok: true, registry: cleaned, ...(id !== undefined ? { mixerTabId: id } : {}) };
    }
    case 'listTracks':
      return { ok: true, tracks: await listTracks(sender.tab?.windowId) };
    case 'getRegistry':
      return { ok: true, registry: (await loadSession()).registry };
    case 'assignDeck':
      return { ok: true, registry: await assignDeck(req.deck, req.tabId) };
    case 'focusTab': {
      const t = await chrome.tabs.update(req.tabId, { active: true });
      if (t) await chrome.windows.update(t.windowId, { focused: true });
      return { ok: true };
    }
    case 'armCapture': {
      const { armed } = await loadSession();
      await saveSession({ armed: { ...armed, [String(req.tabId)]: req.purpose } });
      return { ok: true };
    }
    case 'disarmCapture': {
      const { armed } = await loadSession();
      const next = { ...armed };
      delete next[String(req.tabId)];
      await saveSession({ armed: next });
      return { ok: true };
    }
  }
}

chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  // Only extension pages (the mixer) may drive the service worker.
  if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
  const req = parseSwRequest(raw);
  if (!req) return false;
  handle(req, sender)
    .then(sendResponse)
    .catch((e: unknown) =>
      sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }),
    );
  return true;
});

// ---------------- tab events ----------------

let tracksTimer: ReturnType<typeof setTimeout> | undefined;
function tracksChanged(): void {
  clearTimeout(tracksTimer);
  tracksTimer = setTimeout(() => broadcast({ type: 'tracksChanged' }), 250);
}

chrome.tabs.onRemoved.addListener((tabId) => {
  void (async () => {
    const s = await loadSession();
    if (s.mixerTabId === tabId) await saveSession({ mixerTabId: null });
    let changed = false;
    const next: Registry = { ...s.registry };
    for (const d of DECK_IDS) {
      if (next[d] === tabId) {
        next[d] = null;
        changed = true;
      }
    }
    if (changed) {
      await saveSession({ registry: next });
      broadcast({ type: 'registry', registry: next });
      log('deck tab closed', tabId);
    }
    if (s.armed[String(tabId)]) {
      const armed = { ...s.armed };
      delete armed[String(tabId)];
      await saveSession({ armed });
    }
    tracksChanged();
  })();
});

chrome.tabs.onUpdated.addListener((_tabId, info, tab) => {
  if (!tab.url?.includes('youtube.com')) return;
  if (info.url !== undefined || info.title !== undefined || info.status === 'complete') {
    tracksChanged();
  }
});

chrome.tabs.onActivated.addListener(() => tracksChanged());
chrome.tabs.onAttached.addListener(() => tracksChanged());
chrome.tabs.onDetached.addListener(() => tracksChanged());

// Inject the deck agent into YouTube tabs that were open before install / browser start.
async function injectIntoExisting(): Promise<void> {
  const tabs = await chrome.tabs.query({ url: ['*://*.youtube.com/*'] });
  await Promise.all(tabs.map((t) => (t.id !== undefined ? injectAgent(t.id) : undefined)));
}
chrome.runtime.onInstalled.addListener(() => void injectIntoExisting());
chrome.runtime.onStartup.addListener(() => void injectIntoExisting());

log('service worker started');
