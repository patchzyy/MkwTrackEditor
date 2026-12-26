import { describe, expect, it } from 'vitest';
import { BatController, FlockController, HerdController, LiftController, MotionRandom } from './flocks';
import { MineCartController, WigglerController, wigglerModels } from './groups';
import { HoppingChompController, RollingChompController, RollingController, VolcanoController } from './hazards';
import { CarTgeController, FrameStepper, ITEMBOX_SCALE, ItemboxWController, KuriboController, identityBasis, type FloorProbe } from './objects';
import { buildRail, v3 } from './rail';
import { CruiserController, MoleController, RingController, SkierController, SunController, SwimController } from './scenery';

const floor: FloorProbe = (_, y, _z, radius) => y < radius ? { offset: [0, radius - y, 0], normal: [0, 1, 0], mask: 1 } : null;
function line(length: number, step: number, setting1 = 0, setting2 = 0) {
  return buildRail({
    setting1: 0, setting2: 1,
    points: Array.from({ length }, (_, i) => ({
      x: 0, y: 0, z: i * step, setting1: i === 1 ? setting1 : 0, setting2: i === 1 ? setting2 : 0,
    })),
  })!;
}

function advance(controller: { step(): void }, count: number) {
  for (let i = 0; i < count; i++)
    controller.step();
}

describe('mine carts', () => {
  it('preloads the far half of the cart pool and starts the next pair on the release frames', () => {
    const carts = new MineCartController(line(43, 1024), [16, 3, 5, 0], floor);
    expect(carts.parts.slice(6).map(p => p.rail.currPointIdx)).toEqual([42, 35, 28, 21, 14, 7]);
    advance(carts, 3);
    expect(carts.parts[0].visible).toBe(false);
    carts.step();
    expect(carts.parts[0].pos[2]).toBe(16);
    advance(carts, 4);
    expect(carts.parts[1].visible).toBe(false);
    carts.step();
    expect(carts.parts[1].pos[2]).toBe(16);
  });

  it('starts the three distant carts hidden and recycles them at the end', () => {
    const carts = new MineCartController(line(2, 64), [16, 0, 100, 1], null);
    expect(carts.parts.map(p => p.visible)).toEqual([false, false, false]);
    advance(carts, 4);
    expect(carts.parts[0].pos[2]).toBe(64);
    carts.step();
    expect(carts.parts[0].visible).toBe(false);
  });

  it('enters the suspended section and swings about the hanger', () => {
    const carts = new MineCartController(line(8, 64, 0, 1), [16, 0, 200, 0], null);
    advance(carts, 5);
    const cart = carts.parts[0];
    expect(cart.anim.name).toBe('TruckWagon_change');
    expect(Math.abs(cart.pos[0])).toBeGreaterThan(0);
    expect(cart.pos[0] + cart.basis[1][0] * 710).toBeCloseTo(cart.rail.curPos[0]);
  });
});

describe('Wiggler', () => {
  it('links the six bodies behind the head at their game distances', () => {
    const w = new WigglerController(line(3, 4096), 16, floor, 20);
    expect(wigglerModels).toHaveLength(7);
    expect(w.parts.map(p => p.pos[2])).toEqual([0, -360, -870, -1380, -1860, -2370, -2880]);
    advance(w, 16);
    expect(w.parts[0].pos[2]).toBe(256);
    expect(w.parts[0].pos[1]).toBeGreaterThanOrEqual(0);
    expect(w.parts.every(p => p.scale[0] === 3)).toBe(true);
    expect(w.parts.slice(1).some(p => Math.abs(p.pos[0]) > 1)).toBe(true);
    expect(w.parts.every(p => p.pos.every(Number.isFinite))).toBe(true);
  });

  it('staggers the wait clips, changes head clip at 60 and resumes walking', () => {
    const w = new WigglerController(line(3, 128, 90), 16, null, 20);
    advance(w, 10);
    expect(w.rail.currVel).toBe(0);
    expect(w.parts[0].anim.name).toBe('head_wait');
    expect(w.parts[1].anim.name).toBe('wait');
    expect(w.parts[2].anim.name).toBe('walk');
    advance(w, 60);
    expect(w.parts[0].anim).toEqual({ name: 'head_wait2', frame: 0 });
    expect(w.parts[6].anim).toEqual({ name: 'wait', frame: 40 });
    advance(w, 20);
    expect(w.parts[0].anim.name).toBe('head_wait');
    advance(w, 14);
    expect(w.rail.currVel).toBe(16);
    expect(w.parts[0].anim.name).toBe('head_walk');
    expect(w.parts[0].pos[2]).toBeGreaterThan(144);
  });
});

describe('groups and conveyors', () => {
  const rail = line(3, 16384);
  it('replays the flock with the same offsets and a hidden leader', () => {
    const clock = new FrameStepper(() => new FlockController(rail, [35, 4], new MotionRandom(42), 60, floor));
    const poses = clock.advanceTo(90).parts.map(p => [...p.pos]);
    expect(poses).toHaveLength(4);
    clock.advanceTo(4);
    expect(clock.advanceTo(90).parts.map(p => p.pos)).toEqual(poses);
  });

  it('releases the bats at the specified spacing after the start delay', () => {
    const bats = new BatController(rail, [32, 340, 3, 600, 200, 3000, 0], new MotionRandom(2));
    bats.step();
    expect(bats.parts[0].visible).toBe(false);
    advance(bats, 31);
    expect(bats.parts[0].visible).toBe(true);
    expect(bats.parts[1].visible).toBe(false);
    bats.step();
    expect(bats.parts[1].visible).toBe(true);
  });

  it('moves the twenty lift chairs and attaches riders to their chairs', () => {
    const lift = new LiftController(rail, new MotionRandom(5));
    expect(lift.models.filter(m => m === 'heyho2')).toHaveLength(20);
    lift.step();
    expect(lift.parts[0].pos[2]).toBe(30);
    expect(lift.parts.slice(20).every(p => p.pos[1] === -2820)).toBe(true);
  });

  it('holds the herd until the start frame and limits the leader to four units per frame', () => {
    const herd = new HerdController(rail, [2, 0, 6], [0, 0, 0], new MotionRandom(1), floor);
    expect(herd.parts).toHaveLength(3);
    advance(herd, 6);
    expect(herd.parts[0].pos[2]).toBe(0);
    advance(herd, 60);
    const before = herd.parts[0].pos[2];
    herd.step();
    expect(herd.parts[0].pos[2] - before).toBeCloseTo(4);
  });

  it('raises and scales item boxes while keeping wooden crates at rail height', () => {
    const settings = [20, 6, 50, 1, 0, 160, 3];
    const wood = new ItemboxWController(rail, settings, 'woodbox');
    const items = new ItemboxWController(rail, settings);
    advance(wood, 160);
    advance(items, 160);
    expect(wood.boxes[0].pos).toEqual([0, 0, 20]);
    expect(items.boxes[0].pos).toEqual([0, 180, 20]);
    expect(ITEMBOX_SCALE).toEqual([0.9, 0.9, 0.9]);
  });
});

describe('routed hazards', () => {
  it('uses the highway speed on a smooth segment and applies the scaled truck offset along its heading', () => {
    const rail = buildRail({
      setting1: 1, setting2: 0,
      points: [[0, 0], [10000, 0], [20000, 0], [30000, 0], [30000, 10000], [0, 10000]]
        .map(([x, z]) => ({ x, y: 0, z, setting1: 0, setting2: 1 })),
    })!;
    const truck = new CarTgeController(rail, { kind: 'truck', settings: [1, 30, 70], scaleZ: 1.5, floor });
    advance(truck, 60);
    expect(truck.rail.currVel).toBe(70);
    expect(truck.rail.segmentT).toBeCloseTo(0.42);
    expect(truck.basis[2][0]).toBeCloseTo(1);
    expect(truck.rail.curPos[0] - truck.pos[0]).toBeCloseTo(600);
  });

  it('reverses the Goomba walk clip after pausing and retains its placed facing', () => {
    const goomba = new KuriboController(line(2, 4, 2), {
      settings: [600, 100, 100], position: [0, 0, 0], forward: [1, 0, 0], walkFrames: 60, floor,
    });
    advance(goomba, 19);
    expect(goomba.rail.movementDirectionForward).toBe(false);
    advance(goomba, 3);
    expect(goomba.anim.name).toBe('walk_l');
    goomba.step();
    expect(goomba.anim.name).toBe('walk_r');
    expect(goomba.basis[2]).toEqual([1, 0, 0]);
  });

  it('rolls a rock at setting 3 speed with a bounce on the floor', () => {
    const rail = line(3, 1024);
    for (const point of rail.points)
      point.pos[1] = 240;
    const rock = new RollingController(rail, [30, 60, 16, 0], [0, 0, 0], 1, floor);
    rock.step();
    expect(rock.parts[0].pos).toEqual([0, 240, 32]);
    expect(rock.parts[0].basis[2][1]).toBeLessThan(0);
  });

  it('releases the castle ball only after its initial cooldown and shows the explosion for its clip duration', () => {
    const ball = new RollingController(line(2, 1024), [], [0, 0, 0], 1, null, 12);
    advance(ball, 222);
    expect(ball.parts[0].visible).toBe(false);
    ball.step();
    expect(ball.parts[0].visible).toBe(true);
    advance(ball, 2);
    expect(ball.parts.map(p => p.visible)).toEqual([false, true, false]);
    advance(ball, 12);
    expect(ball.parts.every(p => !p.visible)).toBe(true);
  });

  it('launches overlapping volcano balls using the apex and cycle settings', () => {
    const arch = buildRail({
      setting1: 0, setting2: 1,
      points: [0, 1024, 0].map((y, i) => ({ x: 0, y, z: i * 1024, setting1: i === 1 ? 1 : 0, setting2: 0 })),
    })!;
    const balls = new VolcanoController(arch, [32, 2, 8, 30]);
    advance(balls, 2);
    expect(balls.parts[0].visible).toBe(false);
    balls.step();
    expect(v3.length(balls.parts[0].pos)).toBeCloseTo(32);
    advance(balls, 7);
    expect(balls.parts[1].visible).toBe(true);
    expect(new VolcanoController(arch, [32, 0, 0, 30]).parts).toEqual([]);
  });

  it('moves the hopping Chomp and its boxes and delays the rolling Chomp rail', () => {
    const rail = line(4, 8192);
    const chomp = new HoppingChompController(rail, [16, 2], [0, 0, 0], floor);
    chomp.step();
    expect(chomp.parts[0].pos[2]).toBe(16);
    expect(chomp.parts).toHaveLength(8);
    expect(chomp.parts.slice(1, 6).every(p => p.scale?.[0] === 2)).toBe(true);
    expect(chomp.parts[6].scale?.[0]).toBeCloseTo(0.009);
    advance(chomp, 18);
    expect(chomp.parts.slice(6).every(p => p.scale?.[0] === 0.9)).toBe(true);
    const roller = new RollingChompController(rail, [16, 0, 40, 100, 0, 5], [0, 0, 0], identityBasis(), 1, floor);
    advance(roller, 5);
    expect(roller.rail.curPos[2]).toBe(0);
    advance(roller, 30);
    expect(roller.rail.curPos[2]).toBe(480);
    expect(roller.pos[2]).toBeGreaterThan(0);
  });
});

describe('course scenery', () => {
  const rail = line(3, 2048);
  it('uses the swimming speed for the moray clip and the route for the bubble', () => {
    const moray = new SwimController(rail, 35, [0, 1, 0], true);
    const bubble = new SwimController(rail, 20, [0, 1, 0], false);
    advance(moray, 10);
    bubble.step();
    expect(moray.anim?.frame).toBe(10);
    expect(bubble.pos[2]).toBe(20);
  });

  it('starts the skier at the midpoint and advances the cruiser under thrust', () => {
    const skier = new SkierController(rail, [20, 1], floor, 12);
    const boat = new CruiserController(rail, 30, 0);
    expect(skier.pos[2]).toBe(2048);
    skier.step();
    boat.step();
    expect(skier.pos[2]).toBe(2068);
    expect(boat.pos[2]).toBeCloseTo(2.97);
  });

  it('observes sun, mole and ring delays', () => {
    const sun = new SunController(rail, [16, 2], [0, 0, 0], identityBasis());
    const mole = new MoleController(null, [0, 0], [0, 0, 0], identityBasis());
    const ring = new RingController([0, 1, 1, 10], [0, 0, 0], identityBasis());
    advance(sun, 3);
    expect(sun.pos[2]).toBe(16);
    advance(mole, 300);
    expect(mole.visible).toBe(false);
    advance(mole, 3);
    expect(mole.visible).toBe(true);
    advance(ring, 60);
    expect(ring.phase).toBe(0);
    advance(ring, 2);
    expect(ring.phase).toBe(1);
    expect(ring.pos[1]).toBe(6);
  });
});
