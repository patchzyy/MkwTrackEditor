/**
 * The chase-camera maths, in game units.
 *
 * Split out of `playtestCamera.ts` on purpose: that file imports the vendored noclip `Camera`
 * module, which touches `window` at import time and so cannot be loaded from a node test. This
 * file is pure arithmetic and has its own unit tests.
 */

import type { PlaytestKartState, PlaytestQuat, PlaytestVec3 } from '../../lib/playtest/types';

export interface ChaseCameraParams {
  /** Distance behind the kart at a standstill, in game units. */
  distance: number;
  /** Height above the kart's origin. */
  height: number;
  /** How far ahead of the kart the camera looks. */
  targetAhead: number;
  /** Height of the look-at point above the kart's origin. */
  targetHeight: number;
  /** Extra distance at full speed, blended in by `speed / speedReference`. */
  speedDistance: number;
  /** Speed (units per frame) at which `speedDistance` is fully applied. */
  speedReference: number;
  /** Fraction of the remaining gap closed per 60 Hz frame. 1 disables smoothing. */
  positionSmoothing: number;
  targetSmoothing: number;
}

/**
 * Tuned against the bundled dummy kart so it fills roughly as much of the frame as in-game. The
 * look-at point sits well above the kart so the kart lands in the bottom third of the frame and
 * the road ahead gets the rest.
 */
export const DEFAULT_CHASE_CAMERA_PARAMS: Readonly<ChaseCameraParams> = Object.freeze({
  distance: 480,
  height: 185,
  targetAhead: 600,
  targetHeight: 150,
  speedDistance: 170,
  speedReference: 16,
  positionSmoothing: 0.22,
  targetSmoothing: 0.3,
});

export interface ChaseCameraState {
  position: PlaytestVec3;
  target: PlaytestVec3;
  /** False until the first step, which snaps instead of easing in from the origin. */
  initialized: boolean;
}

export function createChaseCameraState(): ChaseCameraState {
  return { position: { x: 0, y: 0, z: 0 }, target: { x: 0, y: 0, z: 0 }, initialized: false };
}

/** Rotates `v` by the unit quaternion `q`. */
export function rotateByQuat(q: PlaytestQuat, v: PlaytestVec3): PlaytestVec3 {
  // t = 2 * (q.xyz x v); v' = v + q.w * t + q.xyz x t
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

/** The kart's forward axis. Mario Kart Wii karts face local +Z, the same way a KMP rotation does. */
export function kartForward(rotation: PlaytestQuat): PlaytestVec3 {
  return rotateByQuat(rotation, { x: 0, y: 0, z: 1 });
}

export type ChaseCameraKart = Pick<PlaytestKartState, 'position' | 'mainRotation' | 'speed' | 'gravityUp'>;

/** Where the camera would sit and look with no smoothing at all. */
export function chaseCameraGoal(
  kart: ChaseCameraKart,
  params: ChaseCameraParams = DEFAULT_CHASE_CAMERA_PARAMS,
): { position: PlaytestVec3; target: PlaytestVec3 } {
  const forward = kartForward(kart.mainRotation);
  const up = kart.gravityUp ?? { x: 0, y: 1, z: 0 };
  // project onto the local horizon so a downhill doesn't put the eye in the road.
  const vertical = forward.x * up.x + forward.y * up.y + forward.z * up.z;
  let x = forward.x - up.x * vertical;
  let y = forward.y - up.y * vertical;
  let z = forward.z - up.z * vertical;
  if (Math.hypot(x, y, z) < 1e-5) {
    const right = rotateByQuat(kart.mainRotation, { x: 1, y: 0, z: 0 });
    x = right.y * up.z - right.z * up.y;
    y = right.z * up.x - right.x * up.z;
    z = right.x * up.y - right.y * up.x;
  }
  const length = Math.hypot(x, y, z);
  const speedBlend = Math.min(1, Math.max(0, Math.abs(kart.speed) / Math.max(1e-5, params.speedReference)));
  const distance = params.distance + params.speedDistance * speedBlend;
  const offset = (ahead: number, height: number) => ({
    x: kart.position.x + up.x * height + x / length * ahead,
    y: kart.position.y + up.y * height + y / length * ahead,
    z: kart.position.z + up.z * height + z / length * ahead,
  });
  return { position: offset(-distance, params.height), target: offset(params.targetAhead, params.targetHeight) };
}

/**
 * Converts a per-frame smoothing factor into the factor for `frames` frames, so the camera eases
 * at the same rate whether the display runs at 30, 60 or 144 Hz.
 */
export function smoothingForFrames(perFrame: number, frames: number): number {
  const clamped = Math.min(1, Math.max(0, perFrame));
  if (clamped >= 1) return 1;
  if (!(frames > 0)) return 0;
  return 1 - Math.pow(1 - clamped, frames);
}

function ease(current: number, goal: number, alpha: number): number {
  return current + (goal - current) * alpha;
}

/**
 * Advances the chase camera by `frames` 60 Hz frames. Mutates and returns `state`, so one object
 * can serve the whole session.
 */
export function stepChaseCamera(
  state: ChaseCameraState,
  kart: ChaseCameraKart,
  params: ChaseCameraParams = DEFAULT_CHASE_CAMERA_PARAMS,
  frames = 1,
): ChaseCameraState {
  const goal = chaseCameraGoal(kart, params);
  const up = kart.gravityUp;
  const eye = state.position;
  const p = kart.position;
  const behindRoad = up && (eye.x - p.x) * up.x + (eye.y - p.y) * up.y + (eye.z - p.z) * up.z <= 0;
  if (!state.initialized || behindRoad) {
    state.position.x = goal.position.x;
    state.position.y = goal.position.y;
    state.position.z = goal.position.z;
    state.target.x = goal.target.x;
    state.target.y = goal.target.y;
    state.target.z = goal.target.z;
    state.initialized = true;
    return state;
  }
  const positionAlpha = smoothingForFrames(params.positionSmoothing, frames);
  const targetAlpha = smoothingForFrames(params.targetSmoothing, frames);
  state.position.x = ease(state.position.x, goal.position.x, positionAlpha);
  state.position.y = ease(state.position.y, goal.position.y, positionAlpha);
  state.position.z = ease(state.position.z, goal.position.z, positionAlpha);
  state.target.x = ease(state.target.x, goal.target.x, targetAlpha);
  state.target.y = ease(state.target.y, goal.target.y, targetAlpha);
  state.target.z = ease(state.target.z, goal.target.z, targetAlpha);
  return state;
}
