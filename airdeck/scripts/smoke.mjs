// End-to-end smoke test in a real Chromium with the built extension loaded (npm run build first).
// YouTube is simulated: requests to https://www.youtube.com/* are answered locally with a minimal
// watch page whose <video> plays a generated 120 BPM click track. Uses Chromium's fake camera.
//
//   node scripts/smoke.mjs [--headed] [--screenshot out.png]
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let playwright;
try {
  playwright = require('playwright');
} catch {
  console.error(
    'playwright is not installed (npm i -D playwright, then npx playwright install chromium)',
  );
  process.exit(2);
}
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
if (!existsSync(join(dist, 'manifest.json'))) {
  console.error('dist/ missing: run npm run build first');
  process.exit(2);
}
const headed = process.argv.includes('--headed');
const shotIdx = process.argv.indexOf('--screenshot');
const shotPath = shotIdx > 0 ? process.argv[shotIdx + 1] : null;

// ---------- fake YouTube ----------
function clickWav(bpm, seconds, sr = 44100) {
  const n = Math.floor(seconds * sr);
  const data = Buffer.alloc(44 + n * 2);
  data.write('RIFF', 0);
  data.writeUInt32LE(36 + n * 2, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(sr, 24);
  data.writeUInt32LE(sr * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(n * 2, 40);
  const period = (60 / bpm) * sr;
  for (let i = 0; i < n; i++) {
    const k = i % Math.round(period);
    const env = k < sr * 0.04 ? Math.exp(-k / (sr * 0.008)) : 0;
    const v =
      env * Math.sin((2 * Math.PI * 900 * k) / sr) * 0.8 +
      Math.sin((2 * Math.PI * 110 * i) / sr) * 0.05;
    data.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), 44 + i * 2);
  }
  return data;
}
const WAV = clickWav(120, 30);

const page = (title) => `<!doctype html><html><head><title>${title} - YouTube</title></head><body>
<ytd-app>
  <div id="movie_player" class="html5-video-player">
    <video class="html5-main-video" src="/media.wav" loop></video>
    <button class="ytp-autonav-toggle-button" aria-checked="true" onclick="this.setAttribute('aria-checked','false')">autoplay</button>
  </div>
  <ytd-watch-metadata><div id="title"><h1><yt-formatted-string>${title}</yt-formatted-string></h1></div>
    <ytd-channel-name><a href="#">Smoke Channel</a></ytd-channel-name></ytd-watch-metadata>
  <ytd-popup-container></ytd-popup-container>
</ytd-app></body></html>`;

// ---------- run ----------
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const userDir = mkdtempSync(join(tmpdir(), 'airdeck-smoke-'));
const ctx = await playwright.chromium.launchPersistentContext(userDir, {
  headless: false,
  args: [
    ...(headed ? [] : ['--headless=new']),
    `--disable-extensions-except=${dist}`,
    `--load-extension=${dist}`,
    '--autoplay-policy=no-user-gesture-required',
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
  ],
  viewport: { width: 1600, height: 1000 },
});
const errors = [];
const external = [];
ctx.on('request', (r) => {
  const u = r.url();
  if (
    !u.startsWith('chrome-extension://') &&
    !u.startsWith('https://www.youtube.com/') &&
    !u.startsWith('data:') &&
    !u.startsWith('blob:')
  ) {
    external.push(u);
  }
});
await ctx.route('https://www.youtube.com/**', async (route) => {
  const url = new URL(route.request().url());
  if (url.pathname === '/media.wav')
    return route.fulfill({ status: 200, contentType: 'audio/wav', body: WAV });
  if (url.pathname === '/watch') {
    const v = url.searchParams.get('v') ?? '';
    return route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: page(`Smoke Track ${v.slice(0, 1)}`),
    });
  }
  return route.fulfill({ status: 404, body: '' });
});

try {
  let sw = ctx.serviceWorkers()[0];
  if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 10000 });
  const extId = new URL(sw.url()).host;
  check('service worker starts', !!extId, extId);

  const tabA = await ctx.newPage();
  await tabA.goto('https://www.youtube.com/watch?v=AAAAAAAAAAA');
  const tabB = await ctx.newPage();
  await tabB.goto('https://www.youtube.com/watch?v=BBBBBBBBBBB');
  for (const t of [tabA, tabB]) {
    t.on('console', (m) => m.type() === 'error' && errors.push(`[yt] ${m.text()}`));
    await t.evaluate(() => document.querySelector('video')?.play());
  }
  await sleep(800);

  const mixer = await ctx.newPage();
  mixer.on('console', (m) => m.type() === 'error' && errors.push(`[mixer] ${m.text()}`));
  mixer.on('pageerror', (e) => errors.push(`[mixer] ${e.message}`));
  await mixer.goto(`chrome-extension://${extId}/mixer.html`);
  await mixer.waitForSelector('.app');
  await mixer.bringToFront();
  check('mixer page renders', true);
  const onboarding = await mixer.locator('[role="dialog"]').count();
  check('onboarding shows on first open', onboarding === 1);
  // walk through onboarding
  for (let i = 0; i < 2; i++) await mixer.getByRole('button', { name: 'Next' }).click();
  await mixer.getByRole('button', { name: 'Skip for now' }).click();
  await mixer.getByRole('button', { name: 'Start mixing' }).click();

  await mixer.waitForSelector('.track', { timeout: 10000 });
  const titles = await mixer.locator('.track-title').allTextContents();
  check('track list shows both YouTube tabs', titles.length === 2, titles.join(' | '));

  await mixer.getByRole('button', { name: 'Load on deck A' }).first().click();
  await mixer.getByRole('button', { name: 'Load on deck B' }).nth(1).click();
  await mixer.waitForFunction(
    () => document.querySelectorAll('.deck:not(.is-empty)').length === 2,
    null,
    { timeout: 10000 },
  );
  await sleep(1500);
  const deckTitles = await mixer.locator('.deck-track').allTextContents();
  check(
    'decks show assigned titles',
    deckTitles.some((t) => t.includes('Smoke Track A')) &&
      deckTitles.some((t) => t.includes('Smoke Track B')),
    deckTitles.join(' | '),
  );
  const modes = await mixer.locator('.deck .mode').allTextContents();
  check(
    'decks use in-tab audio',
    modes.every((m) => m.includes('In-tab')),
    modes.join(' | '),
  );
  const autoplay = await tabA.evaluate(() =>
    document.querySelector('.ytp-autonav-toggle-button')?.getAttribute('aria-checked'),
  );
  check('autoplay turned off in assigned tab', autoplay === 'false', `aria-checked=${autoplay}`);

  // debug panel numbers
  await mixer.keyboard.press('Control+Shift+D');
  await mixer.waitForSelector('.debug');
  const row = async (deck) => {
    const cells = await mixer
      .locator('.debug tbody tr')
      .nth('ABCD'.indexOf(deck))
      .locator('td')
      .allTextContents();
    return {
      mode: cells[3],
      ctx: cells[4],
      rms: Number(cells[5]),
      peak: Number(cells[6]),
      rtt: Number(cells[7]),
      bpm: Number(cells[8]),
    };
  };
  await sleep(1000);
  let a = await row('A');
  check(
    'deck A audio graph running with signal',
    a.ctx === 'running' && a.peak > 0.01,
    JSON.stringify(a),
  );
  check('message round trip under 50 ms', a.rtt > 0 && a.rtt < 50, `${a.rtt} ms`);

  // volume via keyboard (focused deck A): down to 0 -> meter goes silent
  await mixer
    .locator('.deck')
    .first()
    .click({ position: { x: 5, y: 5 } });
  for (let i = 0; i < 20; i++) await mixer.keyboard.press('ArrowDown');
  await sleep(600);
  a = await row('A');
  check('volume to zero silences deck A (post-fader meter)', a.peak < 0.005, `peak ${a.peak}`);
  for (let i = 0; i < 16; i++) await mixer.keyboard.press('ArrowUp');

  // tempo
  for (let i = 0; i < 8; i++) await mixer.keyboard.press('.');
  await sleep(400);
  const rate = await tabA.evaluate(() => document.querySelector('video')?.playbackRate);
  check(
    'tempo key changes playbackRate within 0.92-1.08',
    rate > 1.0 && rate <= 1.08,
    `rate ${rate}`,
  );
  const pp = await tabA.evaluate(() => document.querySelector('video')?.preservesPitch);
  check('key lock on by default (preservesPitch)', pp === true);

  // BPM after ~10 s of audio
  await sleep(9000);
  a = await row('A');
  const b = await row('B');
  check(
    'BPM estimate near 120 (deck B, 0% tempo)',
    Math.abs(b.bpm - 120) < 3,
    `B ${b.bpm}, A ${a.bpm}`,
  );

  // ad ducking
  await tabA.evaluate(() => document.querySelector('#movie_player')?.classList.add('ad-showing'));
  await sleep(800);
  const adBadge = await mixer.locator('.deck').first().locator('.badge-ad').count();
  a = await row('A');
  check(
    'ad shows AD badge and ducks deck A',
    adBadge === 1 && a.peak < 0.005,
    `badge ${adBadge}, peak ${a.peak}`,
  );
  await tabA.evaluate(() =>
    document.querySelector('#movie_player')?.classList.remove('ad-showing'),
  );
  await sleep(800);
  a = await row('A');
  check('ad end restores deck A level', a.peak > 0.01, `peak ${a.peak}`);

  // hot cue
  await mixer.locator('.deck').first().getByRole('button', { name: 'Set cue 1' }).click();
  await sleep(400);
  const cueSet = await mixer.locator('.deck').first().locator('.cue.is-set').count();
  check('hot cue 1 set and shown', cueSet === 1);

  // play/pause via space
  await mixer.keyboard.press('Space');
  await sleep(400);
  const paused = await tabA.evaluate(() => document.querySelector('video')?.paused);
  check('space pauses the focused deck', paused === true);
  await mixer.keyboard.press('Space');

  // camera + worker (fake device)
  await mixer.getByRole('button', { name: /Enable camera/ }).click();
  let fps = 0;
  let status = '';
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    status =
      (await mixer
        .locator('.cam-status')
        .textContent()
        .catch(() => '')) ?? '';
    fps = Number(/(\d+) fps/.exec(status)?.[1] ?? 0);
    if (fps > 0) break;
  }
  check('gesture worker runs MediaPipe on camera frames', fps > 0, status.trim());
  const camErr = await mixer.locator('.cam-warn').allTextContents();
  if (camErr.length) console.info('camera notes:', camErr.join(' | '));

  await sleep(8000); // let the worker finish its delegate benchmark
  const camLine =
    (await mixer.locator('.debug-grid').first().textContent())?.replace(/\s+/g, ' ') ?? '';
  console.info('worker:', /Worker.*?brightness: \S+/.exec(camLine)?.[0] ?? camLine.slice(0, 200));
  const longTasks = /long tasks \(>50 ms\): (\d+) · max (\S+)/.exec(camLine);
  if (longTasks) console.info(`main-thread long tasks: ${longTasks[1]} (max ${longTasks[2]} ms)`);

  // settings + help open
  await mixer.keyboard.press('Shift+Slash');
  check(
    'help overlay opens with ?',
    (await mixer.locator('[aria-label="Gestures and keyboard shortcuts"]').count()) === 1,
  );
  await mixer.keyboard.press('Escape');
  await mixer.keyboard.press('Control+Shift+D');

  if (shotPath) await mixer.screenshot({ path: shotPath });

  // master recording (in-tab mode: decks are tab-captured into the Mixer)
  await mixer.getByRole('button', { name: '● Record mix' }).click();
  check(
    'recording shows the personal-use notice',
    (await mixer.getByText('Recordings are for personal use only.').count()) === 1,
  );
  await mixer.getByRole('button', { name: '● Start recording' }).click();
  await sleep(3500);
  const recOn = await mixer.locator('.rec-dot').count();
  const waiting = (await mixer.locator('.topbar .warn').allTextContents()).join(' ');
  await mixer.getByRole('button', { name: '■ Stop' }).click();
  await mixer.waitForSelector('text=Mix ready', { timeout: 10000 }).catch(() => undefined);
  const ready = (await mixer.locator('.topbar').textContent()) ?? '';
  const size = /Mix ready \(([\d.]+ [KM]B)\)/.exec(ready)?.[1] ?? '';
  check('recording produces a .webm', recOn === 1 && size !== '', size);
  // Chrome only captures a tab after the extension was invoked on it (toolbar click), which
  // automation cannot do: verify the UI asks for exactly that.
  check(
    'recording asks for the toolbar grant on uncaptured deck tabs',
    /toolbar button/.test(waiting) || waiting === '',
    waiting || 'captured directly',
  );
  await mixer.getByRole('button', { name: 'Discard' }).click();

  // tab-capture fallback: deck B set to capture mode, enabled with one click
  await mixer.getByRole('button', { name: 'Eject deck B' }).click();
  await mixer.keyboard.press('o');
  await mixer.getByRole('tab', { name: 'Decks' }).click();
  await mixer
    .locator('label', { hasText: 'Audio mode for new decks' })
    .locator('select')
    .selectOption('capture');
  await mixer.keyboard.press('Escape'); // also closes the debug panel
  await mixer.keyboard.press('Control+Shift+D');
  await mixer.getByRole('button', { name: 'Load on deck B' }).nth(1).click();
  const enable = mixer.getByRole('button', { name: 'Enable audio for this deck' });
  await enable.waitFor({ timeout: 8000 });
  await enable.click();
  await sleep(2500);
  const bRow = await row('B');
  const hint = await mixer.locator('.deck').nth(1).locator('.callout').allTextContents();
  const logTail = (await mixer.locator('.debug-log').textContent()) ?? '';
  console.info(
    'log tail:\n' +
      logTail
        .split('\n')
        .filter((l) => /capture|record/i.test(l))
        .slice(-6)
        .join('\n'),
  );
  const captured = bRow.mode === 'capture' && bRow.ctx === 'mixer' && bRow.peak > 0.005;
  const asksGrant = hint.some((h) => h.includes('click the AirDeck toolbar button'));
  check(
    'tab-capture fallback: processes in the Mixer, or asks for the toolbar grant',
    captured || asksGrant,
    captured ? JSON.stringify(bRow) : 'needs the manual toolbar click (see docs/TESTING.md)',
  );

  // tab closed -> deck empties
  await tabB.close();
  await sleep(1500);
  const empty = await mixer.locator('.deck.is-empty').count();
  check('closing a deck tab empties the deck', empty === 1);

  // navigation to a new video updates the deck
  await tabA.evaluate(() => {
    history.pushState({}, '', '/watch?v=CCCCCCCCCCC');
    document.querySelector('yt-formatted-string').textContent = 'Smoke Track C';
    document.dispatchEvent(new Event('yt-navigate-finish'));
  });
  await sleep(1200);
  const t2 = await mixer.locator('.deck-track').first().textContent();
  check('in-app navigation updates the deck', t2?.includes('Smoke Track C') ?? false, t2 ?? '');
} catch (e) {
  check(
    'smoke run completed without exceptions',
    false,
    e instanceof Error ? e.message : String(e),
  );
} finally {
  check('no console errors', errors.length === 0, errors.slice(0, 5).join(' || '));
  check('no requests to external hosts', external.length === 0, external.slice(0, 3).join(', '));
  await ctx.close();
  rmSync(userDir, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.info(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
