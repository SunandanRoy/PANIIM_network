/** MediaPipe hand landmark indices, types and small geometry helpers. */

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

export type Side = 'left' | 'right';

/** One detected hand as delivered by the worker (raw, un-mirrored image coordinates). */
export interface RawHand {
  landmarks: Point3[];
  handedness: 'Left' | 'Right';
  /** Handedness classification score, used as presence confidence. */
  score: number;
}

export interface FrameInput {
  /** Capture timestamp in ms (monotonic). */
  t: number;
  hands: RawHand[];
}

export const LM = {
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_DIP: 7,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_DIP: 11,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_PIP: 14,
  RING_DIP: 15,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_DIP: 19,
  PINKY_TIP: 20,
} as const;

/** Skeleton connections for drawing the ghost hands. */
export const HAND_CONNECTIONS: [number, number][] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  [13, 17],
  [17, 18],
  [18, 19],
  [19, 20],
  [0, 17],
];

export const dist2d = (a: Point3, b: Point3): number => Math.hypot(a.x - b.x, a.y - b.y);

export const mid = (a: Point3, b: Point3): Point3 => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
  z: (a.z + b.z) / 2,
});

/** Signed smallest difference a - b in degrees, in (-180, 180]. */
export function angleDiffDeg(a: number, b: number): number {
  let d = a - b;
  while (d > 180) d -= 360;
  while (d <= -180) d += 360;
  return d;
}

export const FRAME_W = 640;
export const FRAME_H = 480;
