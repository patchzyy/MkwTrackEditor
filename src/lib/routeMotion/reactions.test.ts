import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseWithNoclip } from '../brres/brresFixtures.testdata';
import { FlockController, MotionRandom } from './flocks';
import { motionKart } from './kart';
import { RollingController } from './hazards';
import {
  DossunTsuibiController, DossunYokoMoveController, ItemboxController, ItemboxFController, ItemboxWController,
  SanboController, WoodboxController, identityBasis, type MotionController, type MotionKart,
} from './objects';
import { MotionTimeline } from './preview';
import { CataquackController, ChompController } from './pursuit';
import { buildRail, type V3 } from './rail';
import { BackgroundBooController, MoleController, MonteController } from './scenery';

function player(x: number, y = 0, z = 0, speed = 0, yaw = 0, scale = 1): MotionKart {
  return motionKart({
    position: { x, y, z }, rotation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) },
    speed, velocity: { x: 0, y: 0, z: speed },
  }, 23, scale);
}

const rail = buildRail({
  setting1: 0, setting2: 1,
  points: [0, 30000].map(x => ({ x, y: 0, z: 0, setting1: 0, setting2: 0 })),
})!;
const options = { settings: [70, 2, 2, 10], position: [0, 0, 0] as V3, yaw: 0, floor: null, patFrames: 4, wakeFrames: 3 };

function advance(controller: MotionController, n: number, kart?: MotionKart) {
  for (let i = 0; i < n; i++) controller.step(kart);
}

describe('playtest motion', () => {
  it('turns the spectator toward a nearby kart and claps only inside the inner range', () => {
    const spectator = new MonteController([0, 0, 0], identityBasis(), [0, 1, 2000, 800]);
    advance(spectator, 5, player(1200));
    expect(spectator.anim.name).toBe('wait');
    expect(spectator.basis[2][0]).toBeGreaterThan(0.5);
    spectator.step(player(799));
    expect(spectator.anim).toEqual({ name: 'clapping', frame: 0 });
    spectator.step(player(800));
    expect(spectator.anim).toEqual({ name: 'wait', frame: 0 });
    advance(spectator, 60, player(3000));
    expect(spectator.basis[2][0]).toBeCloseTo(0, 3);
    const idle = new MonteController([0, 0, 0], identityBasis(), [0, 0, 2000, 800]);
    advance(idle, 60, player(100));
    expect(idle.anim.name).toBe('wait');
    expect(idle.basis[2]).toEqual([0, 0, 1]);
  });

  it('replays the same background ghost drift and fade after rewinding', () => {
    const clock = new MotionTimeline(() => new BackgroundBooController([0, 10, 0], new MotionRandom()));
    const sample = (frame: number) => {
      const { pos, alpha } = clock.sample(0, null, undefined, frame);
      return { pos, alpha };
    };
    const first = sample(185);
    expect(first.alpha).toBeGreaterThan(0);
    expect(sample(186).pos).not.toEqual(first.pos);
    expect(sample(0)).toEqual({ pos: [0, 10, 0], alpha: 0 });
    expect(sample(185)).toEqual(first);
  });

  it('resumes a long seek at the last simulated frame', () => {
    const clock = new MotionTimeline(() => ({ ticks: 0, step() { this.ticks++; } }), 3);
    expect(clock.sample(0, null, undefined, 5).ticks).toBe(3);
    expect(clock.frameIndex).toBe(3);
    expect(clock.sample(0, null, undefined, 5).ticks).toBe(5);
    expect(clock.frameIndex).toBe(5);
  });

  it('scrubs to the locked scene frame and lets the race clock take precedence', () => {
    const clock = new MotionTimeline(() => ({ ticks: 0, step() { this.ticks++; } }));
    clock.sample(5000, null);
    expect(clock.sample(6000, null).ticks).toBe(60);
    expect(clock.sample(6000, null).ticks).toBe(60);
    expect(clock.sample(100, null, undefined, 31).ticks).toBe(31);
    expect(clock.sample(9000, null, undefined, 8).ticks).toBe(8);
    expect(clock.sample(200, null).ticks).toBe(12);
    expect(clock.sample(9000, 3, player(0), 8).ticks).toBe(3);
    expect(clock.sample(9000, null, undefined, 8).ticks).toBe(8);
  });

  it('uses the rounded vehicle hull in the current pose and scale', () => {
    expect(player(0).touches([0, -5, 120], 10)).toBe(true);
    expect(player(0).touches([0, -5, 126], 10)).toBe(false);
    expect(player(0).touches([120, -5, 0], 10)).toBe(false);
    expect(player(0, 0, 0, 0, Math.PI / 2).touches([120, -5, 0], 10)).toBe(true);
    expect(player(0, 0, 0, 0, 0, 2).touches([0, -10, 235], 10)).toBe(true);
  });

  it('steps every simulation input once, ignoring extra draws, and forgets the player on restart and exit', () => {
    const clock = new MotionTimeline(() => ({ seen: [] as number[], step(kart?: MotionKart) { this.seen.push(kart?.pos[0] ?? -1); } }));
    clock.sample(0, null);
    clock.sample(100, null);
    clock.sample(100, 1, player(1));
    clock.sample(100, 2, player(2));
    expect(clock.sample(200, 2).seen).toEqual([1, 2]);
    expect(clock.sample(300, 0, player(3)).seen).toEqual([]);
    clock.sample(300, 1, player(4));
    expect(clock.sample(300, null).seen).toEqual([]);
    expect(clock.sample(317, null).seen).toEqual([-1]);
  });

  it('draws from the shared race sequence in object order and repeats it on reset', () => {
    const rng = new MotionRandom();
    expect([rng.next(), rng.next(), rng.next()]).toEqual([86142317, 2199865727, 1365398046]);
    const setup = () => {
      const random = new MotionRandom();
      return [0, 1].map(() => new FlockController(rail, [10, 2], random, 30, null).parts);
    };
    const groups = setup();
    expect(groups[0]).not.toEqual(groups[1]);
    expect(setup()).toEqual(groups);
  });
});

describe('box pickup', () => {
  it('uses native crate hits for debris and ignores intact conveyor departures', () => {
    const kart = player(10000);
    const bursts: V3[] = [];
    kart.breakBox = pos => bursts.push([...pos]);
    const crate = new WoodboxController([0, 0, 0], identityBasis(), false, 130);
    const belt = new ItemboxWController(rail, [10, 0, 0, 0, 1, 100, 2], 'woodbox');
    for (const state of [0, 2, 2, 0, 2]) {
      crate.step(kart, () => ({ state, pos: [1, 2, 3] }));
      belt.step(kart, part => part === 0
        ? { state: state === 2 ? 1 : 0, pos: [30000, 0, 0] }
        : { state, pos: [100, 0, 0] });
    }
    expect(bursts).toEqual([[1, 2, 3], [100, 0, 0], [1, 2, 3], [100, 0, 0]]);
  });

  it('respects wooden crate respawn and removes moving crates until their next release', () => {
    const crate = new WoodboxController([0, 0, 0], identityBasis(), false, 130);
    const once = new WoodboxController([0, 0, 0], identityBasis(), true, 130);
    for (const box of [crate, once]) {
      box.step(player(0));
      advance(box, 299);
      expect(box.visible).toBe(false);
      box.step();
    }
    expect(crate.visible).toBe(true);
    expect(once.visible).toBe(false);
    const belt = new ItemboxWController(rail, [10, 0, 0, 0, 1, 100, 1], 'woodbox');
    belt.step(player(0));
    expect(belt.boxes[0].active).toBe(false);
    advance(belt, 100);
    expect(belt.boxes[0].active).toBe(true);
  });

  it('awards only the player setting once per visible box and ignores crates', () => {
    const kart = player(0);
    const rewards: number[] = [];
    const bursts: V3[] = [];
    kart.collectItemBox = value => rewards.push(value);
    kart.breakBox = pos => bursts.push([...pos]);
    advance(new ItemboxController([0, 180, 0], [0, 4, 2]), 60, kart);
    advance(new ItemboxWController(rail, [10, 5, 2, 0, 1, 100, 1]), 20, kart);
    advance(new ItemboxWController(rail, [10, 6, 2, 0, 1, 100, 1], 'woodbox'), 20, kart);
    expect(rewards).toEqual([4, 5]);
    expect(bursts).toEqual([[0, 180, 0], [0, 180, 0], [0, 0, 0]]);
  });

  it.each([[0, 150], [4, 600], [5, 600], [6, 900]])('respects the respawn delay for type %i', (type, delay) => {
    const box = new ItemboxController([0, 180, 0], [0, 0, 0, 0, 0, type]);
    advance(box, 10, player(0));
    expect(box.visible).toBe(true);
    box.step(player(0));
    expect(box.visible).toBe(false);
    advance(box, delay + 1);
    expect(box.visible).toBe(false);
    box.step();
    expect(box.visible).toBe(true);
    expect(box.scale[0]).toBeCloseTo(0.009);
    advance(box, 11);
    expect(box.drawPos).toEqual([0, 225, 0]);
    expect(box.pos).toEqual([0, 180, 0]);
    advance(box, 7);
    expect(box.drawPos).toEqual(box.pos);
    expect(box.scale).toEqual([0.9, 0.9, 0.9]);
  });

  it('keeps hidden route boxes moving and only collects the active conveyor box', () => {
    const box = new ItemboxFController(rail, [10]);
    advance(box, 20);
    box.step(player(...box.pos));
    expect(box.visible).toBe(false);
    const before = box.pos[0];
    box.step();
    expect(box.pos[0] - before).toBeCloseTo(10);
    const conveyor = new ItemboxWController(rail, [10, 0, 0, 0, 1, 60, 2]);
    conveyor.step();
    expect(conveyor.boxes[0].active).toBe(true);
    conveyor.step(player(...conveyor.boxes[0].pos));
    expect(conveyor.boxes[0].active).toBe(false);
    advance(conveyor, 59);
    expect(conveyor.boxes[1].active).toBe(true);
  });
});

describe('player-triggered enemies', () => {
  it('breaks undersized rocks on contact without breaking the full-size rock', () => {
    const small = new RollingController(rail, [3, 60, 16, 0], [0, 0, 0], 0.75, null);
    const normal = new RollingController(rail, [3, 60, 16, 0], [0, 0, 0], 1, null);
    small.step(player(0));
    normal.step(player(0));
    expect(small.parts[0].visible).toBe(false);
    expect(normal.parts[0].visible).toBe(true);
    advance(small, 4);
    expect(small.parts[0].visible).toBe(true);
  });

  it('plays Pokey damage for 90 ticks on side contact, even above the origin', () => {
    const pokey = new SanboController(rail, { settings: [10], position: [0, 0, 0], forward: [0, 0, 1], floor: null });
    pokey.step(player(0, 1000));
    expect(pokey.anim.name).toBe('move');
    pokey.step(player(10, 700));
    expect(pokey.anim).toEqual({ name: 'damage', frame: 0 });
    advance(pokey, 89, player(10, 700));
    expect(pokey.anim.name).toBe('damage');
    pokey.step();
    expect(pokey.anim).toEqual({ name: 'move', frame: 0 });
  });

  it('charges only at an approaching kart and keeps the pile anchored through retreat', () => {
    const chomp = new ChompController([3500, 10, 0, 100, 100, 5, 20], [0, 0, 0], identityBasis(), new MotionRandom(), null);
    const head = chomp.parts[0];
    expect(chomp.parts).toHaveLength(15);
    const start = head.pos[0];
    advance(chomp, 14, player(1000, 600, 2000, 60));
    expect(head.pos[0] - start).toBeLessThan(60);
    const approaching = player(1000, 600, 2000, -60);
    chomp.step(approaching);
    const before = head.pos[0];
    chomp.step(approaching);
    expect(head.pos[0] - before).toBeGreaterThan(80);
    advance(chomp, 220, approaching);
    expect(chomp.parts[1].pos).toEqual([0, 0, 0]);
    expect(chomp.parts.every(part => part.pos.every(Number.isFinite))).toBe(true);
  });

  it('waits for the kart instead of the time trial timer, then follows its current speed', () => {
    const pair = new DossunTsuibiController(rail, options);
    advance(pair, 90, player(6000));
    expect(pair.bodies[0].pos[0]).toBe(0);
    advance(pair, 46, player(5999));
    expect(pair.bodies[0].pos[0]).toBe(0);
    pair.step(player(5000, 0, 0, 60));
    expect(pair.bodies[0].pos[0]).toBeCloseTo(60 * 1.73);
    pair.step(player(5000, 0, 0, 1));
    expect(pair.bodies[0].pos[0]).toBeCloseTo(80 * 1.73);
    pair.step(player(-5000, 0, 0, -8));
    expect(pair.bodies[0].pos[0]).toBeCloseTo(80 * 1.73 + 8);
  });

  it('finishes waking before reversing the face animation, with a larger range for gliders', () => {
    const fixed = new DossunYokoMoveController(null, options);
    const moving = new DossunYokoMoveController(rail, options);
    advance(fixed, 2, player(4000));
    advance(moving, 2, player(4000));
    expect(fixed.wakeFrame).toBe(0);
    expect(moving.wakeFrame).toBe(1);
    fixed.step(player(2999));
    advance(fixed, 3, player(6000));
    expect(fixed.wakeFrame).toBe(3);
    expect(fixed.body.patFrame).toBe(3);
    fixed.step(player(6000));
    expect(fixed.body.patFrame).toBe(2);
  });

  it('includes the emergence CHR0 and only spins on contact during a jump', async () => {
    const clips = await parseWithNoclip(readFileSync(new URL('./choropu.brres', import.meta.url)));
    expect(clips).toMatchObject({ chr0: [{ name: 'start', duration: 40 }] });
    const mole = new MoleController(null, [0, 0], [0, 0, 0], identityBasis());
    advance(mole, 303, player(0));
    expect(mole.anim).toEqual({ name: 'start', frame: 0 });
    advance(mole, 101, player(0));
    expect(mole.basis).toEqual(identityBasis());
    mole.step(player(0));
    expect(mole.anim).toEqual({ name: 'jump', frame: 0 });
    expect(mole.basis[0][0]).toBeCloseTo(Math.cos(Math.PI / 18));
    mole.step(player(4000));
    expect(mole.basis[0][0]).toBeCloseTo(Math.cos(Math.PI / 9));
    advance(mole, 49);
    expect(mole.basis).toEqual(identityBasis());
  });

  it('pauses before chasing and recovers after throwing the kart', () => {
    const bird = new CataquackController([0, 0, 0], 4000, 150, new MotionRandom(), null);
    const kart = player(2000);
    advance(bird, 30, kart);
    const start = [...bird.pos];
    advance(bird, 19, kart);
    expect(bird.pos).toEqual(start);
    bird.step(kart);
    expect(bird.pos[0]).toBeGreaterThan(start[0]);
    bird.step(player(...bird.pos));
    expect(bird.anim).toEqual({ name: 'throw', frame: 0 });
    advance(bird, 80, kart);
    expect(bird.anim.name).toBe('throw');
    bird.step(kart);
    expect(bird.anim.name).toBe('walk');
  });
});
