import type { PlaytestKartState } from '../playtest/types';
import type { MotionKart } from './objects';
import { v3, type V3 } from './rail';

// ObjectCollisionKart::GetVehicleVertices (0x8081D090), in Kinoko vehicle order.
const hulls: V3[][] = [
  [[0, 35, -40], [0, 35, 25]], // standard kart s
  [[0, 60, 10], [10, 35, -50], [-10, 35, -50], [0, 35, 65]], // standard kart m
  [[0, 135, 30], [25, 35, -95], [-25, 35, -95], [0, 35, 105]], // standard kart l
  [[0, 120, 0], [0, 95, -55], [0, 10, -15], [0, 10, 20]], // booster seat
  [[0, 55, -25], [20, -5, -85], [-20, -5, -85], [20, -5, 60], [-20, -5, 60]], // classic dragster
  [[0, 85, 30], [60, 5, -95], [-60, 5, -95], [50, 5, 130], [-50, 5, 130]], // offroader
  [[0, 25, -10], [0, 5, -60], [0, 5, 40]], // mini beast
  [[0, 60, -10], [15, 25, -80], [-15, 25, -80], [0, 25, 80]], // wild wing
  [[0, 80, 0], [30, 0, -105], [-30, 0, -105], [25, 0, 105], [-25, 0, 105]], // flame flyer
  [[0, 40, 0], [0, 25, -10], [0, 25, 10]], // cheep charger
  [[0, 50, 0], [0, 25, 50], [-25, 25, -20], [25, 25, -20]], // super blooper
  [[0, 95, -10], [35, -25, -115], [-35, -25, -115], [35, -25, 85], [-35, -25, 85]], // piranha prowler
  [[0, 55, -10], [25, -10, -40], [-25, -10, -40], [-25, -10, 30], [25, -10, 30]], // tiny titan
  [[0, 60, 0], [12, 5, -55], [-12, 5, -55], [8, 5, 35], [-8, 5, 35]], // daytripper
  [[0, 120, 30], [25, 30, -75], [-25, 30, -75], [20, 30, 115], [-20, 30, 115]], // jetsetter
  [[20, 20, -30], [-20, 20, -30], [0, 20, 80]], // blue falcon
  [[0, 60, 0], [25, 20, -60], [-25, 20, -60], [20, 20, 75], [-20, 20, 75]], // sprinter
  [[0, 100, 50], [60, 20, -110], [-60, 20, -110], [60, -40, -110], [-60, -40, -110], [50, 0, 130], [-50, 0, 130]], // honeycoupe
  [[0, 40, 0], [0, 5, -15], [0, 5, 20]], // standard bike s
  [[0, 75, 10], [0, 10, -20], [0, 10, 20]], // standard bike m
  [[0, 110, -15], [0, -5, -35], [0, -5, 40]], // standard bike l
  [[0, 25, 10], [0, -10, -45], [0, -10, 50]], // bullet bike
  [[0, 50, 15], [0, 5, -30], [0, 5, 35]], // mach bike
  [[0, 105, -10], [0, -5, -50], [0, -5, 45]], // flame runner
  [[0, 40, -10], [0, 15, -15], [0, 15, 5]], // bit bike
  [[0, 70, 10], [0, 10, -40], [0, 10, 15]], // sugarscoot
  [[0, 110, 35], [0, 70, -65], [0, -10, -75], [0, -5, 85]], // wario bike
  [[0, 40, 0], [0, 10, 20], [0, 10, -5]], // quacker
  [[0, 75, 10], [0, 10, -25], [0, 10, 20]], // zip zip
  [[0, 120, 35], [0, -15, -45], [0, -15, 100]], // shooting star
  [[0, 35, -20], [0, 0, -70], [0, 0, 20]], // magikruiser
  [[0, 50, 20], [0, 15, -50], [0, 15, 30]], // sneakster
  [[0, 105, -20], [0, -15, -60], [0, -15, 75]], // spear
  [[0, 35, 10], [0, -5, -45], [0, -5, 50]], // jet bubble
  [[0, 50, 20], [0, -5, -35], [0, -5, 42]], // dolphin dasher
  [[0, 120, 35], [20, -5, -85], [-20, -5, -85], [0, -5, 100]], // phantom
  [[0, 140, 10], [-60, 70, 40], [60, 70, 40], [0, -40, -160], [-60, -40, 50], [60, -40, 50], [0, -40, 160]], // default
];

// Closest points on the edges and triangular faces of the rounded kart hull.
// The 70-unit hull radius also covers its interior.
function touchesHull(points: V3[], p: V3, radius: number): boolean {
  const within = (v: V3) => v3.dot(v, v) < radius * radius;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const ap = v3.sub(p, a);
    if (within(ap)) return true;
    for (let j = i + 1; j < points.length; j++) {
      const ab = v3.sub(points[j], a);
      const u = v3.dot(ap, ab);
      const aa = v3.dot(ab, ab);
      if (u > 0 && u < aa && within(v3.sub(ap, v3.scale(ab, u / aa)))) return true;
      for (let k = j + 1; k < points.length; k++) {
        const ac = v3.sub(points[k], a);
        const bb = v3.dot(ac, ac), abac = v3.dot(ab, ac);
        const det = aa * bb - abac * abac;
        if (det <= 0) continue;
        const v = v3.dot(ap, ac);
        const x = (bb * u - abac * v) / det;
        const y = (aa * v - abac * u) / det;
        if (x >= 0 && y >= 0 && x + y <= 1 && within(v3.sub(ap, v3.add(v3.scale(ab, x), v3.scale(ac, y)))))
          return true;
      }
    }
  }
  return false;
}

export function motionKart(kart: Pick<PlaytestKartState, 'position' | 'rotation' | 'speed' | 'velocity'>, vehicle: number, scale: number): MotionKart {
  const { position: p, velocity: v, rotation: q, speed } = kart;
  const pos: V3 = [p.x, p.y, p.z];
  const axis: V3 = [q.x, q.y, q.z];
  const points = hulls[vehicle] ?? hulls[hulls.length - 1];
  const toLocal = (delta: V3): V3 => {
    const cross = v3.scale(v3.cross(axis, delta), 2);
    return v3.scale(v3.add(v3.sub(delta, v3.scale(cross, q.w)), v3.cross(axis, cross)), 1 / scale);
  };
  return {
    pos, velocity: [v.x, v.y, v.z], speed,
    front: [2 * (q.x * q.z + q.w * q.y), 2 * (q.y * q.z - q.w * q.x), 1 - 2 * (q.x * q.x + q.y * q.y)],
    touches(center, radius, halfAxis) {
      if (!(scale > 0 && radius > 0)) return false;
      const delta = v3.sub(center, pos);
      if (v3.dot(delta, delta) > (radius + 260 * scale + (halfAxis ? v3.length(halfAxis) : 0)) ** 2) return false;
      // ObjectCollisionCylinder::getSupport (0x8083618C) chooses between the two axis endpoints.
      if (halfAxis) {
        const offset = toLocal(halfAxis);
        const swept = points.flatMap(p => [v3.add(p, offset), v3.sub(p, offset)]);
        return touchesHull(swept, toLocal(delta), 70 + radius / scale);
      }
      return touchesHull(points, toLocal(delta), 70 + radius / scale);
    },
  };
}
