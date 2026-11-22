import { defineManifest } from '@crxjs/vite-plugin';
import pkg from './package.json' with { type: 'json' };

export default defineManifest({
  manifest_version: 3,
  name: 'AirDeck',
  description: 'Gesture-controlled YouTube mixer. Camera frames never leave your device.',
  version: pkg.version,
  minimum_chrome_version: '124',
  icons: {
    16: 'icons/icon16.png',
    32: 'icons/icon32.png',
    48: 'icons/icon48.png',
    128: 'icons/icon128.png',
  },
  action: {
    default_title: 'Open AirDeck Mixer',
    default_icon: { 16: 'icons/icon16.png', 32: 'icons/icon32.png' },
  },
  background: { service_worker: 'src/background/service-worker.ts', type: 'module' },
  permissions: ['tabs', 'scripting', 'storage', 'tabCapture'],
  optional_permissions: ['downloads'],
  host_permissions: ['*://*.youtube.com/*'],
  content_scripts: [
    {
      matches: ['*://*.youtube.com/*'],
      js: ['src/content/deck-agent.ts'],
      run_at: 'document_idle',
    },
  ],
  content_security_policy: {
    extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
  },
});
