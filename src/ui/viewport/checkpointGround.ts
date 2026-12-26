import { describeKclFlag, raycastDownDetailed, type KclMesh } from '../../lib/kcl';
import type { Vec3 } from '../../lib/kmp';

function roadAt(mesh: KclMesh, x: number, z: number, fromY?: number): number | null {
  let hit = raycastDownDetailed(mesh, x, z, fromY);
  while (hit) {
    if (describeKclFlag(hit.triangle.flag).drivable) return hit.position.y;
    const below = hit.position.y - 0.5;
    if (fromY !== undefined && below >= fromY) break;
    fromY = below;
    hit = raycastDownDetailed(mesh, x, z, below);
  }
  return null;
}

/** A 2D checkpoint often extends beyond both verges. Walk inward until the road starts. */
export function checkpointRoadHeights(mesh: KclMesh, left: Vec3, right: Vec3, respawnY?: number) {
  const steps = Math.max(2, Math.min(32, Math.ceil(Math.hypot(right.x - left.x, right.z - left.z) / 1000)));
  const probe = (fromY?: number) => {
    const at = (t: number) => roadAt(mesh, left.x + (right.x - left.x) * t, left.z + (right.z - left.z) * t, fromY);
    let a: number | null = null;
    let b: number | null = null;
    for (let i = 0; i < steps && (a === null || b === null); i++) {
      const t = i / (2 * steps);
      a ??= at(t);
      b ??= at(1 - t);
    }
    const center = a === null || b === null ? at(0.5) : null;
    return { left: a ?? center ?? b, right: b ?? center ?? a };
  };
  if (respawnY !== undefined) {
    const lower = probe(respawnY + 3000);
    if (lower.left !== null) return lower;
  }
  return probe();
}
