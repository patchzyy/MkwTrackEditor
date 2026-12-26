import { describe, expect, it } from 'vitest';
import { motionKart } from './kart';
import {
  CarAController,
  CarTgeController,
  CrabController,
  DossunNormalController,
  FrameStepper,
  ItemboxSinController,
  KuriboController,
  PenguinController,
  type FloorProbe,
} from './objects';
import { buildRail, v3, type RailRouteInput, type V3 } from './rail';

function route(points: Array<[number, number, number] | [number, number, number, number, number]>, smooth = false, pingPong = false): RailRouteInput {
  return {
    setting1: smooth ? 1 : 0,
    setting2: pingPong ? 1 : 0,
    points: points.map(([x, y, z, s1 = 0, s2 = 0]) => ({ x, y, z, setting1: s1, setting2: s2 })),
  };
}

const flatFloor: FloorProbe = (_, y, _z, radius) => y < radius ? { offset: [0, radius - y, 0], normal: [0, 1, 0], mask: 1 } : null;

function yawOf(dir: V3): number {
  return Math.atan2(dir[0], dir[2]);
}

describe('cars', () => {
  // A long loop along +X and back; points 2 and 3 are highway (setting 2 = 1).
  const highway = buildRail(route([
    [0, 0, 0, 0, 0],
    [10000, 0, 0, 1, 0],
    [20000, 0, 0, 0, 1],
    [30000, 0, 0, 2, 1],
    [30000, 0, 10000, 0, 0],
    [0, 0, 10000, 0, 0],
  ]))!;

  it('keeps the bomb blast at contact while its rail advances and restores collision after growth', () => {
    const bomb = new CarTgeController(highway, { kind: 'bomb', settings: [0, 20, 70], scaleZ: 1, floor: null });
    const kart = (x: number) => motionKart({
      position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
      velocity: { x: 0, y: 0, z: 0 }, speed: 0,
    }, 23, 1);
    bomb.step(kart(220));
    expect(bomb.bombFrame).toBe(-1);
    bomb.step(kart(40));
    expect(bomb.bombFrame).toBe(0);
    const impact = [...bomb.pos];
    for (let frame = 1; frame <= 324; frame++) {
      bomb.step(kart(bomb.rail.curPos[0] + 20));
      expect(bomb.bombFrame).toBe(frame);
      expect(CarTgeController.blasting(frame)).toBe(frame <= 46);
      expect(bomb.visible).toBe(frame > 300);
      expect(bomb.pos).toEqual(frame <= 46 ? impact : bomb.rail.curPos);
      if (frame === 301) expect(bomb.reviveScale).toEqual([0.1, 0, 0.1]);
      if (frame === 311) expect(bomb.reviveScale).toEqual([1, 2.5, 1]);
      if (frame === 319) expect(bomb.reviveScale).toEqual([1, 1, 1]);
    }
    bomb.step(kart(bomb.pos[0] + 500));
    expect(bomb.bombFrame).toBe(-1);
    bomb.step(kart(bomb.pos[0] + 20));
    expect(bomb.bombFrame).toBe(0);
  });

  it('uses the placed X scale for the bomb sphere and leaves normal traffic alone', () => {
    const kart = motionKart({
      position: { x: 240, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
      velocity: { x: 0, y: 0, z: 0 }, speed: 0,
    }, 23, 1);
    for (const kind of ['car', 'truck', 'bomb'] as const) {
      const car = new CarTgeController(highway, { kind, settings: [0, 20, 70], scaleX: 1.7, scaleZ: 1, floor: null });
      car.step(kart);
      expect(car.bombFrame).toBe(kind === 'bomb' ? 0 : -1);
    }
  });

  it('starts at the point in setting 1 with that point\'s speed', () => {
    const car = new CarTgeController(highway, { kind: 'car', settings: [2, 40, 70], scaleZ: 1, floor: null });
    expect(car.rail.currPointIdx).toBe(2);
    expect(car.rail.currVel).toBe(70);
  });

  it('switches between local and highway speed at the points that say so', () => {
    const car = new CarTgeController(highway, { kind: 'car', settings: [0, 40, 70], scaleZ: 1, floor: null });
    expect(car.rail.currVel).toBe(40);
    while (car.rail.currPointIdx !== 1)
      car.step();
    // Leaving point 1 heads onto the highway: the speed snaps to 70 on the next frame.
    car.step();
    car.step();
    expect(car.rail.currVel).toBe(70);
    while (car.rail.currPointIdx !== 3)
      car.step();
    car.step();
    car.step();
    expect(car.rail.currVel).toBe(40);
  });

  it('turns its blinkers on from the point it passes', () => {
    const car = new CarTgeController(highway, { kind: 'car', settings: [0, 40, 70], scaleZ: 1, floor: null });
    expect(car.blinker).toBe('off');
    while (car.rail.currPointIdx !== 1)
      car.step();
    expect(car.blinker).toBe('left');
    while (car.rail.currPointIdx !== 3)
      car.step();
    expect(car.blinker).toBe('right');
    while (car.rail.currPointIdx !== 4)
      car.step();
    expect(car.blinker).toBe('off');
  });

  it('drives half a car length behind its rail point, facing along the road', () => {
    const car = new CarTgeController(highway, { kind: 'car', settings: [0, 40, 70], scaleZ: 1, floor: null });
    for (let i = 0; i < 100; i++)
      car.step();
    expect(car.basis[2][0]).toBeCloseTo(1, 3);
    expect(car.rail.curPos[0] - car.pos[0]).toBeCloseTo(375, 0);
  });

  it('eases into a corner instead of snapping', () => {
    const car = new CarTgeController(highway, { kind: 'truck', settings: [0, 40, 70], scaleZ: 1, floor: null });
    while (car.rail.currPointIdx !== 3)
      car.step();
    const yaws: number[] = [];
    for (let i = 0; i < 30; i++) {
      car.step();
      yaws.push(yawOf(car.basis[2]));
    }
    // Heading turns from +X (90 deg) towards +Z (0 deg) over many frames.
    expect(yaws[0]).toBeGreaterThan(0.5);
    expect(yaws[29]).toBeLessThan(yaws[0]);
    for (let i = 1; i < yaws.length; i++)
      expect(Math.abs(yaws[i] - yaws[i - 1])).toBeLessThan(0.2);
  });
});

describe('goombas', () => {
  const line = buildRail(route([[0, 0, 0], [1000, 0, 0]], false, true))!;

  it('only moves during its step window and keeps its placed facing', () => {
    const goomba = new KuriboController(line, {
      settings: [0, 100, 100],
      position: [0, 0, 0],
      forward: [0, 0, -1],
      walkFrames: 60,
      floor: flatFloor,
    });
    const xs: number[] = [];
    for (let i = 0; i < 60; i++) {
      goomba.step();
      xs.push(goomba.pos[0]);
    }
    // Speed only builds while the walk clip is between frames 15 and 25.
    expect(xs[14]).toBe(0);
    expect(xs[30]).toBeGreaterThan(0);
    expect(xs[59]).toBeCloseTo(xs[40], 5);
    expect(goomba.basis[2][2]).toBeCloseTo(-1, 5);
    expect(goomba.pos[1]).toBe(0);
  });
});

describe('crabs', () => {
  const line = buildRail(route([[0, 0, 0, 0, 0], [300, 0, 0, 20, 0], [300, 0, 300, 0, 0]], false, true))!;

  it('walks sideways and only turns when it stops at a point', () => {
    const crab = new CrabController(line, { settings: [10, 0] });
    // Route heads +X; the crab's front faces sideways to it.
    expect(Math.abs(crab.basis[2][0])).toBeLessThan(1e-6);
    const before = crab.basis[2];
    for (let i = 0; i < 29; i++)
      crab.step();
    expect(crab.basis[2]).toEqual(before);
    expect(crab.anim.name).toBe('walk_r');
    crab.step();
    crab.step();
    expect(crab.anim.name).toBe('wait');
    // Now facing sideways to the +Z leg.
    expect(Math.abs(crab.basis[2][2])).toBeLessThan(1e-6);
    const stopped = crab.pos;
    for (let i = 0; i < 19; i++)
      crab.step();
    expect(crab.pos).toEqual(stopped);
    crab.step();
    crab.step();
    expect(crab.pos[2]).toBeGreaterThan(stopped[2]);
  });
});

describe('penguins', () => {
  it('turn towards the route gradually', () => {
    const penguin = new PenguinController(buildRail(route([[0, 0, 0], [1000, 0, 0], [1000, 0, 1000]]))!, { settings: [5], sliding: false, clipFrames: {} });
    penguin.step();
    // Starts facing +Z, 20% of the way to +X after one frame.
    const expected = v3.normalize([0.2, 0, 0.8]);
    expect(penguin.basis[2][0]).toBeCloseTo(expected[0], 3);
    for (let i = 0; i < 40; i++)
      penguin.step();
    expect(penguin.basis[2][0]).toBeGreaterThan(0.99);
  });
});

describe('Coconut Mall cars', () => {
  it('accelerate, cruise, slow down and back up while keeping their heading', () => {
    const rail = buildRail(route([[0, 0, 0], [2000, 0, 0]], false, true))!;
    const car = new CarAController(rail, { settings: [20, 10, 30] });
    car.step();
    car.step();
    expect(car.pos[0]).toBe(0);
    let maxVel = 0;
    let reversed = false;
    for (let i = 0; i < 600; i++) {
      car.step();
      maxVel = Math.max(maxVel, car.wheelRate);
      if (!car.rail.movementDirectionForward)
        reversed = true;
      expect(car.basis[2][0]).toBeCloseTo(1, 5);
    }
    expect(maxVel).toBeCloseTo(2, 5);
    expect(reversed).toBe(true);
  });
});

describe('thwomps', () => {
  it('wait, rise, slam onto the floor and come back up', () => {
    const thwomp = new DossunNormalController({ settings: [0, 0, 50, 100], position: [0, 1000, 0], yaw: 0, floor: flatFloor, patFrames: 10 });
    for (let i = 0; i < 49; i++)
      thwomp.step();
    expect(thwomp.body.stomping).toBe('still');
    thwomp.step();
    expect(thwomp.body.stomping).toBe('beforeFall');
    let lowest = Infinity;
    for (let i = 0; i <= thwomp.body.fullDuration; i++) {
      thwomp.step();
      lowest = Math.min(lowest, thwomp.body.pos[1]);
    }
    expect(lowest).toBe(0);
    expect(thwomp.body.stomping).toBe('still');
    // The game measures the cycle with a lower wind-up than it really uses, so it can stop a
    // frame short of the top.
    expect(thwomp.body.pos[1]).toBeGreaterThanOrEqual(980);
  });
});

describe('swinging item boxes', () => {
  it('cover the route once per half period, 180 units up', () => {
    const rail = buildRail(route([[0, 0, 0], [1000, 0, 0]], false, true))!;
    const box = new ItemboxSinController(rail, [120, 0, 0, 0, 0], [0, 0, 0]);
    box.step();
    const xs: number[] = [];
    for (let i = 0; i < 60; i++) {
      box.step();
      xs.push(box.pos[0]);
    }
    expect(box.pos[1]).toBe(180);
    // Slow at the ends, fastest in the middle.
    expect(xs[1] - xs[0]).toBeLessThan(xs[30] - xs[29]);
    expect(xs[59]).toBeGreaterThan(990);
  });
});

describe('FrameStepper', () => {
  it('starts over when time runs backwards', () => {
    let created = 0;
    const stepper = new FrameStepper(() => {
      created++;
      return { steps: 0, step() { this.steps++; } };
    });
    expect(stepper.advanceTo(10).steps).toBe(10);
    expect(stepper.advanceTo(12.7).steps).toBe(12);
    expect(stepper.advanceTo(3).steps).toBe(3);
    expect(created).toBe(2);
  });
});
