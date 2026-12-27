import type { Vec3 } from '../../lib/kmp';
import { raycastMesh, snapPointToTriangleFeature, type KclMesh } from '../../lib/kcl';

export interface Placement { position: Vec3; normal?: Vec3 }

export function placeOnLayer(mesh: KclMesh | null, origin: Vec3, direction: Vec3, height: number | null, features: boolean): Placement | null {
  const t = Math.abs(direction.y) > 1e-5 ? ((height ?? 0) - origin.y) / direction.y : -1;
  const plane = t >= 0 ? { x: origin.x + direction.x * t, y: height ?? 0, z: origin.z + direction.z * t } : null;
  if (!mesh) return plane && { position: plane };

  // a new object lands on the visible surface. during a drag search both ways from the previous height.
  let hit;
  if (plane && height !== null) {
    const forward = raycastMesh(mesh, plane, direction);
    const back = raycastMesh(mesh, plane, { x: -direction.x, y: -direction.y, z: -direction.z }, t);
    hit = back && (!forward || back.distance < forward.distance) ? back : forward;
  } else hit = raycastMesh(mesh, origin, direction);
  if (!hit) return null;
  return { position: features ? snapPointToTriangleFeature(hit.position, hit.triangle).position : hit.position, normal: hit.triangle.normal };
}
