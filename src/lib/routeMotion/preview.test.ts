import { describe, expect, it } from 'vitest';
import type { KclMesh, KclTriangle } from '../kcl';
import { createKclFloorProbe, MotionTimeline, poseMatrix, previewFrame, railFromRoute } from './preview';

function square(y: number, flag: number): KclTriangle[] {
  const n = { x: 0, y: 1, z: 0 };
  const p = (x: number, z: number) => ({ x, y, z });
  // Wound so the face points up.
  return [
    { a: p(-1000, -1000), b: p(-1000, 1000), c: p(1000, 1000), flag, typeName: '', normal: n },
    { a: p(-1000, -1000), b: p(1000, 1000), c: p(1000, -1000), flag, typeName: '', normal: n },
  ];
}

describe('floor probe', () => {
  it('finds the road under a point and skips trigger surfaces above it', () => {
    // A sound trigger (0x18) 50 units up hides the road at 0.
    const mesh: KclMesh = { triangles: [...square(50, 0x18), ...square(0, 0x00)], warnings: [] };
    const probe = createKclFloorProbe(mesh);
    const floor = probe(0, 20, 0, 50);
    expect(floor).not.toBeNull();
    expect(floor!.offset).toEqual([0, 30, 0]);
    expect(floor!.normal).toEqual([0, 1, 0]);
  });

  it('gives null where there is nothing to stand on', () => {
    const mesh: KclMesh = { triangles: square(0, 0x00), warnings: [] };
    expect(createKclFloorProbe(mesh)(5000, 20, 5000, 50)).toBeNull();
  });
});

describe('pose matrix', () => {
  it('writes rotation columns scaled per axis and the position, column major', () => {
    const out = new Array<number>(16).fill(NaN);
    poseMatrix(out, [1, 2, 3], [[0, 0, -1], [0, 1, 0], [1, 0, 0]], [2, 3, 4]);
    expect(out).toEqual([0, 0, -2, 0, 0, 3, 0, 0, 4, 0, 0, 0, 1, 2, 3, 1]);
  });
});

describe('preview clock', () => {
  it('switches to simulated frames for races, stays put when paused and rewinds on restart', () => {
    const clock = new MotionTimeline(() => ({ x: 0, step() { this.x += 2; } }));
    expect(clock.sample(200, null).x).toBe(0);
    expect(clock.sample(2200, null).x).toBe(240);
    expect(clock.sample(2300, 0).x).toBe(0);
    expect(clock.sample(5000, 8).x).toBe(16);
    expect(clock.sample(7000, 8).x).toBe(16);
    expect(clock.sample(7010, 1).x).toBe(2);
    expect(clock.sample(7100, null).x).toBe(0);
    expect(clock.sample(8100, null).x).toBe(120);
  });

  it('counts 60 game frames a second from the origin and never goes negative', () => {
    expect(previewFrame(2000, 1000)).toBeCloseTo(60, 6);
    expect(previewFrame(500, 1000)).toBe(0);
  });
});

describe('rails from routes', () => {
  it('is null without a route', () => {
    expect(railFromRoute(null)).toBeNull();
    expect(railFromRoute(undefined)).toBeNull();
  });
});
