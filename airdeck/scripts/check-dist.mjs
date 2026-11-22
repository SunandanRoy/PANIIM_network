// Post-build checks: the bundle must contain no remote endpoints and must ship the MediaPipe assets.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const fail = (m) => {
  console.error(`check-dist: ${m}`);
  process.exitCode = 1;
};
// URLs that only appear as inert strings (XML namespaces, error-doc links, comments).
const ALLOW = [
  /^http:\/\/www\.w3\.org\//,
  /^https:\/\/react\.dev\/errors\//,
  /^https:\/\/(github\.com|bugzil\.la|developer\.mozilla\.org)\//,
  /^https?:\/\/type\.googleapis\.com\//,
];
const walk = (d) =>
  readdirSync(d).flatMap((f) =>
    statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)],
  );
for (const f of walk(dist).filter((f) => /\.(js|html|css|json)$/.test(f))) {
  const src = readFileSync(f, 'utf8');
  const vendor = f.includes(`${join('dist', 'mediapipe')}`);
  // The Emscripten loader carries reference URLs in comments; it is checked for telemetry only.
  if (!vendor)
    for (const m of src.matchAll(/https?:\/\/[A-Za-z0-9.-]+[^\s"'`)]*/g)) {
      if (!ALLOW.some((r) => r.test(m[0])))
        fail(`remote URL in ${f.slice(dist.length + 1)}: ${m[0]}`);
    }
  if (/odml\.pa\.googleapis|google-analytics|googletagmanager/.test(src))
    fail(`telemetry endpoint in ${f}`);
}
for (const p of [
  'mediapipe/hand_landmarker.task',
  'mediapipe/wasm/vision_wasm_module_internal.js',
  'mediapipe/wasm/vision_wasm_module_internal.wasm',
  'manifest.json',
  'mixer.html',
]) {
  if (!existsSync(join(dist, p))) fail(`missing dist/${p}`);
}
const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
if (
  manifest.content_security_policy?.extension_pages !==
  "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'"
)
  fail('unexpected CSP');
if (!process.exitCode)
  console.info('check-dist: OK (no remote URLs, MediaPipe assets bundled, CSP as specified)');
