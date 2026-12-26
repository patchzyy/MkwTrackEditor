import { describe, expect, it } from 'vitest';
import { RailStatus, buildRail, createRailInterpolator, v3, type RailRouteInput, type V3 } from './rail';

function route(points: Array<[number, number, number] | [number, number, number, number, number]>, smooth = false, pingPong = false): RailRouteInput {
  return {
    setting1: smooth ? 1 : 0,
    setting2: pingPong ? 1 : 0,
    points: points.map(([x, y, z, s1 = 0, s2 = 0]) => ({ x, y, z, setting1: s1, setting2: s2 })),
  };
}

const square = route([[0, 0, 0], [100, 0, 0], [100, 0, 100], [0, 0, 100]]);

function expectClose(actual: V3, expected: V3, digits = 4): void {
  expect(actual[0]).toBeCloseTo(expected[0], digits);
  expect(actual[1]).toBeCloseTo(expected[1], digits);
  expect(actual[2]).toBeCloseTo(expected[2], digits);
}

describe('linear rail', () => {
  it('moves the base speed per frame and carries the overshoot into the next segment', () => {
    const rail = createRailInterpolator(buildRail(square)!, 30);
    rail.init(0, 0);
    const statuses: RailStatus[] = [];
    for (let i = 0; i < 3; i++)
      statuses.push(rail.calc());
    expectClose(rail.curPos, [90, 0, 0]);
    // Frame 4 passes point 1: the game extrapolates this frame, then starts the next segment 20 in.
    statuses.push(rail.calc());
    expectClose(rail.curPos, [120, 0, 0]);
    expect(statuses).toEqual([RailStatus.InProgress, RailStatus.InProgress, RailStatus.InProgress, RailStatus.SegmentEnd]);
    expect(rail.segmentT).toBeCloseTo(0.2);
    expectClose(rail.curTangentDir, [0, 0, 1]);
    rail.calc();
    expectClose(rail.curPos, [100, 0, 50]);
  });

  it('loops through the closing segment without ever changing direction', () => {
    const rail = createRailInterpolator(buildRail(square)!, 25);
    rail.init(0, 0);
    const statuses = new Set<RailStatus>();
    for (let i = 0; i < 16; i++)
      statuses.add(rail.calc());
    expect(statuses.has(RailStatus.ChangingDirection)).toBe(false);
    expect(rail.currPointIdx).toBe(3);
    expectClose(rail.curTangentDir, [0, 0, -1]);
    rail.calc();
    expect(rail.currPointIdx).toBe(0);
  });

  it('turns around at the ends of a back-and-forth route', () => {
    const rail = createRailInterpolator(buildRail(route([[0, 0, 0], [100, 0, 0], [200, 0, 0]], false, true))!, 50);
    rail.init(0, 0);
    const statuses: RailStatus[] = [];
    for (let i = 0; i < 5; i++)
      statuses.push(rail.calc());
    expect(statuses[4]).toBe(RailStatus.ChangingDirection);
    expect(rail.movementDirectionForward).toBe(false);
    expectClose(rail.curTangentDir, [-1, 0, 0]);
    rail.calc();
    expectClose(rail.curPos, [150, 0, 0]);
  });

  it('blends per-point speeds once past the first point', () => {
    const rail = createRailInterpolator(buildRail(route([[0, 0, 0, 10, 0], [100, 0, 0, 30, 0], [1100, 0, 0, 0, 0]], false, true))!, 5);
    rail.init(0, 0);
    rail.setPerPointVelocities(true);
    // The first segment still runs at the base speed: init seeds both ends with it.
    for (let i = 0; i < 10; i++)
      rail.calc();
    expect(rail.currPointIdx).toBe(0);
    expect(rail.currVel).toBe(5);
    while (rail.currPointIdx === 0)
      rail.calc();
    rail.calc();
    const early = rail.currVel;
    expect(early).toBeGreaterThan(25);
    for (let i = 0; i < 20; i++)
      rail.calc();
    // Point 2 has no speed of its own, so it falls back to the base speed.
    expect(rail.currVel).toBeLessThan(early);
  });
});

describe('smooth rail', () => {
  it('needs a second init before it moves, like the game', () => {
    const rail = createRailInterpolator(buildRail(route([[0, 0, 0], [1000, 0, 0], [1000, 0, 1000], [0, 0, 1000]], true))!, 20);
    rail.calc();
    expectClose(rail.curPos, [0, 0, 0]);
    rail.init(0, 0);
    rail.calc();
    rail.calc();
    expect(v3.length(rail.curPos)).toBeGreaterThan(15);
  });

  it('averages the base speed along the curve', () => {
    const rail = createRailInterpolator(buildRail(route([[0, 0, 0], [1000, 0, 0], [1000, 0, 1000], [0, 0, 1000]], true))!, 20);
    rail.init(0, 0);
    let travelled = 0;
    for (let i = 0; i < 400; i++) {
      const prev = rail.curPos;
      rail.calc();
      const step = v3.length(v3.sub(rail.curPos, prev));
      // The game's ten-sample length table makes single frames wobble a little.
      if (i > 0) {
        expect(step).toBeGreaterThan(15);
        expect(step).toBeLessThan(25);
      }
      travelled += step;
    }
    expect(travelled / 400).toBeCloseTo(20, 0);
  });

  it('passes through each point heading along the neighbours', () => {
    const points: V3[] = [[0, 0, 0], [1000, 0, 0], [1000, 0, 1000], [0, 0, 1000]];
    const rail = createRailInterpolator(buildRail(route(points, true))!, 10);
    rail.init(0, 0);
    while (rail.currPointIdx !== 1)
      rail.calc();
    rail.calc();
    expect(v3.length(v3.sub(rail.curPos, points[1]))).toBeLessThan(25);
    const expected = v3.normalize(v3.sub(points[2], points[0]));
    expect(v3.dot(rail.curTangentDir, expected)).toBeGreaterThan(0.99);
  });

  it('reverses the heading on the way back', () => {
    const rail = createRailInterpolator(buildRail(route([[0, 0, 0], [500, 0, 0], [1000, 0, 0]], true, true))!, 40);
    rail.init(0, 0);
    let changed = false;
    for (let i = 0; i < 40 && !changed; i++)
      changed = rail.calc() === RailStatus.ChangingDirection;
    expect(changed).toBe(true);
    rail.calc();
    rail.calc();
    expect(rail.curTangentDir[0]).toBeLessThan(-0.99);
  });
});
