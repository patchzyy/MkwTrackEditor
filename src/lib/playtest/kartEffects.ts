/**
 * Which kart effects are on for a simulated frame, from the physics state: drift sparks and smoke,
 * boost flames, speed lines, road dust per tire and landing puffs. Pure rules, no drawing; the
 * pooled particle renderer (`vendor/noclip.website/src/MarioKartWii/PlaytestEffects.ts`) turns
 * these into particles.
 *
 * Retail references (PAL): the effect holder is built in 8068f044, drift sparks/smoke in 80698028,
 * speed lines in 8069a914 / 8069ad40, and the per-tire road effect is picked from the floor's KCL
 * type and variant in 8067da5c.
 */

import { PLAYTEST_TIRE_VISUAL_FLOATS, PLAYTEST_VISUAL_FLAGS as F, PLAYTEST_VISUAL_FLAGS2 as F2, type PlaytestKartVisualState } from './types';

/** Particle look for a tire's floor. Matches the retail effect order: dirt smoke, grass, water, mud, flowers, stones, snow. */
export enum PlaytestRoadEffect {
  None = 0,
  Dust = 1,
  Grass = 2,
  Water = 3,
  Mud = 4,
  Flower = 5,
  Stone = 6,
  Snow = 7,
}

/** What kind of boost is running. */
export enum PlaytestBoostKind {
  None = 0,
  /** Drift, stand-still or start mini-turbo. */
  MiniTurbo = 1,
  Mushroom = 2,
  /** Boost panel under a tire. */
  Panel = 3,
  /** Trick landing, ramp or half-pipe zipper. */
  Trick = 4,
}

const KCL_ROAD = 0x00;
const KCL_SLIPPERY_ROAD = 0x01;
const KCL_WEAK_OFFROAD = 0x02;
const KCL_OFFROAD = 0x03;
const KCL_HEAVY_OFFROAD = 0x04;
const KCL_BOOST_PAD = 0x06;
const KCL_MOVING_WATER = 0x0b;
const KCL_STICKY_ROAD = 0x16;

/** Retail effect category (PAL 8067da5c) to particle look; categories 6 and 7 are the snow effects. */
const CATEGORY_EFFECT: readonly PlaytestRoadEffect[] = [
  PlaytestRoadEffect.Dust, PlaytestRoadEffect.Grass, PlaytestRoadEffect.Water, PlaytestRoadEffect.Mud,
  PlaytestRoadEffect.Flower, PlaytestRoadEffect.Stone, PlaytestRoadEffect.Snow, PlaytestRoadEffect.Snow,
];

function category(type: number, variant: number): number {
  switch (type) {
    case KCL_ROAD: return variant === 5 ? 4 : -1;
    case KCL_SLIPPERY_ROAD: return variant === 0 || variant === 1 || variant === 5 ? 0 : -1;
    case KCL_WEAK_OFFROAD:
      if (variant === 2) return 3;
      if (variant === 3) return 1;
      if (variant === 6 || variant === 7) return 7;
      return 0;
    case KCL_OFFROAD:
      if (variant === 2) return 5;
      if (variant === 4) return 1;
      if (variant === 6) return 7;
      if (variant === 3) return -1;
      return 0;
    case KCL_HEAVY_OFFROAD:
      if (variant === 2) return 5;
      if (variant === 3) return 6;
      if (variant === 4) return 1;
      if (variant === 5) return 2;
      if (variant === 7) return -1;
      return 0;
    case KCL_STICKY_ROAD: return variant === 7 ? 5 : -1;
    case KCL_MOVING_WATER: return variant <= 3 ? 3 : -1;
    default: return -1;
  }
}

/** Road effect for a packed floor value (`type | variant << 5`, -1 for none). */
export function roadEffectForFloor(floor: number): PlaytestRoadEffect {
  if (floor < 0) return PlaytestRoadEffect.None;
  const c = category(floor & 0x1f, (floor >> 5) & 7);
  return c < 0 ? PlaytestRoadEffect.None : CATEGORY_EFFECT[c];
}

export function floorIsBoostPad(floor: number): boolean {
  return floor >= 0 && (floor & 0x1f) === KCL_BOOST_PAD;
}

/** Frames speed lines take to fade out after the boost ends. */
export const SPEED_LINE_FADE_FRAMES = 20;
/** Minimum |speed| (units per frame) for road dust and the brake smoke threshold (PAL 80698028). */
export const ROAD_EFFECT_MIN_SPEED = 10;
export const BRAKE_SMOKE_MIN_SPEED = 20;
/** Shorter flights (bumps, kerbs) land without a puff. */
export const LANDING_MIN_AIR_FRAMES = 4;

export interface PlaytestEffectFrame {
  /** Simulated frames since the session started; the renderer advances particles by the difference. */
  tick: number;
  /** 0 none, 1 blue (mini-turbo ready), 2 orange (super mini-turbo ready). */
  sparkLevel: 0 | 1 | 2;
  /** Per rear tire (0, 1): that tire is on the ground, so its sparks and smoke show. */
  rearGrounded: [boolean, boolean];
  /** Charging a mini-turbo with a rear tire down: white drift smoke. */
  driftSmoke: boolean;
  /** Braking hard without accelerating. */
  brakeSmoke: boolean;
  boostKind: PlaytestBoostKind;
  /** Rising edge of a boost of `boostKind`. */
  boostStarted: boolean;
  /** Speed lines strength, 0..1 (boost on, then a short fade). */
  speedLines: number;
  /** Per tire road effect, {@link PlaytestRoadEffect}; `None` when airborne or slow. */
  road: Uint8Array;
  /** Landed this frame: 0 no, 1 small hop, 2 real jump (airborne over 20 frames). */
  landing: 0 | 1 | 2;
  /** Light exhaust puffs: accelerating on the ground, no boost. */
  exhaustSmoke: boolean;
  /** Forward speed, units per frame. */
  speed: number;
  /** Speed over base speed, 0..1. */
  speedRatio: number;
}

export function createPlaytestEffectFrame(): PlaytestEffectFrame {
  return {
    tick: 0,
    sparkLevel: 0,
    rearGrounded: [false, false],
    driftSmoke: false,
    brakeSmoke: false,
    boostKind: PlaytestBoostKind.None,
    boostStarted: false,
    speedLines: 0,
    road: new Uint8Array(4),
    landing: 0,
    exhaustSmoke: false,
    speed: 0,
    speedRatio: 0,
  };
}

/** Stateful edge detection over {@link PlaytestEffectFrame}; one {@link step} per simulated frame. */
export class PlaytestEffectRules {
  private readonly frame = createPlaytestEffectFrame();
  private previousBoost = PlaytestBoostKind.None;
  private prevPanel = false;
  private wasMushroom = false;
  private wasZipper = false;
  private prevDriftState = 0;
  private prevSsmt = false;
  private prevTrick = false;
  private prevAirborne = false;
  private airFrames = 0;
  private sinceBoost = SPEED_LINE_FADE_FRAMES;
  private tick = 0;

  reset(): void {
    this.previousBoost = PlaytestBoostKind.None;
    this.prevPanel = false;
    this.wasMushroom = false;
    this.wasZipper = false;
    this.prevDriftState = 0;
    this.prevSsmt = false;
    this.prevTrick = false;
    this.prevAirborne = false;
    this.airFrames = 0;
    this.sinceBoost = SPEED_LINE_FADE_FRAMES;
    this.tick = 0;
  }

  /**
   * @param stage 0 intro, 1 countdown, 2 racing, 3 finished.
   * @param speed signed forward speed, units per frame.
   */
  step(visual: PlaytestKartVisualState, speed: number, stage: number, f = this.frame): PlaytestEffectFrame {
    const flags = visual.flags;
    const flags2 = visual.flags2;
    const on = (bit: number) => (flags & bit) !== 0;
    const on2 = (bit: number) => (flags2 & bit) !== 0;
    const racing = stage >= 2;

    f.tick = ++this.tick;
    f.speed = speed;
    f.speedRatio = visual.speedRatio;

    // Rear tires: index order from Kinoko, rear flag in each tire's row.
    let rear = 0;
    f.rearGrounded[0] = false;
    f.rearGrounded[1] = false;
    for (let i = 0; i < visual.tireCount && i < 4 && rear < 2; i++) {
      if ((visual.tires[i * PLAYTEST_TIRE_VISUAL_FLOATS + 17] | 0) === 0) continue;
      f.rearGrounded[rear++] = visual.floors[i] >= 0;
    }
    const anyRearDown = f.rearGrounded[0] || f.rearGrounded[1];

    // Drift: smoke while charging, blue sparks when the mini-turbo is ready, orange for the super one.
    const driftState = racing ? visual.driftState | 0 : 0;
    f.sparkLevel = driftState === 3 ? 2 : driftState === 2 ? 1 : 0;
    f.driftSmoke = racing && driftState === 1 && anyRearDown;
    f.brakeSmoke = racing && on(F.brake) && !on(F.accelerate) && Math.abs(speed) > BRAKE_SMOKE_MIN_SPEED && on(F.ground);

    // Boost kind, inferred from what was happening the frame it started.
    const boosting = racing && (on(F.boost) || on(F.mushroom) || on(F.zipperBoost));
    const mushroom = on(F.mushroom);
    const zipper = on(F.zipperBoost);
    // Kinoko consumes the pad bit on the move step after the tire collision.
    let panel = false;
    for (let i = 0; i < visual.tireCount && i < 4; i++) panel ||= floorIsBoostPad(visual.floors[i]);
    f.boostStarted = false;
    if (boosting) {
      let kind = this.previousBoost;
      if (mushroom && !this.wasMushroom) kind = PlaytestBoostKind.Mushroom;
      else if (zipper && !this.wasZipper) kind = PlaytestBoostKind.Trick;
      else if ((panel || this.prevPanel) && !mushroom && !zipper) kind = PlaytestBoostKind.Panel;
      else if (kind === PlaytestBoostKind.None) {
        if (mushroom) kind = PlaytestBoostKind.Mushroom;
        else if (this.prevTrick || zipper) kind = PlaytestBoostKind.Trick;
        else kind = PlaytestBoostKind.MiniTurbo;
      } else if (this.prevDriftState >= 2 && driftState === 0) kind = PlaytestBoostKind.MiniTurbo;
      else if (this.prevSsmt && !on(F.chargingSsmt)) kind = PlaytestBoostKind.MiniTurbo;
      f.boostStarted = kind !== this.previousBoost;
      f.boostKind = kind;
    } else f.boostKind = PlaytestBoostKind.None;

    // Speed lines while boosting or in a cannon, then a short fade.
    if (boosting || on(F.cannon)) this.sinceBoost = 0;
    else if (this.sinceBoost < SPEED_LINE_FADE_FRAMES) this.sinceBoost++;
    f.speedLines = racing ? 1 - this.sinceBoost / SPEED_LINE_FADE_FRAMES : 0;

    // Road dust per tire, once the race runs and the kart actually moves.
    const moving = racing && Math.abs(speed) > ROAD_EFFECT_MIN_SPEED;
    for (let i = 0; i < 4; i++) f.road[i] = moving && i < visual.tireCount ? roadEffectForFloor(visual.floors[i]) : PlaytestRoadEffect.None;

    // Landing: rk_jumpSmokeMini on the ground-start frame (PAL 80699cb0). The big rk_jumpSmoke
    // keys off a kart bit Kinoko does not track, so a long flight stands in for it.
    const airborne = !on(F.ground);
    f.landing = 0;
    if (!airborne && (on2(F2.groundStart) || this.prevAirborne) && this.airFrames >= LANDING_MIN_AIR_FRAMES && stage >= 1)
      f.landing = this.airFrames > 20 ? 2 : 1;
    this.airFrames = airborne ? this.airFrames + 1 : 0;

    f.exhaustSmoke = racing && on(F.accelerate) && !boosting && !airborne;

    this.previousBoost = f.boostKind;
    this.prevPanel = panel;
    this.wasMushroom = mushroom;
    this.wasZipper = zipper;
    this.prevDriftState = driftState;
    this.prevSsmt = on(F.chargingSsmt);
    this.prevTrick = on(F.trick);
    this.prevAirborne = airborne;
    return f;
  }
}
