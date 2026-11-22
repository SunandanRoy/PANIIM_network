import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import manifest from './manifest.config';

export default defineConfig({
  plugins: [react(), crx({ manifest })],
  build: {
    target: 'chrome120',
    sourcemap: false,
    rollupOptions: {
      input: { mixer: 'mixer.html' },
    },
    chunkSizeWarningLimit: 1500,
  },
  worker: { format: 'es' },
  server: { port: 5173, strictPort: true, hmr: { port: 5173 } },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
} as import('vite').UserConfig & { test: unknown });
