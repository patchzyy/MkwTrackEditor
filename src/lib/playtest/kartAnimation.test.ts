import { mat4 } from 'gl-matrix';
import { describe, expect, it, vi } from 'vitest';
import { PlaytestEffects } from '../../../vendor/noclip.website/src/MarioKartWii/PlaytestEffects';
import { PlaytestDriverController, PlaytestKartAnimator, PlaytestWheelMotion, createPlaytestDriverSignals, driverBaseBlendRate, driverDriftSide, type PlaytestDriverPose, type PlaytestDriverSignals } from './kartAnimation';
import { PlaytestBoostKind } from './kartEffects';
import { PLAYTEST_TIRE_VISUAL_FLOATS, PLAYTEST_VISUAL_FLAGS as F, createPlaytestKartVisualState, type PlaytestKartState } from './types';

vi.mock('../../../vendor/noclip.website/src/gfx/helpers/DebugDraw.js', () => ({ DebugDrawFlags: { WorldSpace: 0 } }));

function signals(overrides: Partial<PlaytestDriverSignals> = {}): PlaytestDriverSignals {
  return { ...createPlaytestDriverSignals(), countdown: false, ...overrides };
}

function pose(): PlaytestDriverPose {
  return { clip: '', frame: 0, fromClip: null, fromFrame: 0, weight: 1, blinkFrame: -1 };
}

function run(controller: PlaytestDriverController, s: PlaytestDriverSignals, frames: number): PlaytestDriverPose {
  const out = pose();
  for (let i = 0; i < frames; i++) controller.step(s, out);
  return out;
}

describe('PlaytestDriverController', () => {
  it('waits during the countdown and drives once moving', () => {
    const controller = new PlaytestDriverController();
    expect(run(controller, signals({ countdown: true }), 5).clip).toBe('wait');
    const driving = run(controller, signals({ accelerating: true, speed: 20 }), 40);
    expect(driving.clip).toBe('drive');
    expect(driving.weight).toBe(1);
  });

  it('scrubs the drive sweep by steering: right is frame 0, neutral the middle, left the end', () => {
    const controller = new PlaytestDriverController();
    controller.setDurations({ drive: 31 });
    const moving = { accelerating: true, speed: 20 };
    expect(run(controller, signals({ ...moving, steering: 0 }), 40).frame).toBeCloseTo(15);
    expect(run(controller, signals({ ...moving, steering: 1 }), 1).frame).toBeCloseTo(0);
    expect(run(controller, signals({ ...moving, steering: -1 }), 1).frame).toBeCloseTo(30);
  });

  it('picks the drift side from the hop direction and blends into it', () => {
    const controller = new PlaytestDriverController();
    run(controller, signals({ accelerating: true, speed: 20 }), 40);
    const first = run(controller, signals({ accelerating: true, speed: 20, drift: true, driftDirection: -1 }), 1);
    expect(first.clip).toBe('drift_r');
    expect(first.fromClip).toBe('drive');
    // Karts blend drift motions at 0.05 per frame.
    expect(first.weight).toBeCloseTo(0.05);
    const settled = run(controller, signals({ accelerating: true, speed: 20, drift: true, driftDirection: -1 }), 30);
    expect(settled.weight).toBe(1);
    expect(settled.fromClip).toBeNull();
    const left = new PlaytestDriverController();
    expect(run(left, signals({ accelerating: true, speed: 20, drift: true, driftDirection: 1 }), 2).clip).toBe('drift_l');
  });

  it('plays a trick clip on the rising edge and returns to driving', () => {
    const controller = new PlaytestDriverController();
    controller.setDurations({ sjump_a: 10 });
    run(controller, signals({ accelerating: true, speed: 20 }), 40);
    const trick = run(controller, signals({ accelerating: true, speed: 20, trick: true, airborne: true }), 1);
    expect(trick.clip).toBe('sjump_a');
    const after = run(controller, signals({ accelerating: true, speed: 20 }), 60);
    expect(after.clip).toBe('drive');
  });

  it('plays the takeoff clip after a few airborne frames, and the landing only after a long flight', () => {
    const controller = new PlaytestDriverController();
    controller.setDurations({ drive: 31, jump_st: 30, jump_ed: 21 });
    const driving = signals({ accelerating: true, speed: 50 });
    run(controller, driving, 40);
    const air = { ...driving, airborne: true };
    expect(run(controller, air, 3).clip).toBe('drive');
    expect(run(controller, air, 1).clip).toBe('jump_st');
    // A bump: touching down before the takeoff clip played out goes back to driving once the blend
    // into the takeoff has finished, with no landing clip.
    run(controller, air, 5);
    const bump = run(controller, driving, 6);
    expect(bump.clip).toBe('drive');
    expect(bump.fromClip).toBe('jump_st');
    // A real jump holds the last takeoff frame, then lands with jump_ed.
    run(controller, driving, 40);
    const held = run(controller, air, 50);
    expect(held.clip).toBe('jump_st');
    expect(held.frame).toBe(29);
    expect(run(controller, driving, 1).clip).toBe('jump_ed');
    expect(run(controller, driving, 40).clip).toBe('drive');
  });

  it('needs 20 airborne frames before a hop counts as a jump, and is blocked right after a long flight', () => {
    const controller = new PlaytestDriverController();
    controller.setDurations({ drive: 31, jump_st: 30, jump_ed: 21 });
    const driving = signals({ accelerating: true, speed: 50 });
    run(controller, driving, 40);
    expect(run(controller, { ...driving, airborne: true, hopping: true }, 12).clip).toBe('drive');
    run(controller, driving, 10);
    // 70 frames of air, landing, then a quick second takeoff inside the 40-frame cooldown.
    run(controller, { ...driving, airborne: true }, 70);
    run(controller, driving, 30);
    expect(run(controller, { ...driving, airborne: true }, 6).clip).toBe('drive');
  });

  it('keeps steering in the air when the kart archive has no takeoff and landing clips', () => {
    const controller = new PlaytestDriverController();
    controller.setDurations({ wait: 30, drive: 31, sjump_a: 50 });
    const driving = signals({ speed: 50, accelerating: true, steering: 0.5 });
    run(controller, driving, 20);
    expect(run(controller, { ...driving, airborne: true }, 40)).toMatchObject({ clip: 'drive', frame: 7.5 });
    expect(run(controller, driving, 1).clip).toBe('drive');
  });

  it('holds a bike trick until contact even if the trick bit clears a frame late', () => {
    const controller = new PlaytestDriverController();
    controller.setDurations({ drive: 31, sjump_st: 3, sjump_ma: 10, sjump_ed: 15 });
    const driving = signals({ bike: true, accelerating: true, speed: 60 });
    run(controller, driving, 20);
    expect(run(controller, { ...driving, airborne: true, trick: true }, 32)).toMatchObject({ clip: 'sjump_ma', frame: 9 });
    expect(run(controller, { ...driving, trick: true }, 1).clip).toBe('sjump_ed');
    expect(run(controller, driving, 30).clip).toBe('drive');
  });

  it('maps tricks to the medium-trick bank on bikes', () => {
    const controller = new PlaytestDriverController();
    controller.setDurations({ sjump_st: 3, sjump_ma: 10 });
    run(controller, signals({ bike: true, accelerating: true, speed: 20 }), 40);
    expect(run(controller, signals({ bike: true, speed: 20, trick: true, airborne: true }), 1).clip).toBe('sjump_st');
    expect(run(controller, signals({ bike: true, speed: 20, trick: true, airborne: true }), 4).clip).toBe('sjump_ma');
  });

  it('idles only after the stick has been still for 21 frames at low speed', () => {
    const controller = new PlaytestDriverController();
    run(controller, signals({ accelerating: true, speed: 40 }), 40);
    // Coasting below 6 units per frame with the stick held keeps the drive pose.
    expect(run(controller, signals({ speed: 3, stickLeft: true }), 30).clip).toBe('drive');
    expect(run(controller, signals({ speed: 3 }), 20).clip).toBe('drive');
    expect(run(controller, signals({ speed: 3 }), 40).clip).toBe('wait');
    // Faster than the idle threshold never waits.
    const fast = new PlaytestDriverController();
    expect(run(fast, signals({ speed: 8 }), 60).clip).toBe('drive');
  });

  it('looks back only when reversing on the brake without accelerating', () => {
    const controller = new PlaytestDriverController();
    run(controller, signals({ speed: 0, accelerating: true }), 40);
    expect(run(controller, signals({ speed: -3, braking: true }), 40).clip).not.toBe('back');
    expect(run(controller, signals({ speed: -8, braking: true }), 40).clip).toBe('back');
    expect(run(controller, signals({ speed: -8, braking: true, accelerating: true }), 40).clip).not.toBe('back');
  });

  it('takes the drift side from the hop, a kart hop or a stand-still charge with the stick', () => {
    const base = signals({ speed: 45, speedRatio: 0.55 });
    expect(driverDriftSide(base)).toBe(0);
    expect(driverDriftSide({ ...base, drift: true, driftDirection: -1 })).toBe(-1);
    expect(driverDriftSide({ ...base, driftDirection: 1 })).toBe(1);
    expect(driverDriftSide({ ...base, driftDirection: 1, speedRatio: 0.54 })).toBe(0);
    expect(driverDriftSide({ ...base, driftDirection: 1, speed: -45 })).toBe(0);
    // Bikes only lean into a hop once the drift starts.
    expect(driverDriftSide({ ...base, bike: true, driftDirection: 1 })).toBe(0);
    expect(driverDriftSide({ ...base, chargingSsmt: true, stickLeft: true })).toBe(1);
    expect(driverDriftSide({ ...base, chargingSsmt: true })).toBe(0);
  });

  it('dashes on a boost, but holds the drift pose through a mushroom until the boost ends', () => {
    const controller = new PlaytestDriverController();
    run(controller, signals({ accelerating: true, speed: 60 }), 40);
    expect(run(controller, signals({ accelerating: true, speed: 70, boost: true, speedRatio: 0.9 }), 40).clip).toBe('dash');
    // Too slow for the dash pose.
    const slow = new PlaytestDriverController();
    run(slow, signals({ accelerating: true, speed: 20 }), 40);
    expect(run(slow, signals({ accelerating: true, speed: 20, boost: true, speedRatio: 0.2 }), 40).clip).toBe('drive');
    // Drifting into a mushroom: no dash, even after the drift ends, while that boost lasts.
    const drifting = new PlaytestDriverController();
    const drift = { accelerating: true, speed: 60, drift: true, driftDirection: 1 };
    run(drifting, signals(drift), 40);
    expect(run(drifting, signals({ ...drift, boost: true, speedRatio: 0.9 }), 10).clip).toBe('drift_l');
    expect(run(drifting, signals({ accelerating: true, speed: 70, boost: true, speedRatio: 0.9 }), 40).clip).toBe('drive');
  });

  it('dashes straight out of a drift on the mini-turbo', () => {
    const controller = new PlaytestDriverController();
    const drift = { accelerating: true, speed: 60, drift: true, driftDirection: -1 };
    run(controller, signals(drift), 40);
    expect(run(controller, signals({ accelerating: true, speed: 70, boost: true, mtBoost: true, speedRatio: 0.9 }), 1).clip).toBe('dash');
  });

  it('plays the damage clip on a spin-out, not on a burnout', () => {
    const controller = new PlaytestDriverController();
    run(controller, signals({ accelerating: true, speed: 40 }), 40);
    expect(run(controller, signals({ hit: true, speed: 10 }), 2).clip).toBe('damage');
  });

  it('uses the retail base blend rates', () => {
    expect(driverBaseBlendRate(0, 2, false)).toBe(0.05);
    expect(driverBaseBlendRate(0, 2, true)).toBe(0.1);
    expect(driverBaseBlendRate(0, 1, false)).toBe(0.07);
    expect(driverBaseBlendRate(1, 0, false)).toBe(0.05);
    expect(driverBaseBlendRate(0, 7, false)).toBe(0.07);
  });
});

describe('PlaytestWheelMotion', () => {
  it('eases toward the chassis speed and clamps to the display range', () => {
    const motion = new PlaytestWheelMotion();
    const input = { stage: 2, speed: 200, startCharge: 0, minSpeed: -20, maxSpeed: 100, accelerate: true, brake: false, ground: true, wall: false, action: false, ssmt: false, burnout: false, chargeStart: false };
    expect(motion.step(input)).toBeCloseTo(60);
    for (let i = 0; i < 30; i++) motion.step(input);
    expect(motion.step(input)).toBe(100);
    expect(new PlaytestWheelMotion().step({ ...input, speed: 0, ssmt: true })).toBeCloseTo(3);
  });
});

describe('PlaytestKartAnimator', () => {
  const kart: PlaytestKartState = {
    position: { x: 100, y: 50, z: -20 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    mainRotation: { x: 0, y: 0, z: 0, w: 1 },
    speed: 20,
    velocity: { x: 0, y: 0, z: 20 },
    wheelPositions: [],
    airborne: false,
    drifting: false,
    boosting: false,
    miniTurbo: { kind: 'none', level: 0, charge: 0 },
    mushrooms: 0,
  };

  function kartVisual(steering: number) {
    const visual = createPlaytestKartVisualState();
    visual.steering = steering;
    visual.flags = F.ground | F.accelerate;
    visual.tireCount = 4;
    const offsets = [[-50, 0, 60], [50, 0, 60], [-50, 0, -60], [50, 0, -60]];
    for (let i = 0; i < 4; i++) {
      const t = i * PLAYTEST_TIRE_VISUAL_FLOATS;
      visual.tires.set([1, 0, 0, 100, 0, 1, 0, 50, 0, 0, 1, -20], t);
      visual.tires.set([100 + offsets[i][0], 30, -20 + offsets[i][2]], t + 12);
      visual.tires[t + 15] = 20;
      visual.tires[t + 16] = 20;
      visual.tires[t + 17] = i >> 1;
      visual.tires[t + 18] = i;
    }
    return visual;
  }

  it('seats the driver, rolls the wheels and steers only the front pair', () => {
    const display = new Float32Array(84);
    display[1] = 100;
    display[2] = -20;
    const animator = new PlaytestKartAnimator({ display: { bike: false, seatY: 30, seatZ: -10, display }, vehicle: 1 });
    const first = animator.tick(kartVisual(1), kart, 'race');
    expect(first.valid).toBe(true);
    expect([first.seat[12], first.seat[13], first.seat[14]]).toEqual([100, 80, -30]);
    expect([first.tires[0][12], first.tires[0][13], first.tires[0][14]]).toEqual([50, 30, 40]);
    // Front wheels yaw with the steering; rear wheels keep the body's heading (x axis z = 0 before roll).
    expect(Math.abs(first.tires[0][2])).toBeGreaterThan(0.1);
    expect(first.tires[2][2]).toBeCloseTo(0);
    const roll0 = Math.atan2(first.tires[2][6], first.tires[2][5]);
    const second = animator.tick(kartVisual(1), kart, 'race');
    const roll1 = Math.atan2(second.tires[2][6], second.tires[2][5]);
    expect(roll1).not.toBeCloseTo(roll0);
    expect(second.driver.clip).toBe('drive');
  });

  it('draws the same landing and boost burst when several ticks share a render', () => {
    const display = new Float32Array(84);
    display[65] = -100;
    const animator = new PlaytestKartAnimator({ display: { bike: false, seatY: 0, seatZ: 0, display }, vehicle: 1 });
    const realtime = new PlaytestEffects();
    const catchup = new PlaytestEffects();
    const identity = mat4.create();
    function draw(renderer: PlaytestEffects) {
      let vertices: number[] = [];
      renderer.draw({
        drawTrianglesPC: (data, count) => { vertices = Array.from(data.subarray(0, count * 7)); },
      }, animator.pose, 1, identity, identity);
      return vertices;
    }
    const v = kartVisual(0);
    v.flags = 0;
    for (let i = 0; i < 5; i++) animator.tick(v, kart, 'race');
    draw(realtime);
    draw(catchup);
    v.flags = F.ground | F.boost;
    for (let i = 0; i < 3; i++) {
      animator.tick(v, { ...kart, position: { ...kart.position, x: i * i * 10 } }, 'race');
      draw(realtime);
    }
    const expected = draw(realtime);
    expect(expected.length).toBeGreaterThan(0);
    expect(draw(catchup)).toEqual(expected);
    expect(draw(catchup)).toEqual(expected);
    animator.reset();
    v.flags = F.ground;
    animator.tick(v, kart, 'intro');
    expect(draw(catchup)).toEqual([]);
  });

  it('reports drift sparks and boost flames', () => {
    const display = new Float32Array(84);
    display[63] = 20; display[64] = 30; display[65] = -100; display[68] = Number.NaN;
    const animator = new PlaytestKartAnimator({ display: { bike: false, seatY: 0, seatZ: 0, display }, vehicle: 1 });
    const visual = kartVisual(0.5);
    visual.flags |= F.drift | F.boost;
    visual.driftState = 3;
    const result = animator.tick(visual, kart, 'race');
    expect(result.effects.state.sparkLevel).toBe(2);
    expect(result.effects.sparkPointCount).toBe(2);
    expect(result.effects.state.boostKind).not.toBe(PlaytestBoostKind.None);
    expect(result.effects.exhaustCount).toBe(2);
  });

  it('keeps the boost glow behind the pipe when viewed straight down the exhaust', () => {
    const display = new Float32Array(84);
    display[65] = -100;
    display[68] = Number.NaN;
    const animator = new PlaytestKartAnimator({ display: { bike: false, seatY: 0, seatZ: 0, display }, vehicle: 1 });
    const visual = kartVisual(0);
    visual.flags |= F.boost;
    const pose = animator.tick(visual, kart, 'race');
    const pipeZ = pose.effects.exhausts[0][14];
    let glow = false;
    const identity = mat4.create();
    new PlaytestEffects().draw({
      drawTrianglesPC(data, count) {
        for (let i = 0; i < count * 7; i += 7) {
          if (data[i + 2] < pipeZ - 10 && data[i + 3] === 1 && data[i + 6] > 0.8) glow = true;
        }
      },
    }, pose, 1, identity, identity);
    expect(glow).toBe(true);
  });
});
