import { describe, expect, it } from 'vitest';
import { boxAround, boxSphere, candidateDirections, fitDistance, mergeBoxes, planFrame, type FrameVec3 } from './framing';

const distanceBetween = (a: FrameVec3, b: FrameVec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe('framing', () => {
  it('boxes points and merges boxes, skipping empty ones', () => {
    const a = boxAround([{ x: 0, y: 0, z: 0 }, { x: 10, y: -5, z: 2 }]);
    expect(a).toEqual({ min: { x: 0, y: -5, z: 0 }, max: { x: 10, y: 0, z: 2 } });
    expect(boxAround([])).toBeNull();
    expect(mergeBoxes([a, null, boxAround([{ x: -4, y: 9, z: 1 }])])).toEqual({ min: { x: -4, y: -5, z: 0 }, max: { x: 10, y: 9, z: 2 } });
  });

  it('gives a point a minimum radius', () => {
    const sphere = boxSphere(boxAround([{ x: 1, y: 2, z: 3 }])!, 300);
    expect(sphere.center).toEqual({ x: 1, y: 2, z: 3 });
    expect(sphere.radius).toBe(300);
  });

  it('fits a bigger sphere further away and a narrow view further than a wide one', () => {
    expect(fitDistance(200, Math.PI / 3, 16 / 9)).toBeGreaterThan(fitDistance(100, Math.PI / 3, 16 / 9));
    expect(fitDistance(100, Math.PI / 3, 0.5)).toBeGreaterThan(fitDistance(100, Math.PI / 3, 2));
    // The sphere fits: its tangent angle is inside the half field of view.
    const d = fitDistance(100, Math.PI / 3, 1);
    expect(Math.asin(100 / d)).toBeLessThan(Math.PI / 6);
  });

  it('keeps the current direction but always looks down a little', () => {
    const [first] = candidateDirections({ x: 0, y: 0.3, z: 1 });
    expect(first.y).toBeLessThan(-0.15);
    expect(first.z).toBeGreaterThan(0.5);
  });

  it('uses the current direction when nothing is in the way', () => {
    const center = { x: 0, y: 0, z: 0 };
    const plan = planFrame(center, 1000, { x: 0, y: -0.5, z: 1 }, () => Infinity);
    expect(plan.clear).toBe(true);
    expect(distanceBetween(plan.eye, center)).toBeCloseTo(1000, 3);
    // The eye is behind the target along the view direction (negative z, above).
    expect(plan.eye.z).toBeLessThan(0);
    expect(plan.eye.y).toBeGreaterThan(0);
  });

  it('turns around a wall behind the camera instead of going through it', () => {
    // A wall at z = -300 blocks every ray heading towards negative z.
    const wall = (origin: FrameVec3, direction: FrameVec3) => (direction.z < -0.05 ? (-300 - origin.z) / direction.z : Infinity);
    const plan = planFrame({ x: 0, y: 0, z: 0 }, 1000, { x: 0, y: -0.4, z: 1 }, wall);
    expect(plan.clear).toBe(true);
    expect(plan.eye.z).toBeGreaterThan(-300);
  });

  it('stays in front of the nearest wall when boxed in on every side', () => {
    const room = (_origin: FrameVec3, direction: FrameVec3) => (direction.y > 0.9 ? 400 : 250);
    const plan = planFrame({ x: 0, y: 0, z: 0 }, 2000, { x: 0, y: -0.3, z: 1 }, room);
    expect(plan.clear).toBe(false);
    const reach = distanceBetween(plan.eye, plan.target);
    expect(reach).toBeGreaterThan(0);
    expect(reach).toBeLessThan(400);
  });
});
