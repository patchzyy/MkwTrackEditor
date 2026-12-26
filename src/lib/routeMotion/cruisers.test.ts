import { describe, expect, it } from 'vitest';
import {
  FloatingController,
  HeyhoShipController,
  Ship64Controller,
  orthonormalBasis,
  rotateAxisAngle,
  rotateXZByYaw,
} from './objects';
import { buildRail, type RailRouteInput, type V3 } from './rail';

function route(points: Array<[number, number, number] | [number, number, number, number]>, pingPong = false): RailRouteInput {
  return {
    setting1: 0,
    setting2: pingPong ? 1 : 0,
    points: points.map(([x, y, z, speed = 0]) => ({ x, y, z, setting1: speed, setting2: 0 })),
  };
}

function close(a: V3, b: V3, digits = 4): void {
  for (let i = 0; i < 3; i++)
    expect(a[i]).toBeCloseTo(b[i], digits);
}

// A square loop, clockwise seen from above: +X, then +Z, then -X, then -Z.
const square = buildRail(route([[0, 1000, 0], [10000, 1000, 0], [10000, 1000, 10000], [0, 1000, 10000]]))!;

describe('rotation helpers', () => {
  it('turns forward to the right for a positive yaw and drops height', () => {
    close(rotateXZByYaw(Math.PI / 2, [0, 0, 1]), [1, 0, 0]);
    close(rotateXZByYaw(Math.PI / 2, [0, 5, 1]), [1, 0, 0]);
    close(rotateXZByYaw(-Math.PI / 2, [1, 0, 0]), [0, 0, 1]);
  });

  it('rotates about an axis the right-handed way', () => {
    close(rotateAxisAngle(Math.PI / 2, [0, 0, 1], [0, 1, 0]), [-1, 0, 0]);
    close(rotateAxisAngle(Math.PI / 2, [1, 0, 0], [0, 1, 0]), [0, 0, 1]);
  });
});

describe('floating ships and balloons', () => {
  it('bobs by setting 2 over 900 frames for the airship', () => {
    const ship = new FloatingController(square, [0, 300], 'skyship');
    const heights: number[] = [];
    for (let i = 0; i < 900; i++) {
      ship.step();
      heights.push(ship.pos[1]);
    }
    // Speed 0 keeps it parked on point 1; only the bob moves it.
    expect(heights[0]).toBeCloseTo(1000, 3);
    expect(heights[225]).toBeCloseTo(1300, 3);
    expect(heights[675]).toBeCloseTo(700, 3);
  });

  it('uses a 500 frame bob for the castle balloon and keeps its placed rotation', () => {
    const balloon = new FloatingController(square, [0, 100], 'castleballoon1');
    expect(balloon.turns).toBe(false);
    for (let i = 0; i <= 125; i++)
      balloon.step();
    expect(balloon.pos[1]).toBeCloseTo(1100, 3);
  });

  it('rides at the object speed, then each point speed, and turns slowly into a corner', () => {
    const fast = buildRail(route([[0, 0, 0], [1000, 0, 0, 50], [1000, 0, 100000], [0, 0, 100000]]))!;
    const ship = new FloatingController(fast, [10, 0], 'MashBalloonGC');
    ship.step();
    expect(ship.pos[0]).toBeCloseTo(10, 3);
    while (ship.rail.currPointIdx !== 1)
      ship.step();
    // Facing still mostly +X right after the corner: it eases 1% a frame towards +Z.
    ship.step();
    expect(ship.basis[2][0]).toBeGreaterThan(0.9);
    // Leaving point 1 the speed blends from its 50 towards the next point's (0, so the base 10).
    expect(ship.rail.currVel).toBeGreaterThan(49);
    for (let i = 0; i < 600; i++)
      ship.step();
    expect(ship.rail.currVel).toBeLessThan(50);
    expect(ship.rail.currVel).toBeGreaterThan(10);
    expect(ship.basis[2][2]).toBeGreaterThan(0.99);
  });

  it('never tilts nose up or down more than the route allows', () => {
    const climb = buildRail(route([[0, 0, 0], [0, 5000, 5000], [0, 5000, 10000]]))!;
    const ship = new FloatingController(climb, [20, 0], 'skyship');
    for (let i = 0; i < 400; i++)
      ship.step();
    // A steep route is flattened to y = 0.01 before the heading eases towards it.
    expect(Math.abs(ship.basis[2][1])).toBeLessThan(0.1);
  });
});

describe('Shy Guy pirate ship', () => {
  it('queues the shot after the corner, then lands, blinks and bursts at the target', () => {
    const target = { pointIdx: 1, airtime: 100, pos: [12200, 1050, 300] as V3 };
    const ship = new HeyhoShipController(square, [50, 0], [target]);
    const ball = ship.balls.get(1)!;
    for (let i = 0; i < 210 && ship.rail.currPointIdx === 0; i++) ship.step();
    expect(ship.rail.currPointIdx).toBe(1);
    expect(ball.state).toBe('waiting');
    close(ball.pos, [11200, 2600, -700]);
    ship.step();
    expect(ball.state).toBe('flight');
    close(ball.pos, [11210, 2784, -690]);
    for (let i = 1; i < 95; i++) ship.step();
    expect(ball.effect).toBe('off');
    ship.step();
    expect(ball.effect).toBe('rk_HeyhoBallGBA');
    for (let i = 96; i <= 100; i++) ship.step();
    close(ball.pos, [12200, 1100, 300]);
    ship.step();
    expect(ball.state).toBe('blink');
    close(ball.pos, [12200, 1000, 300]);
    for (let i = 0; i < 121; i++) ship.step();
    expect(ball.blinkFrame).toBe(363);
    ship.step();
    expect(ball.blinkFrame).toBe(383);
    for (let i = 122; i < 180; i++) ship.step();
    expect(ball.state).toBe('blink');
    ship.step();
    expect(ball.state).toBe('blast');
    expect(ball.frame).toBe(0);
    expect(ball.effect).toBe('rk_bombHei');
    for (let i = 0; i < 47; i++) ship.step();
    expect(ball.state).toBe('waiting');
    expect(ball.effect).toBe('off');
  });

  it('uses the last valid target per point and ignores missing points and bad airtimes', () => {
    const first = { pointIdx: 2, airtime: 80, pos: [1000, 0, 0] as V3 };
    const last = { ...first, airtime: 90 };
    const ship = new HeyhoShipController(square, [50, 0], [
      first, last, { ...first, pointIdx: 4 }, { ...first, pointIdx: -1 }, { ...first, airtime: 0 },
    ]);
    expect(ship.balls.size).toBe(1);
    expect(ship.balls.get(2)?.input).toBe(last);
  });

  it('sails broadside: facing is the route turned 90 degrees', () => {
    const ship = new HeyhoShipController(square, [10, 0], []);
    close(ship.basis[2], [0, 0, -1]);
    for (let i = 0; i < 100; i++)
      ship.step();
    expect(ship.basis[2][2]).toBeLessThan(-0.99);
    expect(ship.basis[1][1]).toBeCloseTo(1, 4);
  });

  it('bobs over 100 frames by setting 2', () => {
    const ship = new HeyhoShipController(square, [0, 50], []);
    ship.step();
    expect(ship.pos[1]).toBeCloseTo(1000, 3);
    for (let i = 0; i < 25; i++)
      ship.step();
    expect(ship.pos[1]).toBeCloseTo(1050, 3);
  });

  it('rolls when it reaches a point that fires a cannonball', () => {
    const ball = { pointIdx: 1, airtime: 60, pos: [10000 + 3000, 0, 0] as V3 };
    const ship = new HeyhoShipController(square, [100, 0], [ball]);
    const quiet = new HeyhoShipController(square, [100, 0], []);
    let maxRoll = 0;
    let quietRoll = 0;
    for (let i = 0; i < 300; i++) {
      ship.step();
      quiet.step();
      maxRoll = Math.max(maxRoll, Math.acos(Math.min(1, ship.basis[1][1])));
      quietRoll = Math.max(quietRoll, Math.acos(Math.min(1, quiet.basis[1][1])));
    }
    expect(quietRoll).toBeLessThan(1e-3);
    expect(maxRoll).toBeGreaterThan(5 * Math.PI / 180);
  });
});

describe('DK Jungle ship', () => {
  it('eases its heading 20% a frame towards the route', () => {
    const ship = new Ship64Controller(square, [100]);
    while (ship.rail.currPointIdx !== 1)
      ship.step();
    // One frame after the corner it has turned 20% of the way from +X to +Z.
    const before = ship.basis[2];
    expect(before[0]).toBeGreaterThan(0.5);
    expect(before[2]).toBeGreaterThan(0.1);
    expect(before[2]).toBeLessThan(0.4);
    for (let i = 0; i < 40; i++)
      ship.step();
    close(ship.basis[2], orthonormalBasis(ship.rail.curTangentDir)[2], 2);
  });
});
