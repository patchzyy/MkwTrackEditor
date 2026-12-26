// Glue between the ported object controllers and the editor's 3D preview: building rails from
// KMP routes, a floor probe over the track's collision, and model matrices from game poses.

import { FrameStepper, type Basis, type MotionController, type MotionKart } from './objects';
import { buildRail, type Rail, type RailRouteInput, type V3 } from './rail';
export { createKclFloorProbe } from './floor';

/** Builds the game's rail for a KMP route, or null when it cannot move anything. */
export function railFromRoute(route: RailRouteInput | null | undefined): Rail | null {
  if (route === null || route === undefined)
    return null;
  return buildRail(route);
}

/**
 * Writes a column-major 4x4 matrix for a game pose: rotation columns from `basis`, each scaled
 * by the object's scale, translated to `pos`.
 */
export function poseMatrix(out: { [index: number]: number }, pos: V3, basis: Basis, scale: V3): void {
  for (let c = 0; c < 3; c++) {
    out[c * 4 + 0] = basis[c][0] * scale[c];
    out[c * 4 + 1] = basis[c][1] * scale[c];
    out[c * 4 + 2] = basis[c][2] * scale[c];
    out[c * 4 + 3] = 0;
  }
  out[12] = pos[0];
  out[13] = pos[1];
  out[14] = pos[2];
  out[15] = 1;
}

/** Game frame for a preview clock in milliseconds (the game runs at 60 Hz). */
export function previewFrame(timeMs: number, originMs: number): number {
  return Math.max(0, (timeMs - originMs) * 0.06);
}

/** In a race, object poses follow the same fixed steps as the kart, including restarts. */
export class MotionTimeline<T extends MotionController> extends FrameStepper<T> {
  private editorOrigin: number | null = null;
  private racing = false;

  sample(timeMs: number, raceFrame: number | null, kart?: MotionKart, lockedFrame: number | null = null): T {
    if (this.racing !== (raceFrame !== null)) {
      if (this.racing || this.editorOrigin !== null) this.reset();
      this.racing = raceFrame !== null;
      this.editorOrigin = null;
    }
    if (raceFrame !== null)
      return this.advanceTo(raceFrame, kart);
    if (lockedFrame !== null) {
      this.editorOrigin ??= 0;
      return this.advanceTo(lockedFrame);
    }
    if (this.editorOrigin === null || timeMs < this.editorOrigin) this.editorOrigin = timeMs;
    return this.advanceTo(previewFrame(timeMs, this.editorOrigin));
  }
}
