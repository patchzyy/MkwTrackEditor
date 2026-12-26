/**
 * Drives the playtest kart model from the physics state: which driver CHR0 plays and at which
 * frame, how the wheels roll and steer, where the handlebar, swingarm, suspension arms and shocks
 * sit, and which drift/boost effects are on.
 *
 * Pure logic, no renderer: {@link PlaytestKartAnimator.tick} runs once per simulated 60 Hz frame
 * and fills a {@link PlaytestKartPose} (world matrices in game units plus clip names/frames) that
 * the noclip scene applies (`vendor/noclip.website/src/MarioKartWii/PlaytestKart.ts`).
 *
 * The behaviour is ported from MiniBandit's MKW-3DS (https://github.com/MiniBandit/MKW-3DS, MIT),
 * which recovered it from the retail game: `include/mkw/driver_controller.hpp` (clip selection,
 * steering sweeps, one-shot trick/jump clips), `include/mkw/driver_motion_blend.hpp` (blend rates),
 * `include/mkw/wheel_motion.hpp` (visual wheel speed) and `src/vehicle_animation.cpp` (wheel frames,
 * bike handle, swingarm, kart arms and shocks). The smoothed steering value itself comes straight
 * from Kinoko's `Render::KartModel`, the same number the game uses.
 */

import { mat4, quat, vec3 } from 'gl-matrix';
import type { PlaytestKartDisplay } from './kartAssets';
import { PLAYTEST_MAX_CATCHUP_STEPS } from './playtestLoop';
import { PlaytestBoostKind, PlaytestEffectRules, createPlaytestEffectFrame, type PlaytestEffectFrame } from './kartEffects';
import {
  PLAYTEST_TIRE_VISUAL_FLOATS,
  PLAYTEST_VISUAL_FLAGS as F,
  PLAYTEST_VISUAL_FLAGS2 as F2,
  type PlaytestKartState,
  type PlaytestKartVisualState,
  type PlaytestStage,
} from './types';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

/** Driver CHR0 names, as in every retail `driver_model.brres`. */
export type PlaytestDriverClip =
  | '1st' | 'back' | 'bad' | 'damage' | 'dash' | 'drift_l' | 'drift_r' | 'drive' | 'good' | 'gut'
  | 'sjump_a' | 'sjump_b' | 'sjump_c' | 'wait' | 'wait2' | 'wheelie' | 'jump' | 'jump_st' | 'jump_ed' | 'sjump_st' | 'sjump_ed';

/** Retail animation state numbers; base motions are <= 10 and wait for a running blend. */
const RETAIL_STATE: Readonly<Record<PlaytestDriverClip, number>> = {
  '1st': 8, back: 6, bad: 10, damage: 26, dash: 1, drift_l: 2, drift_r: 3, drive: 0, good: 9, gut: 20,
  sjump_a: 31, sjump_b: 32, sjump_c: 33, wait: 7, wait2: 5, wheelie: 4, jump: 40, jump_st: 29, jump_ed: 27, sjump_st: 30, sjump_ed: 28,
};

/** Clips that are steering sweeps (keys at 0 / 15 / 30, neutral at 15), not loops. */
const SWEEP_CLIPS: ReadonlySet<PlaytestDriverClip> = new Set(['drive', 'dash', 'back', 'drift_l', 'drift_r', 'wheelie']);

/** Mario's Standard Kart M durations; replaced per archive by {@link PlaytestKartAnimator.setClipDurations}. */
const DEFAULT_DURATIONS: Readonly<Record<string, number>> = {
  '1st': 50, back: 31, bad: 49, damage: 19, dash: 31, drift_l: 31, drift_r: 31, drive: 31, good: 49, gut: 31,
  sjump_a: 50, sjump_b: 50, sjump_c: 55, wait: 30, wheelie: 31, jump_st: 30, jump_ed: 21, sjump_st: 6, sjump_ed: 20, wink: 8,
};

/** Retail base-motion blend rate per tick (PAL 807d1a60). */
export function driverBaseBlendRate(previous: number, requested: number, bike: boolean): number {
  let rate = 0.1;
  if ((requested >= 8 && requested <= 10) || (!bike && (requested === 2 || requested === 3))) rate = 0.05;
  else if (requested === 1) rate = bike ? 0.1 : 0.07;
  else if (previous === 1 && (requested === 0 || requested === 5)) rate = 0.05;
  if (requested === 6 || requested === 7) rate = 0.07;
  return rate;
}

/** Bikes carry the medium-trick names for the three trick clips. */
export function driverClipForVehicle(clip: PlaytestDriverClip, bike: boolean): string {
  if (!bike) return clip;
  if (clip === 'sjump_a') return 'sjump_ma';
  if (clip === 'sjump_b') return 'sjump_mb';
  if (clip === 'sjump_c') return 'sjump_mc';
  return clip;
}

/** Airborne frames before the takeoff clip plays: 3, or 20 while hopping or in a wheelie (PAL 807cf9f0). */
export const DRIVER_JUMP_AIR_FRAMES = 3;
export const DRIVER_JUMP_AIR_FRAMES_HOP = 20;
/** A flight longer than this blocks the next takeoff clip for {@link DRIVER_JUMP_COOLDOWN} frames. */
const DRIVER_LONG_FLIGHT_FRAMES = 60;
const DRIVER_JUMP_COOLDOWN = 40;

/** Frames without left/right stick before the driver relaxes into `wait` (PAL 807cc174). */
export const DRIVER_IDLE_FRAMES = 21;
/** Below this |speed| (units per frame) the driver may idle; below minus this while braking it looks back. */
export const DRIVER_SLOW_SPEED = 6;

export interface PlaytestDriverSignals {
  /** Smoothed steering, -1..1, positive right. */
  steering: number;
  /** Signed forward speed (game units per frame). */
  speed: number;
  /** Speed over base speed, 0..1. */
  speedRatio: number;
  /** Hop/drift side: +1 left, -1 right, 0 none. */
  driftDirection: number;
  drift: boolean;
  /** Any boost (mini-turbo, mushroom, boost panel, ramp, zipper). */
  boost: boolean;
  /** The running boost came from a mini-turbo (drift release, stand-still or start boost). */
  mtBoost: boolean;
  trick: boolean;
  /** Spin-out or about to respawn: the damage clip. */
  hit: boolean;
  finished: boolean;
  bike: boolean;
  insideDrift: boolean;
  /** Bikes that ride out cannons in the `jump` pose. */
  cannonJump: boolean;
  cannon: boolean;
  wheelie: boolean;
  airborne: boolean;
  hopping: boolean;
  accelerating: boolean;
  braking: boolean;
  stickLeft: boolean;
  stickRight: boolean;
  chargingSsmt: boolean;
  countdown: boolean;
  /** Rising edge starts a blink. */
  blink: boolean;
}

export function createPlaytestDriverSignals(): PlaytestDriverSignals {
  return {
    steering: 0, speed: 0, speedRatio: 0, driftDirection: 0, drift: false, boost: false, mtBoost: false, trick: false,
    hit: false, finished: false, bike: false, insideDrift: false, cannonJump: false, cannon: false, wheelie: false, airborne: false,
    hopping: false, accelerating: false, braking: false, stickLeft: false, stickRight: false, chargingSsmt: false,
    countdown: true, blink: false,
  };
}

/**
 * Which way the driver leans into a drift pose (PAL 807cb198): +1 left, -1 right, 0 none. Drifts,
 * a kart's directional hop and a stand-still mini-turbo charge with the stick held all count.
 */
export function driverDriftSide(s: Pick<PlaytestDriverSignals, 'drift' | 'bike' | 'speed' | 'speedRatio' | 'driftDirection' | 'chargingSsmt' | 'stickLeft' | 'stickRight'>): number {
  const stick = s.stickLeft || s.stickRight;
  // getAppliedHopStickX (PAL 8057eff8) ignores a hop below 55% of base speed.
  const kartHop = !s.bike && s.speed > 0 && s.speedRatio >= 0.55 && s.driftDirection !== 0;
  if (!(s.drift || kartHop || (s.chargingSsmt && stick))) return 0;
  if (s.driftDirection === 1) return 1;
  if (s.driftDirection === -1) return -1;
  return s.stickLeft ? 1 : -1;
}

export interface PlaytestDriverPose {
  /** CHR0 name to play, already mapped to the vehicle's bank (`sjump_ma` on bikes). */
  clip: string;
  frame: number;
  /** Clip being blended away from, frozen at the frame it had when the new clip started. */
  fromClip: string | null;
  fromFrame: number;
  /** 0..1 weight of `clip` over `fromClip`. */
  weight: number;
  /** PAT0 frame of the `wink` blink, or -1 while the eyes are open. */
  blinkFrame: number;
}

/** Clips the takeoff clip may interrupt: base motions except `wait`, the finish poses and the landings (PAL 807cf9f0). */
function takeoffAllowed(state: number): boolean {
  return state <= 6 || (state > 7 && state < 11) || state === 27 || state === 28;
}

/** States that hold off the boost `dash` pose: drifts, wheelie and the one-shot clips (PAL 807cc174). */
function blocksDash(state: number): boolean {
  return (state > 1 && state < 5) || (state > 12 && state < 41 && state !== 22 && state !== 29);
}

/**
 * The driver's animation state machine, following the retail selection (PAL 807cc174 base motion,
 * 807cb530 damage, 807cf9f0 jump/trick clips, 807d1a60 blend rates) minus what the playtest
 * cannot trigger (items, look-back button, finish ranking, CPU look targets).
 */
export class PlaytestDriverController {
  private durations: Record<string, number> = { ...DEFAULT_DURATIONS };
  private available: Set<string> | null = null;
  private active: PlaytestDriverClip = 'wait';
  private oneShot: PlaytestDriverClip | null = null;
  private oneShotFrame = 0;
  private pendingTrick: PlaytestDriverClip = 'sjump_a';
  private nextTrick = 0;
  private clipFrame = 0;
  private lastFrame = 0;
  private lastBaseState = 7;
  private weight = 1;
  private rate = 0;
  private posePresent = false;
  private fromClip: PlaytestDriverClip | null = null;
  private fromFrame = 0;
  private blinkFrame = 8;
  private finishFrames = 0;
  private stickIdleFrames = 0;
  private driverAngle = 0;
  private angleStep = 0;
  private dashHeld = false;
  private landingDone = false;
  private airTrick = false;
  private airFrames = 0;
  private jumpCooldown = 0;
  private previous: PlaytestDriverSignals = createPlaytestDriverSignals();
  private hasPrevious = false;
  private bike = false;

  /** Uses the archive's own clip lengths (they differ per character and vehicle). */
  setDurations(durations: Readonly<Record<string, number>>): void {
    this.available = new Set();
    for (const [name, frames] of Object.entries(durations)) {
      if (!Number.isFinite(frames) || frames < 1) continue;
      this.durations[name] = frames;
      this.available.add(name);
    }
  }

  reset(): void {
    this.active = 'wait';
    this.oneShot = null;
    this.oneShotFrame = 0;
    this.nextTrick = 0;
    this.clipFrame = 0;
    this.lastFrame = 0;
    this.lastBaseState = 7;
    this.weight = 1;
    this.rate = 0;
    this.posePresent = false;
    this.fromClip = null;
    this.blinkFrame = 8;
    this.finishFrames = 0;
    this.stickIdleFrames = 0;
    this.driverAngle = 0;
    this.angleStep = 0;
    this.dashHeld = false;
    this.landingDone = false;
    this.airTrick = false;
    this.airFrames = 0;
    this.jumpCooldown = 0;
    this.hasPrevious = false;
  }

  /** The clip currently playing (before vehicle-bank mapping). */
  get clip(): PlaytestDriverClip {
    return this.active;
  }

  private has(clip: PlaytestDriverClip): boolean {
    const name = driverClipForVehicle(clip, this.bike);
    return this.available === null ? clip in DEFAULT_DURATIONS : this.available.has(name);
  }

  private duration(clip: string): number {
    return this.durations[driverClipForVehicle(clip as PlaytestDriverClip, this.bike)] ?? this.durations[clip] ?? 30;
  }

  private startOneShot(clip: PlaytestDriverClip): void {
    this.oneShot = clip;
    this.oneShotFrame = 0;
  }

  private blending(): boolean {
    return this.weight < 1;
  }

  /** Base motion for this frame (PAL 807cc174), before dash and the one-shot clips. */
  private baseMotion(s: PlaytestDriverSignals, side: number): PlaytestDriverClip {
    if (s.cannon && s.cannonJump && this.has('jump')) return 'jump';
    if (s.wheelie) return 'wheelie';
    const boosting = s.boost;
    const reversing = s.speed < -DRIVER_SLOW_SPEED && s.braking && !s.accelerating;
    const activeState = RETAIL_STATE[this.active];
    if (reversing && !boosting && !(activeState !== 0 && activeState < 5) && s.driftDirection === 0) return 'back';
    const stick = s.stickLeft || s.stickRight;
    const idle = this.stickIdleFrames >= DRIVER_IDLE_FRAMES && !stick;
    if (Math.abs(s.speed) < DRIVER_SLOW_SPEED && !s.accelerating && !reversing && idle) return 'wait';
    if (s.countdown) return 'wait';
    if (side > 0) return 'drift_l';
    if (side < 0) return 'drift_r';
    if (idle && Math.abs(this.driverAngle) < this.angleStep && this.has('wait2')) return 'wait2';
    return 'drive';
  }

  /** PlayerModel 0x5c approaches the steering angle by 0x64 per tick (PAL 807cd32c). */
  private updateBikeAngle(s: PlaytestDriverSignals, steering: number, side: number): void {
    const range = s.drift ? (s.insideDrift ? 5 : 20) : 15;
    this.angleStep = range * 0.1;
    const state = RETAIL_STATE[this.active];
    const target = state <= RETAIL_STATE.back ? -steering * range + side * (s.insideDrift ? 5 : 10) : 0;
    this.driverAngle += Math.max(-this.angleStep, Math.min(this.angleStep, target - this.driverAngle));
  }

  step(input: PlaytestDriverSignals, out: PlaytestDriverPose): PlaytestDriverPose {
    const s = input;
    const prev = this.hasPrevious ? this.previous : null;
    this.bike = s.bike;
    const steering = Number.isFinite(s.steering) ? Math.min(1, Math.max(-1, s.steering)) : 0;
    this.stickIdleFrames = s.stickLeft || s.stickRight ? 0 : this.stickIdleFrames + 1;
    const side = driverDriftSide(s);

    // Takeoff and landing clips (PAL 807cf9f0): `jump_st` once the kart has been off the ground for
    // a few frames (a hop needs longer), `jump_ed` on touchdown only if `jump_st` had played out;
    // a short flight blends straight back into the base motion.
    let landedAfter = 0;
    if (s.airborne) this.airFrames++;
    else {
      landedAfter = this.airFrames;
      if (this.airFrames > DRIVER_LONG_FLIGHT_FRAMES) this.jumpCooldown = DRIVER_JUMP_COOLDOWN;
      this.airFrames = 0;
    }
    this.jumpCooldown--;
    const airThreshold = s.hopping || s.wheelie ? DRIVER_JUMP_AIR_FRAMES_HOP : DRIVER_JUMP_AIR_FRAMES;
    if (s.airborne && this.airFrames > airThreshold && this.jumpCooldown < 0 && !s.cannon && !s.trick && !this.airTrick
      && this.oneShot === null && takeoffAllowed(RETAIL_STATE[this.active]) && this.has('jump_st') && this.has('jump_ed')) {
      this.startOneShot('jump_st');
    }
    if (!s.airborne && (landedAfter > 0 || this.airTrick)) {
      if (this.airTrick && this.has('sjump_ed')) this.startOneShot('sjump_ed');
      else if (this.oneShot === 'jump_st') {
        if (this.oneShotFrame < this.duration('jump_st')) this.oneShot = null;
        else this.startOneShot('jump_ed');
      }
      this.airTrick = false;
    }
    if (s.trick && !prev?.trick) {
      const tricks: PlaytestDriverClip[] = ['sjump_a', 'sjump_b', 'sjump_c'];
      this.pendingTrick = tricks[this.nextTrick++ % 3];
      this.airTrick = s.bike && s.airborne;
      this.startOneShot(s.bike && this.has('sjump_st') ? 'sjump_st' : this.pendingTrick);
    }
    if (s.blink && !prev?.blink) this.blinkFrame = 0;

    this.finishFrames = s.finished ? Math.min(this.finishFrames + 1, 61) : 0;
    let wanted: PlaytestDriverClip;
    if (s.finished && this.finishFrames > 60) {
      wanted = side > 0 ? 'drift_l' : side < 0 ? 'drift_r' : '1st';
      this.oneShot = null;
    } else if (s.hit) {
      wanted = 'damage';
      this.oneShot = null;
      this.airTrick = false;
    } else if (this.oneShot !== null) wanted = this.oneShot;
    else wanted = this.baseMotion(s, side);

    // Boost dash, held off while drifting, wheelieing or mid-trick until the boost ends; a
    // mini-turbo releases the hold (PAL 807cc174).
    const dashable = s.boost && s.speedRatio > 0.3 && !s.hit && !s.finished;
    if (!dashable || s.mtBoost) this.dashHeld = false;
    if (dashable) {
      const landing = this.active === 'jump_ed' || this.active === 'sjump_ed';
      if (!this.dashHeld) {
        if (blocksDash(RETAIL_STATE[wanted])) this.dashHeld = true;
        else if (blocksDash(RETAIL_STATE[this.active]) && !(landing && this.landingDone) && !s.mtBoost) this.dashHeld = true;
        else wanted = 'dash';
      } else if (landing && this.landingDone) {
        this.dashHeld = false;
        wanted = 'dash';
      }
    }

    // Base motions and jump transitions wait for the running blend to finish (PAL 8055f27c).
    const base = RETAIL_STATE[wanted] <= 10;
    const queuedJump = wanted === 'jump_st' || wanted === 'sjump_st' || wanted === 'jump_ed' || wanted === 'sjump_ed';
    if (wanted !== this.active && (base || queuedJump) && this.blending()) wanted = this.active;

    if (wanted !== this.active) {
      const state = RETAIL_STATE[wanted];
      let rate: number;
      if (state <= 10) {
        rate = driverBaseBlendRate(this.lastBaseState, state, s.bike);
        this.lastBaseState = state;
      } else if (wanted === 'damage') rate = 0.07;
      else if (wanted === 'jump') rate = 0.05;
      else if (wanted === 'sjump_a' || wanted === 'sjump_b' || wanted === 'sjump_c') rate = 0.15;
      else rate = 0.1;
      this.fromClip = this.active;
      this.fromFrame = this.lastFrame;
      this.active = wanted;
      this.clipFrame = 0;
      this.landingDone = false;
      this.rate = rate;
      this.weight = this.posePresent ? 0 : 1;
    }
    if (this.blending()) this.weight = Math.min(1, this.weight + this.rate);
    this.posePresent = true;

    let frame: number;
    // Steering sweeps: s = +1 (right) is frame 0, neutral is the middle, s = -1 (left) the end.
    if (s.bike) this.updateBikeAngle(s, steering, side);
    if (SWEEP_CLIPS.has(wanted)) frame = Math.min(this.duration(wanted), 15 * (1 - steering));
    else if (wanted === this.oneShot) frame = Math.min(this.oneShotFrame, this.duration(wanted) - 1);
    else frame = this.clipFrame;
    this.lastFrame = frame;

    out.clip = driverClipForVehicle(wanted, s.bike);
    out.frame = frame;
    out.fromClip = this.blending() && this.fromClip !== null ? driverClipForVehicle(this.fromClip, s.bike) : null;
    out.fromFrame = this.fromFrame;
    out.weight = this.weight;
    out.blinkFrame = this.blinkFrame < this.duration('wink') ? this.blinkFrame : -1;

    this.clipFrame++;
    if (this.blinkFrame < this.duration('wink')) this.blinkFrame++;
    const holdUntilLanding = wanted === 'jump_st' || (this.airTrick && wanted === this.pendingTrick);
    if (holdUntilLanding && wanted === this.oneShot && this.oneShotFrame >= this.duration(wanted) - 1) {
      this.oneShotFrame = this.duration(wanted);
    } else if (wanted === this.oneShot && ++this.oneShotFrame >= this.duration(this.oneShot)) {
      if (this.oneShot === 'sjump_st') this.startOneShot(this.pendingTrick);
      else {
        if (this.oneShot === 'jump_ed' || this.oneShot === 'sjump_ed') this.landingDone = true;
        this.oneShot = null;
        this.oneShotFrame = 0;
      }
    }
    Object.assign(this.previous, s);
    this.hasPrevious = true;
    return out;
  }
}

export interface PlaytestWheelMotionInput {
  /** 0 intro, 1 countdown, 2+ race. */
  stage: number;
  speed: number;
  startCharge: number;
  minSpeed: number;
  maxSpeed: number;
  accelerate: boolean;
  brake: boolean;
  ground: boolean;
  wall: boolean;
  action: boolean;
  ssmt: boolean;
  burnout: boolean;
  chargeStart: boolean;
}

/** Retail visual wheel speed: smoothed separately from the chassis (MKW-3DS `WheelMotion`). */
export class PlaytestWheelMotion {
  speed = 0;
  private target = 0;

  reset(): void {
    this.speed = 0;
    this.target = 0;
  }

  step(input: PlaytestWheelMotionInput): number {
    let response = 0.3;
    if (input.stage >= 2) {
      // Stand-still mini-turbo and burnouts spin the wheels on the spot.
      if (input.ssmt || input.burnout) this.target = 10;
      else if (Math.abs(input.speed) < 5 && input.ground && (input.accelerate || input.brake) && !input.action && input.wall)
        this.target = input.accelerate ? 5 : -5;
      else this.target = input.speed;
    } else {
      if (input.stage >= 1) this.target = 10 * input.startCharge;
      if (!input.chargeStart) {
        this.target = 0;
        response = 0.7;
      }
    }
    this.speed += response * (this.target - this.speed);
    return Math.min(input.maxSpeed, Math.max(input.minSpeed, this.speed));
  }
}

/** Per-frame effect state plus the world-space points the particles come from. */
export interface PlaytestKartEffects {
  /** Which effects are on this frame (see `kartEffects.ts`). */
  state: PlaytestEffectFrame;
  /** Ground contact points of the rear tires (world, game units); `sparkPointCount` are valid. */
  sparkPoints: [vec3, vec3];
  sparkPointCount: number;
  /** Ground contact point per tire (world, game units), indexed like `state.road`. */
  tirePoints: [vec3, vec3, vec3, vec3];
  tirePointCount: number;
  /** Exhaust pipe frames (world, game units): flames shoot along each pipe's -Z axis. */
  exhausts: mat4[];
  exhaustCount: number;
  /** World-space kart up and backward directions, for effect motion. */
  up: vec3;
  back: vec3;
  /** Kart velocity this frame (world units per frame), so particles leave with the kart's motion. */
  velocity: vec3;
}

export interface PlaytestKartPose {
  /** Kart body: physics pose x kart scale. World matrix, game units. */
  body: mat4;
  /** Driver root: body x T(0, seatY, seatZ). */
  seat: mat4;
  /** One per tire, indexed by tire; `tireSlots[i]` is the model slot (see `PlaytestKartVisualState.tires`). */
  tires: mat4[];
  tireSlots: number[];
  tireCount: number;
  /** Steered handlebar (bikes), body otherwise. */
  handle: mat4;
  /** Handlebar without steering, for archives whose `handle_drive` CHR0 animates the steering itself. */
  handleBase: mat4;
  /** 0..29 position in a 30-frame `handle_drive` sweep (15 neutral). */
  handleFrame: number;
  /** Moving parts by MDL0 name (`f_sus`, `swingarm`, `r_sus`, `arm_fr`, ...); several instances for shared meshes. */
  parts: Map<string, mat4[]>;
  driver: PlaytestDriverPose;
  /** Kart body CHR0: `dash` while the driver dashes, `shake` otherwise; frames since it started. */
  bodyClip: 'dash' | 'shake';
  bodyClipFrame: number;
  effects: PlaytestKartEffects;
  /** One slot per physics step in a viewport frame, including one-tick bursts and landings. */
  effectFrames: PlaytestKartEffects[];
  /** False until the first tick. */
  valid: boolean;
}

function createPose(): PlaytestKartPose {
  const effectFrames = Array.from({ length: PLAYTEST_MAX_CATCHUP_STEPS }, createKartEffects);
  return {
    body: mat4.create(),
    seat: mat4.create(),
    tires: [mat4.create(), mat4.create(), mat4.create(), mat4.create()],
    tireSlots: [0, 1, 2, 3],
    tireCount: 0,
    handle: mat4.create(),
    handleBase: mat4.create(),
    handleFrame: 15,
    parts: new Map(),
    driver: { clip: 'wait', frame: 0, fromClip: null, fromFrame: 0, weight: 1, blinkFrame: -1 },
    bodyClip: 'shake',
    bodyClipFrame: 0,
    effects: effectFrames[0],
    effectFrames,
    valid: false,
  };
}

function createKartEffects(): PlaytestKartEffects {
  return {
    state: createPlaytestEffectFrame(),
    sparkPoints: [vec3.create(), vec3.create()],
    sparkPointCount: 0,
    tirePoints: [vec3.create(), vec3.create(), vec3.create(), vec3.create()],
    tirePointCount: 0,
    exhausts: [mat4.create(), mat4.create(), mat4.create(), mat4.create()],
    exhaustCount: 0,
    up: vec3.fromValues(0, 1, 0),
    back: vec3.fromValues(0, 0, -1),
    velocity: vec3.create(),
  };
}

/** T x Rz x Ry x Rx x S, rotation in radians: the game's (and MKW-3DS's) `local()` composition. */
export function composeLocal(out: mat4, position: vec3 | ArrayLike<number>, rotation: ArrayLike<number>, scale: ArrayLike<number> = [1, 1, 1]): mat4 {
  const sx = Math.sin(rotation[0]), cx = Math.cos(rotation[0]);
  const sy = Math.sin(rotation[1]), cy = Math.cos(rotation[1]);
  const sz = Math.sin(rotation[2]), cz = Math.cos(rotation[2]);
  out[0] = cy * cz * scale[0];
  out[1] = cy * sz * scale[0];
  out[2] = -sy * scale[0];
  out[3] = 0;
  out[4] = (sx * sy * cz - cx * sz) * scale[1];
  out[5] = (sx * sy * sz + cx * cz) * scale[1];
  out[6] = cy * sx * scale[1];
  out[7] = 0;
  out[8] = (cx * sy * cz + sx * sz) * scale[2];
  out[9] = (cx * sy * sz - sx * cz) * scale[2];
  out[10] = cx * cy * scale[2];
  out[11] = 0;
  out[12] = position[0];
  out[13] = position[1];
  out[14] = position[2];
  out[15] = 1;
  return out;
}

const scratchMat = mat4.create();
const scratchMat2 = mat4.create();
const scratchVec = vec3.create();
const scratchVec2 = vec3.create();
const scratchQuat = quat.create();
const scratchRot = vec3.create();
const scratchScale = vec3.create();
const KART_ARM_NAMES = ['arm_fl', 'arm_fr', 'arm_rl', 'arm_rr'] as const;
/** Vehicles that model one right-front arm (and shock) and reuse it at every wheel (Offroader, Mini Beast). */
const SHARED_ARM_VEHICLES = new Set([5, 6]);
const SHARED_SHOCK_VEHICLES = new Set([5]);
/** Bikes whose riders stay in the normal pose in a cannon (Wario Bike, Shooting Star, Phantom; PAL 807cc174). */
const CANNON_UPRIGHT_BIKES = new Set([26, 29, 35]);

/** Row-major 3x4 (Kinoko `Matrix34f`) into a column-major mat4. */
function mat4FromRowMajor34(out: mat4, src: ArrayLike<number>, offset: number): mat4 {
  out[0] = src[offset + 0]; out[4] = src[offset + 1]; out[8] = src[offset + 2]; out[12] = src[offset + 3];
  out[1] = src[offset + 4]; out[5] = src[offset + 5]; out[9] = src[offset + 6]; out[13] = src[offset + 7];
  out[2] = src[offset + 8]; out[6] = src[offset + 9]; out[10] = src[offset + 10]; out[14] = src[offset + 11];
  out[3] = 0; out[7] = 0; out[11] = 0; out[15] = 1;
  return out;
}

/** `m`'s inverse applied to a point, assuming `m` is rotation + translation only. */
function inverseRigidPoint(out: vec3, m: mat4, p: vec3): vec3 {
  const x = p[0] - m[12], y = p[1] - m[13], z = p[2] - m[14];
  out[0] = x * m[0] + y * m[1] + z * m[2];
  out[1] = x * m[4] + y * m[5] + z * m[6];
  out[2] = x * m[8] + y * m[9] + z * m[10];
  return out;
}

function scaleColumns(m: mat4, x: number, y: number, z: number): void {
  m[0] *= x; m[1] *= x; m[2] *= x;
  m[4] *= y; m[5] *= y; m[6] *= y;
  m[8] *= z; m[9] *= z; m[10] *= z;
}

export interface PlaytestKartAnimatorOptions {
  display: PlaytestKartDisplay;
  /** Kinoko vehicle of the drawn model (decides shared arm meshes). */
  vehicle: number;
}

/**
 * Turns the per-frame physics state into a {@link PlaytestKartPose}. Call {@link tick} once per
 * simulated frame, after `runtime.step()`, with the states read back for that frame.
 */
export class PlaytestKartAnimator {
  readonly pose: PlaytestKartPose = createPose();
  private readonly driver = new PlaytestDriverController();
  private readonly wheelMotion = new PlaytestWheelMotion();
  private readonly roll = [0, 0, 0, 0];
  private readonly signals: PlaytestDriverSignals = createPlaytestDriverSignals();
  private readonly effectRules = new PlaytestEffectRules();
  private readonly lastPosition = vec3.create();
  private hasLastPosition = false;
  private readonly display: PlaytestKartDisplay;
  private readonly vehicle: number;
  private tickCount = 0;
  private readonly lastFloors = new Int16Array(4);
  private lastDriftState = 0;
  private bodyClip: 'dash' | 'shake' = 'shake';
  private bodyClipStart = 0;

  constructor(options: PlaytestKartAnimatorOptions) {
    this.display = options.display;
    this.vehicle = options.vehicle;
    if (import.meta.env?.DEV && typeof window !== 'undefined')
      (window as { __mkwPlaytestDebug?: () => unknown }).__mkwPlaytestDebug = () => this.debugSnapshot();
  }

  /** What the driver and effects are doing right now, for browser probes. */
  debugSnapshot(): Record<string, unknown> {
    const { driver, effects } = this.pose;
    const st = effects.state;
    return {
      tick: st.tick, wheelie: this.signals.wheelie, trick: this.signals.trick, rearGrounded: [...st.rearGrounded],
      clip: driver.clip, frame: Math.round(driver.frame * 10) / 10, from: driver.fromClip, weight: Math.round(driver.weight * 100) / 100,
      sparkLevel: st.sparkLevel, driftSmoke: st.driftSmoke, boostKind: st.boostKind, speedLines: st.speedLines,
      road: Array.from(st.road), landing: st.landing, speed: Math.round(st.speed * 10) / 10, speedRatio: Math.round(st.speedRatio * 100) / 100,
      handleFrame: Math.round(this.pose.handleFrame * 10) / 10, floors: Array.from(this.lastFloors), drift: this.lastDriftState, pos: [this.pose.body[12], this.pose.body[13], this.pose.body[14]].map(Math.round),
    };
  }

  setClipDurations(durations: Readonly<Record<string, number>>): void {
    this.driver.setDurations(durations);
  }

  /** Back to the start-line state (a restart). */
  reset(): void {
    this.driver.reset();
    this.wheelMotion.reset();
    this.roll.fill(0);
    this.tickCount = 0;
    this.bodyClip = 'shake';
    this.bodyClipStart = 0;
    this.effectRules.reset();
    this.hasLastPosition = false;
    this.pose.valid = false;
  }

  private displayVec(out: vec3, byteOffset: number): vec3 {
    const d = this.display.display;
    const i = byteOffset >> 2;
    return vec3.set(out, d[i] ?? 0, d[i + 1] ?? 0, d[i + 2] ?? 0);
  }

  private displayFloat(byteOffset: number): number {
    return this.display.display[byteOffset >> 2] ?? 0;
  }

  tick(visual: PlaytestKartVisualState, kart: PlaytestKartState, stage: PlaytestStage): PlaytestKartPose {
    const flags = visual.flags;
    const on = (bit: number) => (flags & bit) !== 0;
    const on2 = (bit: number) => (visual.flags2 & bit) !== 0;
    const bike = on(F.bike);
    const stageIndex = stage === 'intro' ? 0 : stage === 'countdown' ? 1 : stage === 'finished' ? 3 : 2;
    const pose = this.pose;
    pose.effects = pose.effectFrames[this.tickCount % pose.effectFrames.length];
    const effectState = this.effectRules.step(visual, kart.speed, stageIndex, pose.effects.state);
    this.lastFloors.set(visual.floors);
    this.lastDriftState = visual.driftState;

    const s = this.signals;
    s.steering = visual.steering;
    s.speed = kart.speed;
    s.speedRatio = visual.speedRatio;
    s.driftDirection = visual.hopStickX;
    s.drift = on(F.drift);
    // The dash pose follows the game's BOOST | RAMP_BOOST status (zipper boosts set RampBoost in Kinoko).
    s.boost = on(F.boost) || on(F.zipperBoost);
    s.mtBoost = effectState.boostKind === PlaytestBoostKind.MiniTurbo;
    s.trick = on(F.trick);
    s.hit = on(F.action) || on2(F2.beforeRespawn);
    s.finished = stage === 'finished';
    s.bike = bike;
    s.insideDrift = on(F.insideDrift);
    s.cannon = on(F.cannon);
    s.cannonJump = bike && !CANNON_UPRIGHT_BIKES.has(this.vehicle);
    s.wheelie = on(F.wheelie);
    s.airborne = !on(F.ground);
    s.hopping = on(F.hop);
    s.accelerating = on(F.accelerate);
    s.braking = on(F.brake);
    s.stickLeft = on2(F2.stickLeft);
    s.stickRight = on2(F2.stickRight);
    s.chargingSsmt = on(F.chargingSsmt);
    s.countdown = stageIndex <= 1;
    s.blink = this.tickCount % 180 === 0;
    this.driver.step(s, pose.driver);

    // Kart body CHR0: elapsed ticks since the clip started.
    const bodyClip = pose.driver.clip === 'dash' ? 'dash' : 'shake';
    if (bodyClip !== this.bodyClip) {
      this.bodyClip = bodyClip;
      this.bodyClipStart = this.tickCount;
    }
    pose.bodyClip = bodyClip;
    pose.bodyClipFrame = this.tickCount - this.bodyClipStart;

    // Wheel roll.
    let maxSpeed = this.displayFloat(0x04);
    let minSpeed = this.displayFloat(0x08);
    if (!(maxSpeed > minSpeed)) {
      maxSpeed = 100;
      minSpeed = -20;
    }
    const wheelSpeed = this.wheelMotion.step({
      stage: stageIndex,
      speed: kart.speed,
      startCharge: visual.startBoostCharge,
      minSpeed,
      maxSpeed,
      accelerate: on(F.accelerate),
      brake: on(F.brake),
      ground: on(F.ground),
      wall: on(F.wall),
      action: on(F.action),
      ssmt: on(F.chargingSsmt),
      burnout: on(F.burnout),
      chargeStart: on(F.startCharge),
    });
    const tireCount = Math.min(4, visual.tireCount);
    for (let i = 0; i < tireCount; i++) {
      const radius = visual.tires[i * PLAYTEST_TIRE_VISUAL_FLOATS + 15];
      if (Number.isFinite(radius) && radius > 1e-4 && Number.isFinite(wheelSpeed)) {
        let r = this.roll[i] + wheelSpeed / radius;
        r -= TAU * Math.round(r / TAU);
        this.roll[i] = r;
      }
    }

    this.evaluate(visual, kart, bike, tireCount);
    this.evaluateEffects(visual, kart, bike, tireCount);
    this.tickCount++;
    pose.valid = true;
    return pose;
  }

  private evaluate(visual: PlaytestKartVisualState, kart: PlaytestKartState, bike: boolean, tireCount: number): void {
    const pose = this.pose;
    const scale = visual.scale;
    const steering = Math.min(1, Math.max(-1, visual.steering));

    // Physics pose without scale (for rigid inverses), then the drawn body.
    quat.set(scratchQuat, kart.rotation.x, kart.rotation.y, kart.rotation.z, kart.rotation.w);
    quat.normalize(scratchQuat, scratchQuat);
    const base = scratchMat;
    mat4.fromRotationTranslation(base, scratchQuat, vec3.set(scratchVec, kart.position.x, kart.position.y, kart.position.z));
    mat4.copy(pose.body, base);
    scaleColumns(pose.body, scale.x, scale.y, scale.z);
    mat4.translate(pose.seat, pose.body, vec3.set(scratchVec, 0, this.display.seatY, this.display.seatZ));

    pose.tireCount = tireCount;
    const wheelLocal: vec3[] = [];
    for (let i = 0; i < tireCount; i++) {
      const t = i * PLAYTEST_TIRE_VISUAL_FLOATS;
      const tires = visual.tires;
      const slot = tires[t + 18] | 0;
      const front = (tires[t + 17] | 0) === 0;
      const tire = pose.tires[i];
      pose.tireSlots[i] = slot;

      mat4FromRowMajor34(tire, tires, t);
      // Karts steer the front wheels visually (+-15 degrees at full lock).
      if (!bike && front) mat4.rotateY(tire, tire, -15 * DEG * steering);
      tire[12] = tires[t + 12];
      tire[13] = tires[t + 13];
      tire[14] = tires[t + 14];
      const position = vec3.set(scratchVec, tires[t + 12], tires[t + 13], tires[t + 14]);
      const local = inverseRigidPoint(vec3.create(), base, position);
      local[0] /= Math.max(0.001, scale.x);
      local[1] /= Math.max(0.001, scale.y);
      local[2] /= Math.max(0.001, scale.z);
      wheelLocal.push(local);

      if (bike && i === 0) mat4.copy(scratchMat2, tire); // the front axle frame, for f_sus
      mat4.rotateX(tire, tire, this.roll[i]);
      const meshScale = !bike && !front ? this.displayVec(scratchScale, 0x3c) : vec3.set(scratchScale, 1, 1, 1);
      if (!(meshScale[0] > 0 && meshScale[1] > 0 && meshScale[2] > 0)) vec3.set(meshScale, 1, 1, 1);
      const restRadius = tires[t + 16];
      const compression = restRadius > 0 ? tires[t + 15] / restRadius : 1;
      scaleColumns(tire, scale.x * meshScale[0] * compression, scale.y * meshScale[1] * compression, scale.z * meshScale[2] * compression);
    }

    pose.parts.clear();
    if (bike) {
      composeLocal(pose.handleBase, this.displayVec(scratchVec, 0x0c), vec3.scale(scratchRot, this.displayVec(scratchRot, 0x18), DEG));
      mat4.mul(pose.handleBase, pose.body, pose.handleBase);
      if (tireCount > 0) {
        mat4FromRowMajor34(pose.handle, visual.tires, 0);
        scaleColumns(pose.handle, scale.x, scale.y, scale.z);
      } else mat4.copy(pose.handle, pose.handleBase);
      // How far the bars are actually turned, in degrees, mapped onto the 30-frame handle_drive sweep.
      const bx = pose.handleBase, h = pose.handle;
      const baseXDotZ = bx[0] * h[8] + bx[1] * h[9] + bx[2] * h[10];
      const baseZDotZ = bx[8] * h[8] + bx[9] * h[9] + bx[10] * h[10];
      const turn = Math.atan2(baseXDotZ, baseZDotZ) / DEG;
      pose.handleFrame = Math.min(29, Math.max(0, 15 + (Number.isFinite(turn) ? turn : 0)));
      this.setPart('handle', pose.handle);
      if (tireCount >= 2) {
        // Lower fork follows the suspended front axle.
        this.setPart('f_sus', scratchMat2);
        const pivot = this.displayVec(vec3.create(), 0x24);
        const delta = vec3.sub(scratchVec2, wheelLocal[1], pivot);
        const swing = composeLocal(mat4.create(), pivot, [Math.atan2(delta[1], -delta[2]), 0, 0]);
        this.setPart('swingarm', mat4.mul(swing, pose.body, swing));
        // Rear shock: authored pointing down -Y, stretched by an inverse rest length.
        const top = this.displayVec(vec3.create(), 0x3c);
        const shock = vec3.sub(scratchVec2, wheelLocal[1], top);
        const multiplier = this.displayFloat(0x54);
        const stretch = multiplier > 0 ? vec3.length(shock) * multiplier : 1;
        const rear = composeLocal(mat4.create(), top, [Math.atan2(-shock[2], -shock[1]), 0, 0], [1, stretch, 1]);
        this.setPart('r_sus', mat4.mul(rear, pose.body, rear));
      }
    } else {
      mat4.copy(pose.handle, pose.body);
      mat4.copy(pose.handleBase, pose.body);
      pose.handleFrame = Math.min(29, Math.max(0, 15 - 15 * steering));
      const sharedArm = SHARED_ARM_VEHICLES.has(this.vehicle);
      const sharedShock = SHARED_SHOCK_VEHICLES.has(this.vehicle);
      for (let i = 0; i < tireCount; i++) {
        const slot = pose.tireSlots[i];
        const front = slot < 2;
        const reflected = (slot & 1) !== 0;
        const pivot = this.displayVec(vec3.create(), front ? 0x48 : 0x60);
        const rotation = front ? this.displayVec(vec3.create(), 0x54) : vec3.fromValues(this.displayFloat(0x6c), 0, 0);
        if (reflected) {
          pivot[0] = -pivot[0];
          rotation[2] = -rotation[2];
        }
        const delta = vec3.sub(scratchVec2, wheelLocal[i], pivot);
        const travel = Math.atan2(delta[1], Math.abs(delta[0]));
        vec3.scale(rotation, rotation, DEG);
        rotation[2] += reflected ? -travel : travel;
        const arm = composeLocal(mat4.create(), pivot, rotation);
        mat4.mul(arm, pose.body, arm);
        if (sharedArm) {
          // One right-hand arm mesh, mirrored onto the left wheels.
          const mirrored = mat4.clone(arm);
          if (!reflected) scaleColumns(mirrored, -1, 1, 1);
          this.setPart('arm_fr', mirrored, true);
        } else this.setPart(KART_ARM_NAMES[slot], arm);

        // Shock absorber: the file stores the right-hand top anchor and the bottom X offset.
        const top = this.displayVec(vec3.create(), front ? 0xa8 : 0xbc);
        const bottomOffset = this.displayFloat(front ? 0xb4 : 0xc8);
        const inverseLength = this.displayFloat(front ? 0xb8 : 0xcc);
        if (!reflected) top[0] = -top[0];
        const bottom = vec3.copy(vec3.create(), wheelLocal[i]);
        bottom[0] += reflected ? bottomOffset : -bottomOffset;
        const shock = vec3.sub(bottom, bottom, top);
        const zAngle = Math.atan2(shock[0], -shock[1]);
        const xAngle = Math.atan2(-shock[2], Math.hypot(shock[0], shock[1]));
        const sus = composeLocal(mat4.create(), top, [xAngle, 0, zAngle], [1, inverseLength > 0 ? vec3.length(shock) * inverseLength : 1, 1]);
        mat4.mul(sus, pose.body, sus);
        if (!reflected) scaleColumns(sus, -1, 1, 1);
        if (sharedShock || slot === 1) this.setPart('sus_fr', sus, sharedShock);
      }
    }
  }

  private setPart(name: string, matrix: mat4, append = false): void {
    const list = this.pose.parts.get(name);
    if (list && append) list.push(mat4.clone(matrix));
    else this.pose.parts.set(name, [mat4.clone(matrix)]);
  }

  private evaluateEffects(visual: PlaytestKartVisualState, kart: PlaytestKartState, bike: boolean, tireCount: number): void {
    const effects = this.pose.effects;
    const body = this.pose.body;
    vec3.normalize(effects.up, vec3.set(effects.up, body[4], body[5], body[6]));
    vec3.normalize(effects.back, vec3.set(effects.back, -body[8], -body[9], -body[10]));
    vec3.set(scratchVec, kart.position.x, kart.position.y, kart.position.z);
    if (this.hasLastPosition) vec3.sub(effects.velocity, scratchVec, this.lastPosition);
    else vec3.set(effects.velocity, 0, 0, 0);
    vec3.copy(this.lastPosition, scratchVec);
    this.hasLastPosition = true;

    // Tire contact points: the tire centre pushed down by its effective radius.
    let rear = 0;
    for (let i = 0; i < tireCount; i++) {
      const t = i * PLAYTEST_TIRE_VISUAL_FLOATS;
      const radius = visual.tires[t + 15] * visual.scale.y;
      const p = effects.tirePoints[i];
      vec3.set(p, visual.tires[t + 12], visual.tires[t + 13], visual.tires[t + 14]);
      vec3.scaleAndAdd(p, p, effects.up, -radius);
      // Sparks leave from the back of the tire, where the chase camera can see them.
      if ((visual.tires[t + 17] | 0) !== 0 && rear < 2) vec3.scaleAndAdd(effects.sparkPoints[rear++], p, effects.back, radius * 0.9);
    }
    effects.tirePointCount = tireCount;
    effects.sparkPointCount = rear;

    // Exhaust pipes from the parts display row (x, y, z, pitch, yaw; NaN marks no second pipe),
    // mirrored to both sides when off the centre line.
    const d = this.display.display;
    const first = bike ? 23 : 63;
    let exhaustCount = 0;
    const pipes = Number.isNaN(d[first + 5]) ? 1 : 2;
    for (let p = 0; p < pipes && exhaustCount < 4; p++) {
      const o = first + (p === 0 ? 0 : 6);
      const x = d[o] ?? 0, y = d[o + 1] ?? 0, z = d[o + 2] ?? 0, pitch = d[o + 3] ?? 0, yaw = d[o + 4] ?? 0;
      if (![x, y, z, pitch, yaw].every(Number.isFinite) || (x === 0 && y === 0 && z === 0)) continue;
      const sides = Math.abs(x) > 1e-3 ? [1, -1] : [1];
      for (const side of sides) {
        if (exhaustCount >= 4) break;
        const frame = effects.exhausts[exhaustCount++];
        mat4.fromTranslation(frame, vec3.set(scratchVec, x * side, y, z));
        mat4.rotateY(frame, frame, yaw * side * DEG);
        mat4.rotateX(frame, frame, pitch * DEG);
        mat4.mul(frame, body, frame);
      }
    }
    effects.exhaustCount = exhaustCount;
  }
}
