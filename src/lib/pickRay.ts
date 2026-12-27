import { vec3, vec4, type mat4 } from 'gl-matrix';
import { IsDepthReversed } from '../../vendor/noclip.website/src/gfx/helpers/ReversedDepthHelpers';

// use the pixel on the near plane for orthographic views and an interior sample for infinite projections
export function pickRay(inverse: mat4, x: number, y: number) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const sample = (depth: number) => {
    const p = vec4.fromValues(x * 2 - 1, 1 - y * 2, depth, 1);
    vec4.transformMat4(p, p, inverse);
    return vec3.fromValues(p[0] / p[3], p[1] / p[3], p[2] / p[3]);
  };
  const origin = sample(IsDepthReversed ? 1 : 0);
  const direction = vec3.sub(vec3.create(), sample(IsDepthReversed ? 0.01 : 0.99), origin);
  const length = vec3.length(direction);
  if (!Number.isFinite(length) || !length) return null;
  return { origin, direction: vec3.scale(direction, direction, 1 / length) };
}
