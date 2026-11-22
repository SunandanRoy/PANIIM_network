// Build-setup step: copies the MediaPipe wasm runtime from node_modules and downloads the
// hand_landmarker.task (float16) model ONCE into public/mediapipe/. Nothing is fetched at runtime.
import { mkdir, copyFile, readdir, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasmSrc = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const outDir = join(root, 'public/mediapipe');
const wasmOut = join(outDir, 'wasm');
const modelOut = join(outDir, 'hand_landmarker.task');
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

async function main() {
  if (!existsSync(wasmSrc)) {
    console.error('node_modules/@mediapipe/tasks-vision not found. Run `npm install` first.');
    process.exit(1);
  }
  await mkdir(wasmOut, { recursive: true });
  // Only the module build is used (the gesture worker is an ES module worker).
  const wanted = ['vision_wasm_module_internal.js', 'vision_wasm_module_internal.wasm'];
  const files = await readdir(wasmSrc);
  for (const f of wanted) {
    if (!files.includes(f)) throw new Error(`Missing ${f} in @mediapipe/tasks-vision/wasm`);
    await copyFile(join(wasmSrc, f), join(wasmOut, f));
    console.info(`copied wasm/${f}`);
  }
  const force = process.argv.includes('--force');
  if (existsSync(modelOut) && !force && (await stat(modelOut)).size > 1_000_000) {
    console.info('hand_landmarker.task already present (use --force to re-download)');
    return;
  }
  console.info(`downloading model from ${MODEL_URL}`);
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error(`Model download failed: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1_000_000) throw new Error('Model download looks truncated');
  await writeFile(modelOut, buf);
  console.info(`saved hand_landmarker.task (${(buf.length / 1e6).toFixed(1)} MB)`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
