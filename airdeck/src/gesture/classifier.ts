/**
 * Per-frame hand pose classification from (filtered, user-space) landmarks.
 * User space = mirrored selfie view: x grows to the user's right, y grows downwards.
 * Distances are normalised by hand scale (wrist -> middle MCP) so they work at any distance.
 */
import type { GestureConfig } from './config';
import { LM, dist2d, mid, type Point3, type Side } from './landmarks';

export type Pose = 'openPalm' | 'fist' | 'pinch' | 'three' | 'point' | 'other';

export interface HandFeatures {
  scale: number;
  pinchDist: number;
  pinchPoint: Point3;
  /** Stable reference for hand movement (unaffected by finger motion). */
  wrist: Point3;
  indexTip: Point3;
  /** Wrist roll: angle (deg) of the index-MCP -> pinky-MCP vector. */
  rollDeg: number;
  extended: [boolean, boolean, boolean, boolean]; // index, middle, ring, pinky
  curled: [boolean, boolean, boolean, boolean];
  thumbOut: boolean;
  palmFacing: boolean;
  fingersUp: boolean;
  indexTipInPalm: boolean;
}

const FINGERS: [number, number, number][] = [
  [LM.INDEX_MCP, LM.INDEX_PIP, LM.INDEX_TIP],
  [LM.MIDDLE_MCP, LM.MIDDLE_PIP, LM.MIDDLE_TIP],
  [LM.RING_MCP, LM.RING_PIP, LM.RING_TIP],
  [LM.PINKY_MCP, LM.PINKY_PIP, LM.PINKY_TIP],
];

export function features(lm: Point3[], side: Side, cfg: GestureConfig): HandFeatures | null {
  if (lm.length < 21) return null;
  const p = (i: number): Point3 => lm[i] as Point3;
  const wrist = p(LM.WRIST);
  const scale = Math.max(1e-4, dist2d(wrist, p(LM.MIDDLE_MCP)));
  const extended = [false, false, false, false] as [boolean, boolean, boolean, boolean];
  const curled = [false, false, false, false] as [boolean, boolean, boolean, boolean];
  FINGERS.forEach(([, pip, tip], i) => {
    const dTip = dist2d(wrist, p(tip));
    const dPip = dist2d(wrist, p(pip));
    extended[i] = dTip > dPip * cfg.fingerExtendRatio;
    curled[i] = dTip < dPip * cfg.fingerCurlRatio;
  });
  const thumbTip = p(LM.THUMB_TIP);
  const indexTip = p(LM.INDEX_TIP);
  const iMcp = p(LM.INDEX_MCP);
  const kMcp = p(LM.PINKY_MCP);
  const roll = (Math.atan2(kMcp.y - iMcp.y, kMcp.x - iMcp.x) * 180) / Math.PI;
  // 2D palm orientation: cross product of wrist->indexMCP and wrist->pinkyMCP.
  const ax = iMcp.x - wrist.x;
  const ay = iMcp.y - wrist.y;
  const bx = kMcp.x - wrist.x;
  const by = kMcp.y - wrist.y;
  const cross = ax * by - ay * bx;
  const expected = (side === 'right' ? 1 : -1) * (cfg.palmFacingSign >= 0 ? 1 : -1);
  return {
    scale,
    pinchDist: dist2d(thumbTip, indexTip) / scale,
    pinchPoint: mid(thumbTip, indexTip),
    wrist,
    indexTip,
    rollDeg: roll,
    extended,
    curled,
    thumbOut: dist2d(thumbTip, iMcp) / scale > 0.55,
    palmFacing: cross * expected > 0,
    fingersUp: p(LM.MIDDLE_TIP).y < wrist.y - scale,
    indexTipInPalm: dist2d(indexTip, wrist) < dist2d(iMcp, wrist),
  };
}

/** @param wasPinching previous frame's pinch state (pinch hysteresis). */
export function classify(f: HandFeatures, wasPinching: boolean, cfg: GestureConfig): Pose {
  const [ie, me, re, pe] = f.extended;
  const [ic, mc, rc, pc] = f.curled;
  if (ie && me && re && pe && f.thumbOut && f.palmFacing && f.fingersUp) return 'openPalm';
  if (ic && mc && rc && pc && f.indexTipInPalm) return 'fist';
  const pinchThreshold = wasPinching ? cfg.pinchOff : cfg.pinchOn;
  if (f.pinchDist < pinchThreshold && !f.indexTipInPalm) return 'pinch';
  if (ie && me && re && pc) return 'three';
  if (ie && mc && rc && pc) return 'point';
  return 'other';
}
