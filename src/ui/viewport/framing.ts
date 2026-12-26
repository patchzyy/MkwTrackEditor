// Focus (F): where to put the free camera so a selection fills the view without the camera ending
// up inside a wall or under the track. Everything here is in game units.

export interface FrameVec3 {
  x: number;
  y: number;
  z: number;
}

export interface FrameBox {
  min: FrameVec3;
  max: FrameVec3;
}

/** The smallest box around `points`, or null for none. */
export function boxAround(points: readonly FrameVec3[]): FrameBox | null {
  if (points.length === 0) return null;
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) continue;
    min.x = Math.min(min.x, point.x);
    min.y = Math.min(min.y, point.y);
    min.z = Math.min(min.z, point.z);
    max.x = Math.max(max.x, point.x);
    max.y = Math.max(max.y, point.y);
    max.z = Math.max(max.z, point.z);
  }
  return Number.isFinite(min.x) ? { min, max } : null;
}

export function mergeBoxes(boxes: ReadonlyArray<FrameBox | null>): FrameBox | null {
  return boxAround(boxes.flatMap((box) => (box ? [box.min, box.max] : [])));
}

/** The box's centre and the radius of the sphere around it, never smaller than `minRadius`. */
export function boxSphere(box: FrameBox, minRadius = 0): { center: FrameVec3; radius: number } {
  const center = { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2, z: (box.min.z + box.max.z) / 2 };
  const radius = Math.hypot(box.max.x - center.x, box.max.y - center.y, box.max.z - center.z);
  return { center, radius: Math.max(minRadius, radius) };
}

/**
 * How far away a camera with this vertical field of view (radians) and aspect must stand for a
 * sphere of `radius` to fit on screen with some room around it.
 */
export function fitDistance(radius: number, fovY: number, aspect: number, margin = 1.15): number {
  const halfY = Math.max(0.05, fovY / 2);
  const halfX = Math.atan(Math.tan(halfY) * Math.max(0.1, aspect));
  const half = Math.min(halfX, halfY);
  return (radius * margin) / Math.sin(half);
}

function normalize(v: FrameVec3): FrameVec3 {
  const length = Math.hypot(v.x, v.y, v.z);
  return length > 1e-9 ? { x: v.x / length, y: v.y / length, z: v.z / length } : { x: 0, y: -0.5, z: -1 };
}

/** A view direction (eye to target) for a yaw (radians, around +Y) and a downward pitch (radians). */
export function directionFromAngles(yaw: number, pitchDown: number): FrameVec3 {
  const cos = Math.cos(pitchDown);
  return { x: Math.sin(yaw) * cos, y: -Math.sin(pitchDown), z: Math.cos(yaw) * cos };
}

function anglesOf(direction: FrameVec3): { yaw: number; pitchDown: number } {
  const d = normalize(direction);
  return { yaw: Math.atan2(d.x, d.z), pitchDown: Math.asin(Math.max(-1, Math.min(1, -d.y))) };
}

/** Looking down by at least this much keeps the track in the shot instead of the horizon. */
const MIN_PITCH_DOWN = (12 * Math.PI) / 180;
const MAX_PITCH_DOWN = (70 * Math.PI) / 180;

/**
 * Directions to try, best first: the current one (pitched so it looks down onto the selection),
 * then turning around the selection, then from higher up. Unreal keeps the view direction; turning
 * is only for when something is in the way.
 */
export function candidateDirections(current: FrameVec3): FrameVec3[] {
  const { yaw, pitchDown } = anglesOf(current);
  const pitch = Math.max(MIN_PITCH_DOWN, Math.min(MAX_PITCH_DOWN, pitchDown));
  const turns = [0, 35, -35, 70, -70, 110, -110, 150, -150, 180].map((degrees) => (degrees * Math.PI) / 180);
  const pitches = [pitch, Math.min(MAX_PITCH_DOWN, pitch + (25 * Math.PI) / 180), (80 * Math.PI) / 180];
  const out: FrameVec3[] = [];
  for (const p of pitches) for (const turn of turns) out.push(directionFromAngles(yaw + turn, p));
  return out;
}

export interface FramePlan {
  eye: FrameVec3;
  target: FrameVec3;
  /** False when every direction was blocked closer than the ideal distance. */
  clear: boolean;
}

/**
 * Places the eye `distance` back from `center` along the first candidate direction whose line of
 * sight is free. `freeDistance(origin, direction)` is how far a ray from the centre travels before
 * it hits geometry (Infinity for nothing). When every direction is blocked, the eye goes in front
 * of the nearest wall along the most open direction, so it is never inside geometry.
 */
export function planFrame(
  center: FrameVec3,
  distance: number,
  currentDirection: FrameVec3,
  freeDistance: (origin: FrameVec3, direction: FrameVec3) => number,
  options: { clearance?: number; minDistance?: number } = {},
): FramePlan {
  const clearance = options.clearance ?? 150;
  const minDistance = options.minDistance ?? 50;
  let best: { direction: FrameVec3; free: number } | null = null;
  for (const direction of candidateDirections(currentDirection)) {
    const back = { x: -direction.x, y: -direction.y, z: -direction.z };
    const free = freeDistance(center, back);
    if (free >= distance + clearance) return { eye: along(center, back, distance), target: center, clear: true };
    if (!best || free > best.free) best = { direction, free };
  }
  const direction = best?.direction ?? normalize(currentDirection);
  const back = { x: -direction.x, y: -direction.y, z: -direction.z };
  const free = best?.free ?? distance;
  const reach = Math.max(Math.min(minDistance, free * 0.5), Math.min(distance, free - clearance, free * 0.85));
  return { eye: along(center, back, reach), target: center, clear: false };
}

function along(origin: FrameVec3, direction: FrameVec3, distance: number): FrameVec3 {
  return { x: origin.x + direction.x * distance, y: origin.y + direction.y * distance, z: origin.z + direction.z * distance };
}
