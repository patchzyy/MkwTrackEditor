// Playtest runtime contract.
//
// The playtest feature runs Mario Kart Wii's physics in the browser using Kinoko
// (https://github.com/vabold/Kinoko, MIT) compiled to WebAssembly. This file is the boundary
// between the two halves of the feature:
//
//   - `src/lib/playtest/kinokoRuntime.ts` implements `PlaytestRuntime` on top of the WASM module.
//   - `src/ui/playtest/` and the viewport consume `PlaytestRuntime` and never touch WASM directly.
//
// All positions are in game units (the same units as KMP / KCL). The viewport applies its own
// 0.1 scene scale. Rotations are unit quaternions in Kinoko's convention (`EGG::Quatf`, x/y/z/w).
// The simulation steps at a fixed 60 Hz; one `step()` is one game frame.

import type { FloorProbe } from '../routeMotion/floor';
import type { Basis } from '../routeMotion/objects';
import type { V3 } from '../routeMotion/rail';

export interface PlaytestObjectPose {
  pos: V3;
  basis: Basis;
  scale: V3;
  state: number;
  frame: number;
}

export type PlaytestTrick = 'none' | 'up' | 'down' | 'left' | 'right';

/**
 * Controller state for one frame. Mirrors Kinoko's `RaceInputState`.
 *
 * `brake` and `drift` are two *logical* buttons, but the game only has one physical one: the
 * hop/drift button is the brake button. `RaceInputState` bit 0x2 means "Braking/Drifting" and bit
 * 0x8 is set on top of it when the button went down while accelerating (see
 * `KPadGhostFaceButtonsStream` in `vendor/Kinoko/source/game/system/KPadController.hh`). The
 * runtime's `packPlaytestButtons` therefore sets 0x2 for `brake` **or** `drift`, which is what
 * makes a hop button brake at a standstill and charge the stand-still mini-turbo
 * (`KartMove::calcSsmtStart` needs the `Accelerate` and `Brake` status bits together).
 */
export interface PlaytestInput {
  accelerate: boolean;
  /** Brake / reverse button. Also raised implicitly by `drift`; accelerate wins while moving. */
  brake: boolean;
  item: boolean;
  /** One-shot refill request for the next step, sent once per press. */
  refillMushrooms?: boolean;
  /**
   * Hop / drift button (R on GameCube, B on Wii Remote). Implies `brake`: holding it without
   * accelerating brakes, and accelerate + hop at a standstill charges a stand-still mini-turbo.
   */
  drift: boolean;
  /** -1..1. The runtime quantizes to the 15 stick positions the game accepts ((n - 7) / 7). */
  stickX: number;
  /** -1..1, up is positive. */
  stickY: number;
  /** D-pad flick: tricks on ramps, wheelie on bikes (`up`). */
  trick: PlaytestTrick;
}

export const NEUTRAL_PLAYTEST_INPUT: Readonly<PlaytestInput> = Object.freeze({
  accelerate: false,
  brake: false,
  item: false,
  refillMushrooms: false,
  drift: false,
  stickX: 0,
  stickY: 0,
  trick: 'none',
});

export interface PlaytestVec3 {
  x: number;
  y: number;
  z: number;
}

export interface PlaytestQuat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export type PlaytestMiniTurboKind = 'none' | 'standstill' | 'drift';

/**
 * Mini-turbo charge, so the HUD can show what the game shows with sparks. A stand-still
 * mini-turbo charges while accelerate and brake are held at a standstill and fires when brake is
 * released; a drift mini-turbo charges while drifting and fires when the drift ends.
 */
export interface PlaytestMiniTurbo {
  kind: PlaytestMiniTurboKind;
  /** 0 while charging, 1 once a mini-turbo is ready (blue), 2 once a super mini-turbo is ready (orange). */
  level: 0 | 1 | 2;
  /** 0..1 progress towards the next level; 1 once fully charged. */
  charge: number;
}

/** Pose and motion of the player kart after the most recent `step()`. */
export interface PlaytestKartState {
  gravityUp?: PlaytestVec3;
  position: PlaytestVec3;
  /** Full body rotation (`KartObjectProxy::fullRot()`), including lean/tilt. */
  rotation: PlaytestQuat;
  /** Body rotation without the visual tilt (`KartObjectProxy::mainRot()`). */
  mainRotation: PlaytestQuat;
  /** Scalar speed in game units per frame (`KartObjectProxy::speed()`). */
  speed: number;
  /** World-space velocity (`KartObjectProxy::velocity()`). */
  velocity: PlaytestVec3;
  /** Per-wheel contact positions, 2 for bikes and 4 for karts. */
  wheelPositions: PlaytestVec3[];
  /** Whether the kart is airborne this frame. */
  airborne: boolean;
  /** Whether a drift is currently held. */
  drifting: boolean;
  /** Whether any boost (mini-turbo, mushroom, trick, ...) is active. */
  boosting: boolean;
  /** Mini-turbo being charged, if any. */
  miniTurbo: PlaytestMiniTurbo;
  /** Mushrooms left in the item slot. Time trials start with three; 0 once they are used up. */
  mushrooms: number;
  item?: { id: number; count: number; activeId: number; frames: number };
  hazards?: { id: number; position: PlaytestVec3; velocity: PlaytestVec3; life: number; exploding: boolean }[];
}

export type PlaytestStage = 'intro' | 'countdown' | 'race' | 'finished';

export interface PlaytestRaceState {
  stage: PlaytestStage;
  /** Frames simulated since `loadCourse()` / `restart()`. */
  frame: number;
  /** Race timer in milliseconds; 0 until the countdown ends. */
  timeMs: number;
  /** 1-based lap the player is on. */
  lap: number;
  /** Laps needed to finish (from the KMP STGI section). */
  maxLap: number;
  /** 0..1 progress through the current lap, from checkpoint interpolation. */
  lapCompletion: number;
  /** Current KMP checkpoint index. */
  checkpointId: number;
  /** Respawn point the player would be sent to if they fell off now. */
  respawnId: number;
  /** Lap split times in milliseconds, one per completed lap. */
  lapSplitsMs: number[];
}

/** Camera pose computed by Kinoko's own chase camera (`Render::KartCamera`), when available. */
export interface PlaytestCameraState {
  up?: PlaytestVec3;
  position: PlaytestVec3;
  target: PlaytestVec3;
  /** Vertical field of view in degrees. */
  fovY: number;
}

/**
 * Status bits in {@link PlaytestKartVisualState.flags}. Values match `KINOKO_VIS_*` in
 * `native/kinoko-shim/kinoko_shim.h`.
 */
export const PLAYTEST_VISUAL_FLAGS = {
  accelerate: 1 << 0,
  brake: 1 << 1,
  /** Any part of the vehicle touches floor collision. */
  ground: 1 << 2,
  /** Manual or automatic drift (not the hop that starts it). */
  drift: 1 << 3,
  hop: 1 << 4,
  /** Mini-turbo / trick / start boost. */
  boost: 1 << 5,
  mushroom: 1 << 6,
  /** Ramp trick or half-pipe trick in progress. */
  trick: 1 << 7,
  overZipper: 1 << 8,
  wheelie: 1 << 9,
  /** Spin-outs and other hit reactions. */
  action: 1 << 10,
  burnout: 1 << 11,
  chargingSsmt: 1 << 12,
  /** Accelerate held during the countdown. */
  startCharge: 1 << 13,
  wall: 1 << 14,
  cannon: 1 << 15,
  respawn: 1 << 16,
  bike: 1 << 17,
  insideDrift: 1 << 18,
  handleRelativeBike: 1 << 19,
  zipperBoost: 1 << 20,
} as const;

/**
 * Status bits in {@link PlaytestKartVisualState.flags2}. Values match `KINOKO_VIS2_*` in
 * `native/kinoko-shim/kinoko_shim.h`.
 */
export const PLAYTEST_VISUAL_FLAGS2 = {
  stickLeft: 1 << 0,
  stickRight: 1 << 1,
  /** First frame back on the ground after being airborne. */
  groundStart: 1 << 2,
  /** Airborne for more than 20 frames (a real jump, not a bump). */
  airtimeOver20: 1 << 3,
  /** Slowed down by off-road this frame. */
  offroad: 1 << 4,
  jumpPad: 1 << 5,
  /** Fell out of bounds; the respawn is about to start. */
  beforeRespawn: 1 << 6,
  allWheels: 1 << 7,
} as const;

/** No floor under a tire in {@link PlaytestKartVisualState.floors}. */
export const PLAYTEST_NO_FLOOR = -1;

/** Floats per tire in {@link PlaytestKartVisualState.tires}. */
export const PLAYTEST_TIRE_VISUAL_FLOATS = 20;

/**
 * Presentation-only state for the animated driver and kart model, read once per simulated frame.
 * Nothing here feeds back into physics.
 */
export interface PlaytestKartVisualState {
  /** Smoothed steering, -1..1, positive right (the game's driver/handle steering envelope). */
  steering: number;
  /** Drift side: +1 left, -1 right, 0 neutral. */
  hopStickX: number;
  /** 0 not drifting, 1 charging a mini-turbo, 2 mini-turbo ready (blue), 3 super mini-turbo ready (orange). */
  driftState: number;
  /** {@link PLAYTEST_VISUAL_FLAGS} bits. */
  flags: number;
  /** 2 for bikes, 3 for the three-wheeled chassis, 4 for karts. */
  tireCount: number;
  /** Kart scale; (1, 1, 1) unless shrunk or crushed. */
  scale: PlaytestVec3;
  /** Start boost charge during the countdown, 0..1. */
  startBoostCharge: number;
  /** {@link PLAYTEST_VISUAL_FLAGS2} bits. */
  flags2: number;
  /** Speed over the vehicle's base speed, capped to 0..1 (`KartMove::speedRatioCapped`). */
  speedRatio: number;
  /** Frames since the kart left the ground. */
  airtime: number;
  /** Raw mini-turbo and super mini-turbo charge, in frames (`KartMove::mtCharge` / `smtCharge`). */
  mtCharge: number;
  smtCharge: number;
  /**
   * Floor each tire touches: KCL attribute type (low 5 bits) | variant << 5, or
   * {@link PLAYTEST_NO_FLOOR}. Index = tire index, like {@link tires}.
   */
  floors: Int16Array;
  /**
   * {@link PLAYTEST_TIRE_VISUAL_FLOATS} floats per tire, four tires. Per tire: `[0..11]` the
   * tire's frame (`KartBody::wheelMatrix`) as a row-major 3x4 matrix, `[12..14]` the tire centre
   * after suspension travel, `[15]` effective radius, `[16]` rest radius, `[17]` BSP wheel index
   * (0 front), `[18]` model slot (bikes 0 front / 1 rear; karts 0 FL, 1 FR, 2 RL, 3 RR), `[19]`
   * suspension travel. Positions are in game units.
   */
  tires: Float32Array;
}

export function createPlaytestKartVisualState(): PlaytestKartVisualState {
  return {
    steering: 0,
    hopStickX: 0,
    driftState: 0,
    flags: 0,
    tireCount: 0,
    scale: { x: 1, y: 1, z: 1 },
    startBoostCharge: 0,
    flags2: 0,
    speedRatio: 0,
    airtime: 0,
    mtCharge: 0,
    smtCharge: 0,
    floors: new Int16Array([-1, -1, -1, -1]),
    tires: new Float32Array(4 * PLAYTEST_TIRE_VISUAL_FLOATS),
  };
}

/** Numeric values match Kinoko's `Vehicle` enum in `include/Common.hh`. */
export const PLAYTEST_VEHICLES = {
  Standard_Kart_S: 0,
  Standard_Kart_M: 1,
  Standard_Kart_L: 2,
  Baby_Booster: 3,
  Classic_Dragster: 4,
  Offroader: 5,
  Mini_Beast: 6,
  Wild_Wing: 7,
  Flame_Flyer: 8,
  Cheep_Charger: 9,
  Super_Blooper: 10,
  Piranha_Prowler: 11,
  Tiny_Titan: 12,
  Daytripper: 13,
  Jetsetter: 14,
  Blue_Falcon: 15,
  Sprinter: 16,
  Honeycoupe: 17,
  Standard_Bike_S: 18,
  Standard_Bike_M: 19,
  Standard_Bike_L: 20,
  Bullet_Bike: 21,
  Mach_Bike: 22,
  Flame_Runner: 23,
  Bit_Bike: 24,
  Sugarscoot: 25,
  Wario_Bike: 26,
  Quacker: 27,
  Zip_Zip: 28,
  Shooting_Star: 29,
  Magikruiser: 30,
  Sneakster: 31,
  Spear: 32,
  Jet_Bubble: 33,
  Dolphin_Dasher: 34,
  Phantom: 35,
} as const;

export type PlaytestVehicle = (typeof PLAYTEST_VEHICLES)[keyof typeof PLAYTEST_VEHICLES];

/** Numeric values match Kinoko's `Character` enum in `include/Common.hh` (non-Mii subset). */
export const PLAYTEST_CHARACTERS = {
  Mario: 0,
  Baby_Peach: 1,
  Waluigi: 2,
  Bowser: 3,
  Baby_Daisy: 4,
  Dry_Bones: 5,
  Baby_Mario: 6,
  Luigi: 7,
  Toad: 8,
  Donkey_Kong: 9,
  Yoshi: 10,
  Wario: 11,
  Baby_Luigi: 12,
  Toadette: 13,
  Koopa_Troopa: 14,
  Daisy: 15,
  Peach: 16,
  Birdo: 17,
  Diddy_Kong: 18,
  King_Boo: 19,
  Bowser_Jr: 20,
  Dry_Bowser: 21,
  Funky_Kong: 22,
  Rosalina: 23,
} as const;

export type PlaytestCharacter = (typeof PLAYTEST_CHARACTERS)[keyof typeof PLAYTEST_CHARACTERS];

/** Is this vehicle a bike (two wheels, can wheelie) rather than a kart? */
export function isPlaytestBike(vehicle: number): boolean {
  return vehicle >= PLAYTEST_VEHICLES.Standard_Bike_S;
}

export interface PlaytestCourseOptions {
  retroRewind?: boolean;
  startAt?: PlaytestVec3 & { yaw: number };
  character: PlaytestCharacter;
  vehicle: PlaytestVehicle;
  /** Automatic drift (no hop; drifts by steering). */
  driftIsAuto: boolean;
  /** Keep the item slot topped up with mushrooms, so the item button always boosts. */
  infiniteMushrooms: boolean;
}

export const DEFAULT_PLAYTEST_COURSE_OPTIONS: Readonly<PlaytestCourseOptions> = Object.freeze({
  character: PLAYTEST_CHARACTERS.Funky_Kong,
  vehicle: PLAYTEST_VEHICLES.Flame_Runner,
  driftIsAuto: false,
  infiniteMushrooms: false,
});

/**
 * A live physics session for one course. Create it with `createKinokoRuntime()`; call
 * `loadCourse()` before anything else. All methods are synchronous and run on the calling thread.
 */
export interface PlaytestRuntime {
  /** Includes drivable objects at their current simulation poses. */
  readonly probeFloor?: FloorProbe;
  readonly readObjectPose?: (index: number, id: number, part?: number) => PlaytestObjectPose | null;
  readonly collectItemBox?: (setting: number) => void;
  readonly objectActive?: (index: number) => boolean;
  /**
   * Loads a course archive (a `.szs`, Yaz0-compressed or with an uncompressed Yaz0 wrapper) and
   * starts a race with a single local player. Throws `PlaytestError` if the archive cannot be
   * simulated (missing `course.kmp` / `course.kcl`, no start position, ...).
   */
  loadCourse(courseArchive: Uint8Array, options: PlaytestCourseOptions): void;
  /** Sets the controller state used by subsequent `step()` calls. */
  setInput(input: PlaytestInput): void;
  /** Simulates one 60 Hz frame. */
  step(): void;
  /** Reads the player kart pose after the last `step()`. Reuses `out` when provided. */
  readKartState(out?: PlaytestKartState): PlaytestKartState;
  readRaceState(out?: PlaytestRaceState): PlaytestRaceState;
  /** Kinoko's chase camera for this frame, or `null` if the build does not expose it. */
  readCameraState(out?: PlaytestCameraState): PlaytestCameraState | null;
  /** Presentation state for the animated kart model after the last `step()`. Reuses `out`. */
  readKartVisualState(out?: PlaytestKartVisualState): PlaytestKartVisualState;
  /** Restarts the current course from the start line with the same options. */
  restart(): void;
  /** Tears down the session. The runtime cannot be used afterwards. */
  dispose(): void;
  /** True once `dispose()` has been called or the WASM module has trapped. */
  readonly disposed: boolean;
}

export class PlaytestError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PlaytestError';
  }
}

export interface CreatePlaytestRuntimeOptions {
  /** Decoded or Yaz0-compressed `Race/Common.szs` bytes (kart/driver parameters and hitboxes). */
  commonArchive: Uint8Array;
  /**
   * Pre-fetched WASM binary. When omitted the runtime resolves the `.wasm` asset itself via
   * Vite's `?url` import, which is what the browser path uses.
   */
  wasmBinary?: ArrayBuffer | Uint8Array;
  /** Receives Kinoko's log output (WARN / PANIC lines). Defaults to `console.warn`. */
  onLog?: (line: string) => void;
}

export type PlaytestRuntimeFactory = (options: CreatePlaytestRuntimeOptions) => Promise<PlaytestRuntime>;
