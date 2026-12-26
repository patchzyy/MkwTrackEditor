import { describe, expect, it } from 'vitest';
import { PlaytestBoostKind, PlaytestEffectRules, PlaytestRoadEffect, SPEED_LINE_FADE_FRAMES, roadEffectForFloor } from './kartEffects';
import { PLAYTEST_TIRE_VISUAL_FLOATS, PLAYTEST_VISUAL_FLAGS as F, createPlaytestKartVisualState } from './types';

const floor = (type: number, variant = 0) => type | (variant << 5);

function visual(flags = F.ground | F.accelerate) {
  const v = createPlaytestKartVisualState();
  v.flags = flags;
  v.tireCount = 4;
  for (let i = 0; i < 4; i++) {
    v.tires[i * PLAYTEST_TIRE_VISUAL_FLOATS + 17] = i >> 1;
    v.floors[i] = floor(0);
  }
  return v;
}

describe('roadEffectForFloor', () => {
  it('maps KCL type and variant like the retail wheel effect table', () => {
    expect(roadEffectForFloor(-1)).toBe(PlaytestRoadEffect.None);
    expect(roadEffectForFloor(floor(0))).toBe(PlaytestRoadEffect.None);
    expect(roadEffectForFloor(floor(3, 0))).toBe(PlaytestRoadEffect.Dust);
    expect(roadEffectForFloor(floor(3, 4))).toBe(PlaytestRoadEffect.Grass);
    expect(roadEffectForFloor(floor(3, 2))).toBe(PlaytestRoadEffect.Stone);
    expect(roadEffectForFloor(floor(2, 2))).toBe(PlaytestRoadEffect.Mud);
    expect(roadEffectForFloor(floor(4, 5))).toBe(PlaytestRoadEffect.Water);
    expect(roadEffectForFloor(floor(0, 5))).toBe(PlaytestRoadEffect.Flower);
    expect(roadEffectForFloor(floor(2, 6))).toBe(PlaytestRoadEffect.Snow);
  });
});

describe('PlaytestEffectRules', () => {
  it('smokes while charging, then shows blue and orange sparks on grounded rear tires', () => {
    const rules = new PlaytestEffectRules();
    const v = visual(F.ground | F.accelerate | F.drift);
    v.driftState = 1;
    let f = rules.step(v, 60, 2);
    expect(f.driftSmoke).toBe(true);
    expect(f.sparkLevel).toBe(0);
    v.driftState = 2;
    expect(rules.step(v, 60, 2).sparkLevel).toBe(1);
    v.driftState = 3;
    f = rules.step(v, 60, 2);
    expect(f.sparkLevel).toBe(2);
    expect(f.rearGrounded).toEqual([true, true]);
    v.floors[2] = -1;
    expect(rules.step(v, 60, 2).rearGrounded).toEqual([false, true]);
  });

  it('tells a drift mini-turbo from a mushroom and a boost panel', () => {
    const rules = new PlaytestEffectRules();
    const drift = visual(F.ground | F.accelerate | F.drift);
    drift.driftState = 2;
    rules.step(drift, 60, 2);
    let f = rules.step(visual(F.ground | F.accelerate | F.boost), 70, 2);
    expect(f.boostKind).toBe(PlaytestBoostKind.MiniTurbo);
    expect(f.boostStarted).toBe(true);
    expect(rules.step(visual(F.ground | F.accelerate | F.boost), 70, 2).boostStarted).toBe(false);
    // A mushroom on top of the running boost.
    f = rules.step(visual(F.ground | F.accelerate | F.boost | F.mushroom), 75, 2);
    expect(f.boostKind).toBe(PlaytestBoostKind.Mushroom);
    expect(f.boostStarted).toBe(true);

    const panel = new PlaytestEffectRules();
    panel.step(visual(), 60, 2);
    const onPad = visual(F.ground | F.accelerate | F.boost);
    onPad.floors[0] = floor(6);
    expect(panel.step(onPad, 70, 2).boostKind).toBe(PlaytestBoostKind.Panel);
  });

  it('recognizes a pad crossed in one tick, including during another boost', () => {
    const rules = new PlaytestEffectRules();
    const pad = visual();
    pad.floors[1] = floor(6, 2);
    rules.step(pad, 80, 2);
    const boost = visual(F.ground | F.boost);
    expect(rules.step(boost, 85, 2)).toMatchObject({ boostKind: PlaytestBoostKind.Panel, boostStarted: true });
    expect(rules.step(boost, 85, 2)).toMatchObject({ boostKind: PlaytestBoostKind.Panel, boostStarted: false });
    rules.reset();
    expect(rules.step(boost, 85, 2).boostKind).toBe(PlaytestBoostKind.MiniTurbo);
    pad.flags |= F.boost;
    expect(rules.step(pad, 85, 2)).toMatchObject({ boostKind: PlaytestBoostKind.Panel, boostStarted: true });
  });

  it('follows the charged drift state across a brief loss of contact', () => {
    const rules = new PlaytestEffectRules();
    const v = visual();
    v.driftState = 3;
    v.floors.fill(-1);
    expect(rules.step(v, 60, 2)).toMatchObject({ sparkLevel: 2, rearGrounded: [false, false] });
    v.floors[2] = 0;
    expect(rules.step(v, 60, 2)).toMatchObject({ sparkLevel: 2, rearGrounded: [true, false] });
    expect(rules.step(v, 0, 1).sparkLevel).toBe(0);
  });

  it('fades speed lines out after the boost', () => {
    const rules = new PlaytestEffectRules();
    expect(rules.step(visual(F.ground | F.boost), 70, 2).speedLines).toBe(1);
    let f = rules.step(visual(), 70, 2);
    expect(f.speedLines).toBeCloseTo(1 - 1 / SPEED_LINE_FADE_FRAMES);
    for (let i = 0; i < SPEED_LINE_FADE_FRAMES; i++) f = rules.step(visual(), 70, 2);
    expect(f.speedLines).toBe(0);
  });

  it('kicks up road effects only when moving during the race', () => {
    const rules = new PlaytestEffectRules();
    const v = visual();
    v.floors.fill(floor(3, 4));
    expect(Array.from(rules.step(v, 40, 1).road)).toEqual([0, 0, 0, 0]);
    expect(Array.from(rules.step(v, 2, 2).road)).toEqual([0, 0, 0, 0]);
    expect(Array.from(rules.step(v, 40, 2).road)).toEqual(new Array(4).fill(PlaytestRoadEffect.Grass));
  });

  it('puffs on landing, bigger after a real jump, and not after a bump', () => {
    const rules = new PlaytestEffectRules();
    rules.step(visual(), 50, 2);
    const air = visual(F.accelerate);
    for (let i = 0; i < 2; i++) rules.step(air, 50, 2);
    expect(rules.step(visual(), 50, 2).landing).toBe(0);
    for (let i = 0; i < 8; i++) rules.step(air, 50, 2);
    expect(rules.step(visual(), 50, 2).landing).toBe(1);
    for (let i = 0; i < 30; i++) rules.step(air, 50, 2);
    expect(rules.step(visual(), 50, 2).landing).toBe(2);
  });

  it('shows brake smoke only braking hard without the throttle', () => {
    const rules = new PlaytestEffectRules();
    expect(rules.step(visual(F.ground | F.brake), 30, 2).brakeSmoke).toBe(true);
    expect(rules.step(visual(F.ground | F.brake | F.accelerate), 30, 2).brakeSmoke).toBe(false);
    expect(rules.step(visual(F.ground | F.brake), 10, 2).brakeSmoke).toBe(false);
  });
});
