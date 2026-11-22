// Generates synthetic, "recorded" landmark sequences for the gesture engine tests.
// Output: tests/fixtures/*.json  ({ name, description, fps, frames: [{ t, hands: RawHand[] }] })
//
// A tiny hand model builds 21 MediaPipe-style landmarks from: wrist position (user space,
// mirrored selfie view), hand size, wrist roll, and per-finger poses. The result is converted to
// raw (un-mirrored) camera coordinates, exactly like real HandLandmarker output.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'tests/fixtures');
mkdirSync(outDir, { recursive: true });

const FPS = 30;
const DT = 1000 / FPS;

// Deterministic jitter (mulberry32) to imitate tracker noise.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Hand-local coordinates for a RIGHT hand, palm facing the camera, fingers up, in user space:
// x to the user's right, y down. Units: wrist -> middle MCP = 1. Thumb on the left (-x).
const MCP = { index: [-0.25, -0.95], middle: [0, -1], ring: [0.22, -0.93], pinky: [0.42, -0.85] };
const FAN = { index: -0.12, middle: 0, ring: 0.1, pinky: 0.22 };
const LEN = {
  index: [0.45, 0.27, 0.24],
  middle: [0.5, 0.3, 0.25],
  ring: [0.46, 0.28, 0.24],
  pinky: [0.36, 0.22, 0.2],
};

function finger(name, state) {
  const [mx, my] = MCP[name];
  const [l1, l2, l3] = LEN[name];
  if (state === 'ext') {
    const dx = FAN[name];
    const n = Math.hypot(dx, 1);
    const ux = dx / n;
    const uy = -1 / n;
    return [
      [mx, my],
      [mx + ux * l1, my + uy * l1],
      [mx + ux * (l1 + l2), my + uy * (l1 + l2)],
      [mx + ux * (l1 + l2 + l3), my + uy * (l1 + l2 + l3)],
    ];
  }
  if (state === 'curl') {
    // PIP up/forward, tip folded back into the palm (closer to the wrist than the MCP).
    return [
      [mx, my],
      [mx, my - 0.33],
      [mx + 0.02, my - 0.1],
      [mx + 0.03, my + 0.2],
    ];
  }
  // 'pinchIndex': index curved towards the thumb, tip in front of the palm
  return [
    [mx, my],
    [mx - 0.1, my - 0.38],
    [mx - 0.22, my - 0.48],
    [mx - 0.32, my - 0.42],
  ];
}

function thumb(state, indexTip) {
  const base = [
    [-0.25, -0.15],
    [-0.45, -0.32],
    [-0.6, -0.5],
  ];
  let tip;
  if (state === 'out') tip = [-0.85, -0.6];
  else if (state === 'pinch') tip = [indexTip[0] + 0.03, indexTip[1] + 0.03];
  else if (state === 'fist')
    tip = [0.12, -0.98]; // across the middle phalanges
  else tip = [-0.12, -0.62]; // tucked
  return [...base, tip];
}

const POSES = {
  open: { index: 'ext', middle: 'ext', ring: 'ext', pinky: 'ext', thumb: 'out' },
  relaxed: { index: 'ext', middle: 'ext', ring: 'ext', pinky: 'ext', thumb: 'tuck' },
  pinch: { index: 'pinchIndex', middle: 'ext', ring: 'ext', pinky: 'ext', thumb: 'pinch' },
  pinchClosed: { index: 'pinchIndex', middle: 'curl', ring: 'curl', pinky: 'curl', thumb: 'pinch' },
  fist: { index: 'curl', middle: 'curl', ring: 'curl', pinky: 'curl', thumb: 'fist' },
  three: { index: 'ext', middle: 'ext', ring: 'ext', pinky: 'curl', thumb: 'tuck' },
  point: { index: 'ext', middle: 'curl', ring: 'curl', pinky: 'curl', thumb: 'tuck' },
};

/**
 * @param side 'left' | 'right'
 * @param wrist [x, y] user-space wrist position
 * @param pose key of POSES
 * @param rollDeg wrist roll
 * @param size hand scale in normalized image units
 * @param back true = back of the hand towards the camera
 */
function hand({ side, wrist, pose, rollDeg = 0, size = 0.11, back = false, score = 0.95 }, jitter) {
  const p = POSES[pose];
  const fingers = ['index', 'middle', 'ring', 'pinky'].map((f) => finger(f, p[f]));
  const th = thumb(p.thumb, fingers[0][3]);
  const local = [[0, 0], ...th, ...fingers.flat()];
  // left hand (palm facing) is the mirror image of the right hand; back-facing mirrors again
  const mirror = (side === 'left') !== back ? -1 : 1;
  const r = (rollDeg * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const landmarks = local.map(([lx, ly], i) => {
    const x0 = lx * mirror;
    const xr = x0 * cos - ly * sin;
    const yr = x0 * sin + ly * cos;
    const ux = wrist[0] + xr * size + (jitter() - 0.5) * 0.002;
    const uy = wrist[1] + yr * size + (jitter() - 0.5) * 0.002;
    // user space is mirrored: raw camera x = 1 - ux
    return { x: +(1 - ux).toFixed(5), y: +uy.toFixed(5), z: +(-0.01 * (i % 5)).toFixed(4) };
  });
  return { landmarks, handedness: side === 'left' ? 'Left' : 'Right', score };
}

/** keyframes: [{ ms, hands: [{side, wrist, pose, rollDeg?, ...}] }] — linear interpolation of wrist/roll. */
function sequence(name, description, segments, seed = 1) {
  const jitter = rng(seed);
  const frames = [];
  let t = 1000;
  for (const seg of segments) {
    const n = Math.max(1, Math.round(seg.ms / DT));
    for (let i = 0; i < n; i++) {
      const a = n === 1 ? 1 : i / (n - 1);
      const hands = (seg.hands ?? []).map((h) => {
        const from = h.from ?? h.wrist;
        const to = h.to ?? h.wrist;
        const roll0 = h.rollFrom ?? h.rollDeg ?? 0;
        const roll1 = h.rollTo ?? h.rollDeg ?? 0;
        return hand(
          {
            ...h,
            wrist: [from[0] + (to[0] - from[0]) * a, from[1] + (to[1] - from[1]) * a],
            rollDeg: roll0 + (roll1 - roll0) * a,
          },
          jitter,
        );
      });
      frames.push({ t: Math.round(t), hands });
      t += DT;
    }
  }
  const file = join(outDir, `${name}.json`);
  writeFileSync(file, JSON.stringify({ name, description, fps: FPS, frames }));
  console.info(`wrote ${name}.json (${frames.length} frames)`);
}

const R = (o) => ({ side: 'right', wrist: [0.7, 0.75], ...o });
const Lh = (o) => ({ side: 'left', wrist: [0.3, 0.75], ...o });

sequence('pose_gallery', 'Each pose held for 300 ms with the right hand, then the left hand', [
  ...['open', 'relaxed', 'pinch', 'pinchClosed', 'fist', 'three', 'point'].map((pose) => ({
    ms: 300,
    hands: [R({ pose })],
  })),
  ...['open', 'pinch', 'fist', 'three', 'point'].map((pose) => ({
    ms: 300,
    hands: [Lh({ pose })],
  })),
  { ms: 300, hands: [R({ pose: 'open', back: true })] },
]);

sequence('pinch_volume_up', 'Right hand pinches, moves up 0.25, releases', [
  { ms: 300, hands: [R({ pose: 'relaxed' })] },
  { ms: 200, hands: [R({ pose: 'pinch' })] },
  { ms: 700, hands: [R({ pose: 'pinch', from: [0.7, 0.75], to: [0.7, 0.5] })] },
  { ms: 400, hands: [R({ pose: 'pinch', wrist: [0.7, 0.5] })] },
  { ms: 300, hands: [R({ pose: 'relaxed', wrist: [0.7, 0.5] })] },
  { ms: 400, hands: [R({ pose: 'relaxed', from: [0.7, 0.5], to: [0.7, 0.8] })] },
]);

sequence('pinch_dead_zone', 'Right hand pinches and wobbles 4 px only: nothing may change', [
  { ms: 300, hands: [R({ pose: 'relaxed' })] },
  { ms: 300, hands: [R({ pose: 'pinch' })] },
  { ms: 300, hands: [R({ pose: 'pinch', from: [0.7, 0.75], to: [0.7, 0.742] })] },
  { ms: 300, hands: [R({ pose: 'pinch', from: [0.7, 0.742], to: [0.7, 0.756] })] },
  { ms: 300, hands: [R({ pose: 'relaxed', wrist: [0.7, 0.756] })] },
]);

sequence('pinch_rotate_filter', 'Left hand pinches, rolls +40 deg, back to -30 deg, releases', [
  { ms: 300, hands: [Lh({ pose: 'relaxed' })] },
  { ms: 200, hands: [Lh({ pose: 'pinch' })] },
  { ms: 800, hands: [Lh({ pose: 'pinch', rollFrom: 0, rollTo: 40 })] },
  { ms: 300, hands: [Lh({ pose: 'pinch', rollDeg: 40 })] },
  { ms: 1200, hands: [Lh({ pose: 'pinch', rollFrom: 40, rollTo: -30 })] },
  { ms: 300, hands: [Lh({ pose: 'pinch', rollDeg: -30 })] },
  { ms: 300, hands: [Lh({ pose: 'relaxed', rollDeg: -30 })] },
]);

sequence('both_pinch_crossfader', 'Both hands pinch, hold, move right 0.15 together, release', [
  { ms: 300, hands: [Lh({ pose: 'relaxed' }), R({ pose: 'relaxed' })] },
  { ms: 400, hands: [Lh({ pose: 'pinch' }), R({ pose: 'pinch' })] },
  {
    ms: 800,
    hands: [
      Lh({ pose: 'pinch', from: [0.3, 0.75], to: [0.45, 0.75] }),
      R({ pose: 'pinch', from: [0.7, 0.75], to: [0.85, 0.75] }),
    ],
  },
  {
    ms: 300,
    hands: [Lh({ pose: 'pinch', wrist: [0.45, 0.75] }), R({ pose: 'pinch', wrist: [0.85, 0.75] })],
  },
  {
    ms: 300,
    hands: [
      Lh({ pose: 'relaxed', wrist: [0.45, 0.75] }),
      R({ pose: 'relaxed', wrist: [0.85, 0.75] }),
    ],
  },
]);

sequence('both_pinch_brief', 'Both hands pinch for only 100 ms: the crossfader must not engage', [
  { ms: 300, hands: [Lh({ pose: 'relaxed' }), R({ pose: 'relaxed' })] },
  { ms: 100, hands: [Lh({ pose: 'pinch' }), R({ pose: 'pinch' })] },
  { ms: 300, hands: [Lh({ pose: 'relaxed' }), R({ pose: 'relaxed' })] },
]);

sequence(
  'fist_hold',
  'Right fist held 600 ms (one toggle), released, then a quick 200 ms fist (ignored)',
  [
    { ms: 300, hands: [R({ pose: 'relaxed' })] },
    { ms: 600, hands: [R({ pose: 'fist' })] },
    { ms: 400, hands: [R({ pose: 'relaxed' })] },
    { ms: 200, hands: [R({ pose: 'fist' })] },
    { ms: 400, hands: [R({ pose: 'relaxed' })] },
  ],
);

sequence('three_finger_kill', 'Left three fingers: move down (kill), then up (restore)', [
  { ms: 300, hands: [Lh({ pose: 'relaxed' })] },
  { ms: 300, hands: [Lh({ pose: 'three' })] },
  { ms: 400, hands: [Lh({ pose: 'three', from: [0.3, 0.75], to: [0.3, 0.87] })] },
  { ms: 300, hands: [Lh({ pose: 'three', wrist: [0.3, 0.87] })] },
  { ms: 500, hands: [Lh({ pose: 'three', from: [0.3, 0.87], to: [0.3, 0.7] })] },
  { ms: 300, hands: [Lh({ pose: 'relaxed', wrist: [0.3, 0.7] })] },
]);

sequence('pinch_flick', 'Right pinch then a fast flick right (0.25 in 130 ms)', [
  { ms: 300, hands: [R({ pose: 'relaxed', wrist: [0.55, 0.7] })] },
  { ms: 300, hands: [R({ pose: 'pinch', wrist: [0.55, 0.7] })] },
  { ms: 133, hands: [R({ pose: 'pinch', from: [0.55, 0.7], to: [0.8, 0.7] })] },
  { ms: 300, hands: [R({ pose: 'pinch', wrist: [0.8, 0.7] })] },
  { ms: 300, hands: [R({ pose: 'relaxed', wrist: [0.8, 0.7] })] },
]);

sequence('slow_pinch_drag', 'Right pinch drifting slowly right: no flick may fire', [
  { ms: 300, hands: [R({ pose: 'relaxed', wrist: [0.55, 0.7] })] },
  { ms: 300, hands: [R({ pose: 'pinch', wrist: [0.55, 0.7] })] },
  { ms: 1500, hands: [R({ pose: 'pinch', from: [0.55, 0.7], to: [0.8, 0.7] })] },
  { ms: 300, hands: [R({ pose: 'relaxed', wrist: [0.8, 0.7] })] },
]);

sequence('double_pinch', 'Right: two quick pinches (100 ms each, 170 ms apart)', [
  { ms: 400, hands: [R({ pose: 'relaxed' })] },
  { ms: 100, hands: [R({ pose: 'pinch' })] },
  { ms: 170, hands: [R({ pose: 'relaxed' })] },
  { ms: 100, hands: [R({ pose: 'pinch' })] },
  { ms: 400, hands: [R({ pose: 'relaxed' })] },
]);

sequence('slow_double_pinch', 'Right: two pinches 600 ms apart (not a double pinch)', [
  { ms: 400, hands: [R({ pose: 'relaxed' })] },
  { ms: 100, hands: [R({ pose: 'pinch' })] },
  { ms: 600, hands: [R({ pose: 'relaxed' })] },
  { ms: 100, hands: [R({ pose: 'pinch' })] },
  { ms: 400, hands: [R({ pose: 'relaxed' })] },
]);

sequence(
  'point_dwell',
  'Right index points and holds still 900 ms, moves away, comes back briefly',
  [
    { ms: 300, hands: [R({ pose: 'relaxed', wrist: [0.6, 0.7] })] },
    { ms: 900, hands: [R({ pose: 'point', wrist: [0.6, 0.7] })] },
    { ms: 200, hands: [R({ pose: 'point', from: [0.6, 0.7], to: [0.45, 0.6] })] },
    { ms: 300, hands: [R({ pose: 'point', wrist: [0.45, 0.6] })] },
    { ms: 300, hands: [R({ pose: 'relaxed', wrist: [0.45, 0.6] })] },
  ],
);

sequence(
  'open_palm_freeze',
  'Palm 1.2 s (freeze), pinch+move (ignored), palm 1.2 s (unfreeze), pinch+move (works)',
  [
    { ms: 300, hands: [R({ pose: 'relaxed' })] },
    { ms: 1200, hands: [R({ pose: 'open' })] },
    { ms: 300, hands: [R({ pose: 'relaxed' })] },
    { ms: 200, hands: [R({ pose: 'pinch' })] },
    { ms: 500, hands: [R({ pose: 'pinch', from: [0.7, 0.75], to: [0.7, 0.55] })] },
    { ms: 300, hands: [R({ pose: 'relaxed', wrist: [0.7, 0.55] })] },
    { ms: 1200, hands: [R({ pose: 'open', wrist: [0.7, 0.55] })] },
    { ms: 300, hands: [R({ pose: 'relaxed', wrist: [0.7, 0.55] })] },
    { ms: 200, hands: [R({ pose: 'pinch', wrist: [0.7, 0.55] })] },
    { ms: 500, hands: [R({ pose: 'pinch', from: [0.7, 0.55], to: [0.7, 0.75] })] },
    { ms: 300, hands: [R({ pose: 'relaxed', wrist: [0.7, 0.75] })] },
  ],
);

sequence(
  'back_of_hand',
  'Open hand with the back towards the camera, held 1.5 s: must NOT freeze',
  [
    { ms: 300, hands: [R({ pose: 'relaxed' })] },
    { ms: 1500, hands: [R({ pose: 'open', back: true })] },
  ],
);

sequence(
  'tracking_loss',
  'Right pinch moves up, hand vanishes mid-move, reappears relaxed elsewhere',
  [
    { ms: 300, hands: [R({ pose: 'relaxed' })] },
    { ms: 200, hands: [R({ pose: 'pinch' })] },
    { ms: 300, hands: [R({ pose: 'pinch', from: [0.7, 0.75], to: [0.7, 0.62] })] },
    { ms: 500, hands: [] },
    { ms: 300, hands: [R({ pose: 'pinch', wrist: [0.6, 0.4] })] },
    { ms: 300, hands: [R({ pose: 'pinch', from: [0.6, 0.4], to: [0.6, 0.3] })] },
  ],
);

sequence('gating', 'Low-confidence hand and a hand touching the frame edge: both ignored', [
  { ms: 300, hands: [R({ pose: 'pinch', score: 0.4 })] },
  { ms: 500, hands: [R({ pose: 'pinch', score: 0.4, from: [0.7, 0.75], to: [0.7, 0.45] })] },
  { ms: 300, hands: [R({ pose: 'pinch', wrist: [0.97, 0.75] })] },
  { ms: 500, hands: [R({ pose: 'pinch', from: [0.97, 0.75], to: [0.97, 0.45] })] },
]);
