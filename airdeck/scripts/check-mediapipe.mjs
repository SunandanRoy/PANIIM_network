// Fails the build early with a clear message if `npm run setup-mediapipe` was not run.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const need = [
  'public/mediapipe/hand_landmarker.task',
  'public/mediapipe/wasm/vision_wasm_module_internal.js',
  'public/mediapipe/wasm/vision_wasm_module_internal.wasm',
];
const missing = need.filter((p) => !existsSync(join(root, p)));
if (missing.length) {
  console.error(
    `Missing MediaPipe assets:\n  ${missing.join('\n  ')}\nRun: npm run setup-mediapipe`,
  );
  process.exit(1);
}
