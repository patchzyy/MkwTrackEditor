import { describe, expect, it } from 'vitest';
import type { KclTriangle } from '../../lib/kcl';
import { checkpointRoadHeights } from './checkpointGround';

function floor(y: number, radius: number, flag = 0): KclTriangle {
  return {
    a: { x: -radius, y, z: -100 }, b: { x: 0, y, z: 100 }, c: { x: radius, y, z: -100 },
    flag, typeName: '', normal: { x: 0, y: 1, z: 0 },
  };
}

const left = { x: -16000, y: 0, z: 0 };
const right = { x: 16000, y: 0, z: 0 };

describe('2D checkpoint display', () => {
  it('uses the road between the endpoints instead of the fall boundary below them', () => {
    const triangles = [floor(2200, 40000, 0x10), floor(11000, 8000), floor(11500, 8000, 0x0c)];
    expect(checkpointRoadHeights({ triangles, warnings: [] }, left, right, 11000)).toEqual({ left: 11000, right: 11000 });
  });

  it('uses the respawn height to distinguish stacked roads', () => {
    const triangles = [floor(100, 40000), floor(8000, 40000)];
    expect(checkpointRoadHeights({ triangles, warnings: [] }, left, right, 200)).toEqual({ left: 100, right: 100 });
  });

  it('leaves stored heights alone when no road crosses the span', () => {
    expect(checkpointRoadHeights({ triangles: [floor(20, 40000, 0x10)], warnings: [] }, left, right)).toEqual({ left: null, right: null });
  });
});
