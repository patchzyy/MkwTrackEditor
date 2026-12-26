/**
 * Smooths over KMP data the retail game tolerates but Kinoko (the playtest physics) asserts on.
 *
 * The game reads past the end of a short route and carries on with whatever memory follows; Kinoko
 * checks every index and aborts the whole race. The fixes here only touch the copy of the course
 * handed to the playtest, never the user's track.
 */

import type { KmpDocument } from '../kmp';

export interface PlaytestKmpFixes {
  /** Patched `course.kmp` bytes, or `null` when nothing needed changing. */
  data: Uint8Array | null;
  /** One line per change, for the console. */
  changes: string[];
}

/**
 * Smooth (spline) routes need three points: both of the game's spline builders read point 2
 * (PAL 806EDA04, `RailSpline::invalidateTransitions`). A two-point smooth route plays as a
 * straight line instead.
 */
const MIN_SMOOTH_ROUTE_POINTS = 3;

export function fixPlaytestKmp(kmp: KmpDocument): PlaytestKmpFixes {
  const changes: string[] = [];
  let data: Uint8Array | null = null;
  for (const route of kmp.routes) {
    if (route.setting1 === 0 || route.points.length >= MIN_SMOOTH_ROUTE_POINTS) continue;
    data ??= kmp.original.slice();
    data[route.rawOffset + 2] = 0;
    changes.push(`route ${route.index} has ${route.points.length} point(s) but is smooth; playing it as a straight line`);
  }
  return { data, changes };
}
