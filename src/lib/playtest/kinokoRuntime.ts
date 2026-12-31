/**
 * `PlaytestRuntime` on top of Kinoko compiled to WebAssembly.
 *
 * Kinoko (https://github.com/vabold/Kinoko, MIT) is a C++ reimplementation of Mario Kart Wii's
 * physics engine. `vendor/Kinoko` holds the sources, `native/kinoko-shim` the C API this file
 * talks to, and `scripts/build-kinoko.mjs` builds both into `./wasm/kinoko.{mjs,wasm}`.
 * See `docs/PLAYTEST.md` for the rebuild instructions and the known limitations.
 *
 * One runtime owns one WASM module instance. `dispose()` drops it; the instance is not reused.
 */

import createKinokoModule, { type KinokoModule, type KinokoPtr } from './wasm/kinoko.mjs';
import kinokoWasmUrl from './wasm/kinoko.wasm?url';
import { encodeYaz0Uncompressed } from '../yaz0';
import { FLOOR, type FloorProbe } from '../routeMotion/floor';
import {
  PlaytestError,
  type CreatePlaytestRuntimeOptions,
  type PlaytestCameraState,
  type PlaytestCourseOptions,
  type PlaytestInput,
  type PlaytestKartState,
  type PlaytestObjectPose,
  type PlaytestKartVisualState,
  type PlaytestQuat,
  type PlaytestRaceState,
  type PlaytestRuntime,
  type PlaytestRuntimeFactory,
  type PlaytestStage,
  type PlaytestTrick,
  type PlaytestVec3,
  type PlaytestMiniTurbo,
  createPlaytestKartVisualState,
  PLAYTEST_TIRE_VISUAL_FLOATS,
} from './types';

// Buffer layouts; keep in step with native/kinoko-shim/kinoko_shim.h.
const KART_STATE_FLOATS = 42 + 16 * 9;

/**
 * Decodes the shim's mini-turbo kind (`kinoko_shim.h`, kart floats `[31]`) and charge (`[32]`):
 * 0 none, 1 stand-still charging, 2 stand-still charged, 3 drift MT charging, 4 drift MT charged
 * (blue), 5 drift super MT charged (orange).
 */
export function readMiniTurbo(kind: number, charge: number, out: PlaytestMiniTurbo): PlaytestMiniTurbo {
  const clamped = Number.isFinite(charge) ? Math.min(1, Math.max(0, charge)) : 0;
  switch (kind) {
    case 1:
      out.kind = 'standstill';
      out.level = 0;
      out.charge = clamped;
      break;
    case 2:
      out.kind = 'standstill';
      out.level = 1;
      out.charge = 1;
      break;
    case 3:
      out.kind = 'drift';
      out.level = 0;
      out.charge = clamped;
      break;
    case 4:
      out.kind = 'drift';
      out.level = 1;
      out.charge = clamped;
      break;
    case 5:
      out.kind = 'drift';
      out.level = 2;
      out.charge = 1;
      break;
    default:
      out.kind = 'none';
      out.level = 0;
      out.charge = 0;
      break;
  }
  return out;
}
const RACE_STATE_INTS = 8;
const RACE_STATE_FLOATS = 12;
const CAMERA_STATE_FLOATS = 10;
const KART_VISUAL_FLOATS = 104;
const KART_VISUAL_FLOORS_OFFSET = 96;
const KART_VISUAL_TIRES_OFFSET = 16;

const COMMON_ARCHIVE_PATH = 'Race/Common.szs';
/** Kinoko keys courses by slot; the shim always loads whatever is registered here. */
const COURSE_ARCHIVE_PATH = 'Race/Course/beginner_course.szs';

const STATUS_MESSAGES: Record<number, string> = {
  1: 'a course is already loaded',
  2: 'the course or common archive was not registered',
  3: 'the engine heap could not be allocated',
  4: 'no course is loaded',
  5: 'invalid argument',
};

const TRICK_CODES: Record<PlaytestTrick, number> = {
  none: 0,
  up: 1,
  down: 2,
  left: 3,
  right: 4,
};

/** How many log lines to keep for attaching to a `PlaytestError`. */
const LOG_HISTORY = 32;

/** Button bits of Kinoko's `RaceInputState` (`KPadController.hh`). */
export const PLAYTEST_BUTTON_ACCELERATE = 0x1;
/** "Braking/Drifting": the physical button that both brakes and hops. */
export const PLAYTEST_BUTTON_BRAKE = 0x2;
export const PLAYTEST_BUTTON_ITEM = 0x4;
/** "Set if braking/drifting pressed after pressing accelerating", i.e. hop/drift. */
export const PLAYTEST_BUTTON_DRIFT = 0x8;
// the shim handles refill before passing the four game buttons to kinoko.
const PLAYTEST_BUTTON_REFILL = 0x10;

/**
 * Packs a {@link PlaytestInput} into the shim's button mask.
 *
 * On a real controller the hop/drift button *is* the brake button: the game sees one button and
 * sets bit 0x2 for it, then additionally sets bit 0x8 when it was pressed while accelerating
 * (`KPadGhostFaceButtonsStream`, `KPadController.hh`). So a held hop button must set 0x2 as well
 * as 0x8, otherwise it can neither brake nor charge a stand-still mini-turbo — `calcSsmtStart`
 * requires both the `Accelerate` and the `Brake` status bits. While the kart is moving the
 * accelerate bit wins, so the extra brake bit costs nothing during a drift.
 */
export function packPlaytestButtons(input: PlaytestInput): number {
  return (
    (input.accelerate ? PLAYTEST_BUTTON_ACCELERATE : 0) |
    (input.brake || input.drift ? PLAYTEST_BUTTON_BRAKE : 0) |
    (input.item ? PLAYTEST_BUTTON_ITEM : 0) |
    (input.drift ? PLAYTEST_BUTTON_DRIFT : 0) |
    (input.refillMushrooms ? PLAYTEST_BUTTON_REFILL : 0)
  );
}

function vec3(): PlaytestVec3 {
  return { x: 0, y: 0, z: 0 };
}

function quat(): PlaytestQuat {
  return { x: 0, y: 0, z: 0, w: 1 };
}

function readVec(source: Float32Array, offset: number, out: PlaytestVec3): PlaytestVec3 {
  out.x = source[offset];
  out.y = source[offset + 1];
  out.z = source[offset + 2];
  return out;
}

function readQuat(source: Float32Array, offset: number, out: PlaytestQuat): PlaytestQuat {
  out.x = source[offset];
  out.y = source[offset + 1];
  out.z = source[offset + 2];
  out.w = source[offset + 3];
  return out;
}

/**
 * Mario Kart Wii only accepts 15 stick positions per axis, `(n - 7) / 7` for n in 0..14. Anything
 * else fails `RaceInputState::isValid()` and the input is rejected outright, so quantize here.
 */
function quantizeStick(value: number): number {
  if (!Number.isFinite(value)) return 7;
  const raw = Math.round(value * 7) + 7;
  return raw < 0 ? 0 : raw > 14 ? 14 : raw;
}

function stageFromKinoko(stage: number): PlaytestStage {
  switch (stage) {
    case 0:
      return 'intro';
    case 1:
      return 'countdown';
    case 2:
      return 'race';
    default:
      // FinishLocal (3) and FinishGlobal (4) both mean "the player's race is over".
      return 'finished';
  }
}

function isYaz0(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 0x10 &&
    bytes[0] === 0x59 /* Y */ &&
    bytes[1] === 0x61 /* a */ &&
    bytes[2] === 0x7a /* z */
  );
}

function isU8(bytes: Uint8Array): boolean {
  return bytes.length >= 0x20 && bytes[0] === 0x55 && bytes[1] === 0xaa && bytes[2] === 0x38 && bytes[3] === 0x2d;
}

/**
 * Kinoko only mounts Yaz0-wrapped archives. The editor's export path can hand us a bare U8
 * archive (`exportTrack(..., { compress: false })`), so give it the cheap uncompressed wrapper
 * instead of making every caller remember to.
 */
function asYaz0Archive(bytes: Uint8Array): Uint8Array | null {
  if (isYaz0(bytes)) return bytes;
  if (isU8(bytes)) return encodeYaz0Uncompressed(bytes);
  return null;
}

class KinokoRuntime implements PlaytestRuntime {
  #module: KinokoModule | null;
  #onLog: (line: string) => void;
  #log: string[];
  #commonArchive: Uint8Array;

  #kartPtr: KinokoPtr = 0;
  #raceIntsPtr: KinokoPtr = 0;
  #raceFloatsPtr: KinokoPtr = 0;
  #cameraPtr: KinokoPtr = 0;
  #floorPtr: KinokoPtr = 0;
  #objectPtr: KinokoPtr = 0;
  #visualPtr: KinokoPtr = 0;

  #loaded = false;
  #disposed = false;

  constructor(
    module: KinokoModule,
    commonArchive: Uint8Array,
    log: string[],
    onLog: (line: string) => void,
  ) {
    this.#module = module;
    this.#commonArchive = commonArchive;
    this.#log = log;
    this.#onLog = onLog;

    this.#kartPtr = module._malloc(KART_STATE_FLOATS * 4);
    this.#raceIntsPtr = module._malloc(RACE_STATE_INTS * 4);
    this.#raceFloatsPtr = module._malloc(RACE_STATE_FLOATS * 4);
    this.#cameraPtr = module._malloc(CAMERA_STATE_FLOATS * 4);
    this.#floorPtr = module._malloc(6 * 4);
    this.#objectPtr = module._malloc(17 * 4);
    this.#visualPtr = module._malloc(KART_VISUAL_FLOATS * 4);
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  /**
   * Runs `fn` against the module. Any trap (Kinoko's `PANIC`/`ASSERT` call `abort()`, which
   * Emscripten turns into a `WebAssembly.RuntimeError`) leaves the instance unusable, so the
   * runtime marks itself disposed and rethrows as a `PlaytestError` with the tail of the log.
   */
  #guard<T>(what: string, fn: (module: KinokoModule) => T): T {
    const module = this.#module;
    if (!module || this.#disposed) {
      throw new PlaytestError(`Playtest runtime has been disposed (while trying to ${what}).`);
    }

    try {
      return fn(module);
    } catch (cause) {
      // A PlaytestError is our own doing (a bad argument, say) and left the module intact.
      if (cause instanceof PlaytestError) throw cause;
      this.#disposed = true;
      this.#module = null;
      const tail = this.#log.slice(-8).join('\n');
      throw new PlaytestError(
        `Kinoko trapped while trying to ${what}.${tail ? `\n${tail}` : ''}`,
        { cause },
      );
    }
  }

  #fail(what: string, message: string): never {
    const tail = this.#log.slice(-8).join('\n');
    throw new PlaytestError(`Could not ${what}: ${message}.${tail ? `\n${tail}` : ''}`);
  }

  /** Copies `bytes` into the module and registers them under `path`. */
  #provideFile(module: KinokoModule, path: string, bytes: Uint8Array): void {
    const pathBytes = new TextEncoder().encode(`${path}\0`);
    const pathPtr = module._malloc(pathBytes.length);
    const dataPtr = module._malloc(Math.max(bytes.length, 1));
    try {
      module.HEAPU8.set(pathBytes, pathPtr);
      module.HEAPU8.set(bytes, dataPtr);
      const status = module._kinoko_provide_file(pathPtr, dataPtr, bytes.length);
      if (status !== 0) {
        this.#fail(`register ${path}`, STATUS_MESSAGES[status] ?? `status ${status}`);
      }
    } finally {
      module._free(dataPtr);
      module._free(pathPtr);
    }
  }

  loadCourse(courseArchive: Uint8Array, options: PlaytestCourseOptions): void {
    if (this.#disposed) {
      throw new PlaytestError('Playtest runtime has been disposed.');
    }

    const courseSzs = asYaz0Archive(courseArchive);
    if (!courseSzs) {
      this.#fail(
        'load the course',
        'the archive is neither a Yaz0 .szs nor a U8 archive (bad magic)',
      );
    }

    const commonArchive = asYaz0Archive(this.#commonArchive);
    if (!commonArchive) {
      this.#fail('load the course', 'Race/Common.szs is neither a Yaz0 .szs nor a U8 archive');
    }

    const status = this.#guard('load the course', (module) => {
      this.#provideFile(module, COMMON_ARCHIVE_PATH, commonArchive);
      this.#provideFile(module, COURSE_ARCHIVE_PATH, courseSzs);
      module._kinoko_set_infinite_items(options.infiniteMushrooms ? 1 : 0);
      return module._kinoko_load_course(
        options.character,
        options.vehicle,
        options.driftIsAuto ? 1 : 0,
        Number(!!options.retroRewind),
        Number(!!options.startAt), options.startAt?.x ?? 0, options.startAt?.y ?? 0, options.startAt?.z ?? 0, options.startAt?.yaw ?? 0,
      );
    });

    if (status !== 0) {
      this.#fail('load the course', STATUS_MESSAGES[status] ?? `status ${status}`);
    }

    this.#loaded = true;
  }

  setInput(input: PlaytestInput): void {
    const buttons = packPlaytestButtons(input);

    const stickX = quantizeStick(input.stickX);
    const stickY = quantizeStick(input.stickY);
    const trick = TRICK_CODES[input.trick] ?? 0;

    this.#guard('set the controller input', (module) => {
      module._kinoko_set_inputs(buttons, stickX, stickY, trick);
    });
  }

  step(): void {
    if (!this.#loaded) {
      throw new PlaytestError('step() was called before loadCourse().');
    }

    this.#guard('step the simulation', (module) => {
      module._kinoko_step();
    });
  }

  readKartState(out?: PlaytestKartState): PlaytestKartState {
    const state: PlaytestKartState = out ?? {
      position: vec3(),
      rotation: quat(),
      mainRotation: quat(),
      speed: 0,
      velocity: vec3(),
      wheelPositions: [],
      airborne: false,
      drifting: false,
      boosting: false,
      miniTurbo: { kind: 'none', level: 0, charge: 0 },
      mushrooms: 0,
    };

    this.#guard('read the kart state', (module) => {
      module._kinoko_read_kart_state(this.#kartPtr);
      const floats = module.HEAPF32.subarray(
        this.#kartPtr >> 2,
        (this.#kartPtr >> 2) + KART_STATE_FLOATS,
      );

      readVec(floats, 0, state.position);
      readQuat(floats, 3, state.rotation);
      readQuat(floats, 7, state.mainRotation);
      state.speed = floats[11];
      readVec(floats, 12, state.velocity);

      const wheelCount = Math.max(0, Math.min(4, floats[15] | 0));
      const wheels = state.wheelPositions;
      wheels.length = wheelCount;
      for (let i = 0; i < wheelCount; i++) {
        wheels[i] = readVec(floats, 16 + i * 3, wheels[i] ?? vec3());
      }

      state.airborne = floats[28] !== 0;
      state.drifting = floats[29] !== 0;
      state.boosting = floats[30] !== 0;
      readMiniTurbo(floats[31] | 0, floats[32], state.miniTurbo);
      state.mushrooms = Math.max(0, floats[33] | 0);
      readVec(floats, 34, state.gravityUp ??= vec3());
      const item = state.item ??= { id: 20, count: 0, activeId: 20, frames: 0 };
      item.id = floats[37];
      item.count = floats[38];
      item.activeId = floats[39];
      item.frames = floats[40];
      const hazards = state.hazards ??= [];
      hazards.length = Math.min(16, Math.max(0, floats[41] | 0));
      for (let i = 0; i < hazards.length; i++) {
        const p = 42 + i * 9;
        const hazard = hazards[i] ??= { id: 20, position: vec3(), velocity: vec3(), life: 0, exploding: false };
        hazard.id = floats[p];
        readVec(floats, p + 1, hazard.position);
        readVec(floats, p + 4, hazard.velocity);
        hazard.life = floats[p + 7];
        hazard.exploding = !!floats[p + 8];
      }
    });

    return state;
  }

  readRaceState(out?: PlaytestRaceState): PlaytestRaceState {
    const state: PlaytestRaceState = out ?? {
      stage: 'intro',
      frame: 0,
      timeMs: 0,
      lap: 1,
      maxLap: 3,
      lapCompletion: 0,
      checkpointId: 0,
      respawnId: 0,
      lapSplitsMs: [],
    };

    this.#guard('read the race state', (module) => {
      module._kinoko_read_race_state(this.#raceIntsPtr, this.#raceFloatsPtr);
      const ints = module.HEAP32.subarray(
        this.#raceIntsPtr >> 2,
        (this.#raceIntsPtr >> 2) + RACE_STATE_INTS,
      );
      const floats = module.HEAPF32.subarray(
        this.#raceFloatsPtr >> 2,
        (this.#raceFloatsPtr >> 2) + RACE_STATE_FLOATS,
      );

      state.stage = stageFromKinoko(ints[0]);
      state.frame = ints[1];
      state.lap = ints[2];
      state.maxLap = ints[3] > 0 && ints[3] <= 9 ? ints[3] : 3;
      state.checkpointId = ints[4];
      state.respawnId = ints[5];

      state.timeMs = floats[0];
      state.lapCompletion = floats[1];

      const splitCount = Math.max(0, Math.min(9, ints[6]));
      const splits = state.lapSplitsMs;
      splits.length = splitCount;
      for (let i = 0; i < splitCount; i++) {
        splits[i] = floats[2 + i];
      }
    });

    return state;
  }

  readonly probeFloor: FloorProbe = (x, y, z, radius, mask = FLOOR, cached = false) => {
    if (!this.#loaded || !(radius > 0) || !Number.isFinite(x + y + z + radius)) return null;
    return this.#guard('check object floor contact', (module) => {
      const flags = module._kinoko_probe_floor(x, y, z, radius, mask, Number(cached), this.#floorPtr);
      if (!flags) return null;
      const p = this.#floorPtr >> 2;
      const h = module.HEAPF32;
      return { mask: flags >>> 0, offset: [h[p], h[p + 1], h[p + 2]], normal: [h[p + 3], h[p + 4], h[p + 5]] };
    });
  };

  readonly collectItemBox = (setting: number) => {
    if (this.#loaded) this.#guard('collect an item', module => module._kinoko_collect_item_box(setting));
  };

  readonly objectActive = (index: number) => this.#loaded &&
    this.#guard('read object conditions', module => !!module._kinoko_object_active(index));

  readonly readObjectPose = (index: number, id: number, part?: number): PlaytestObjectPose | null => {
    if (!this.#loaded || index < 0 || index > 0xffff || (part !== undefined && (part < 0 || part >= 0xffff))) return null;
    const packed = part === undefined ? index : index | ((part + 1) << 16);
    return this.#guard('read the course object pose', (module) => {
      if (!module._kinoko_read_object_pose(packed, id, this.#objectPtr)) return null;
      const base = this.#objectPtr >> 2;
      const h = module.HEAPF32;
      const vector = (i: number): PlaytestObjectPose['pos'] => [h[base + i], h[base + i + 1], h[base + i + 2]];
      return { pos: vector(0), basis: [vector(3), vector(6), vector(9)], scale: vector(12), state: h[base + 15], frame: h[base + 16] };
    });
  };

  readCameraState(out?: PlaytestCameraState): PlaytestCameraState | null {
    const state: PlaytestCameraState = out ?? {
      position: vec3(),
      target: vec3(),
      fovY: 0,
    };

    const ok = this.#guard('read the camera state', (module) => {
      if (module._kinoko_read_camera_state(this.#cameraPtr) === 0) return false;

      const floats = module.HEAPF32.subarray(
        this.#cameraPtr >> 2,
        (this.#cameraPtr >> 2) + CAMERA_STATE_FLOATS,
      );
      readVec(floats, 0, state.position);
      readVec(floats, 3, state.target);
      state.fovY = floats[6];
      readVec(floats, 7, state.up ??= vec3());
      return true;
    });

    return ok ? state : null;
  }

  readKartVisualState(out?: PlaytestKartVisualState): PlaytestKartVisualState {
    const state = out ?? createPlaytestKartVisualState();

    this.#guard('read the kart model state', (module) => {
      module._kinoko_read_kart_visual_state(this.#visualPtr);
      const floats = module.HEAPF32.subarray(this.#visualPtr >> 2, (this.#visualPtr >> 2) + KART_VISUAL_FLOATS);
      state.steering = floats[0];
      state.hopStickX = floats[1];
      state.driftState = floats[2];
      state.flags = floats[3] >>> 0;
      state.tireCount = Math.min(4, floats[4] | 0);
      state.scale.x = floats[7] > 0 ? floats[7] : 1;
      state.scale.y = floats[5] > 0 ? floats[5] : 1;
      state.scale.z = floats[8] > 0 ? floats[8] : 1;
      state.startBoostCharge = floats[6];
      state.flags2 = floats[9] >>> 0;
      state.speedRatio = floats[10];
      state.airtime = floats[11];
      state.mtCharge = floats[12];
      state.smtCharge = floats[13];
      for (let i = 0; i < 4; i++) state.floors[i] = floats[KART_VISUAL_FLOORS_OFFSET + i];
      state.tires.set(floats.subarray(KART_VISUAL_TIRES_OFFSET, KART_VISUAL_TIRES_OFFSET + 4 * PLAYTEST_TIRE_VISUAL_FLOATS));
    });

    return state;
  }

  restart(): void {
    if (!this.#loaded) {
      throw new PlaytestError('restart() was called before loadCourse().');
    }

    const status = this.#guard('restart the race', (module) => module._kinoko_restart());
    if (status !== 0) {
      this.#fail('restart the race', STATUS_MESSAGES[status] ?? `status ${status}`);
    }
  }

  dispose(): void {
    if (this.#disposed) return;

    const module = this.#module;
    this.#disposed = true;
    this.#module = null;
    this.#loaded = false;

    if (!module) return;
    try {
      module._kinoko_shutdown();
      module._kinoko_clear_files();
      module._free(this.#kartPtr);
      module._free(this.#raceIntsPtr);
      module._free(this.#raceFloatsPtr);
      module._free(this.#cameraPtr);
      module._free(this.#floorPtr);
      module._free(this.#objectPtr);
      module._free(this.#visualPtr);
    } catch (cause) {
      // The instance is being thrown away either way; a trap during teardown is not actionable.
      this.#onLog(`kinoko: teardown failed: ${String(cause)}`);
    }
  }
}

let wasmBytes: Promise<Uint8Array | null> | null = null;

function loadWasmBytes(): Promise<Uint8Array | null> {
  wasmBytes ??= fetch(kinokoWasmUrl)
    .then(async (response) => (response.ok ? new Uint8Array(await response.arrayBuffer()) : null))
    .catch(() => null)
    .then((bytes) => {
      if (!bytes) wasmBytes = null;
      return bytes;
    });
  return wasmBytes;
}

/** Downloads the WebAssembly binary ahead of time, so starting a session does not wait for it. */
export function warmKinokoRuntime(): void {
  if (typeof fetch === 'function') void loadWasmBytes();
}

export const createKinokoRuntime: PlaytestRuntimeFactory = async (
  options: CreatePlaytestRuntimeOptions,
): Promise<PlaytestRuntime> => {
  const onLog = options.onLog ?? ((line: string) => console.warn(line));
  const log: string[] = [];

  const record = (line: string) => {
    if (line.length === 0) return;
    log.push(line);
    if (log.length > LOG_HISTORY) log.shift();
    onLog(line);
  };

  let module: KinokoModule;
  try {
    // Tests hand us the bytes directly; the browser reuses the prefetched binary, or lets Vite's asset URL resolve it.
    const wasmBinary = options.wasmBinary ?? (typeof fetch === 'function' ? await loadWasmBytes() : null);
    module = await createKinokoModule({
      ...(wasmBinary ? { wasmBinary } : { locateFile: () => kinokoWasmUrl }),
      print: record,
      printErr: record,
    });
  } catch (cause) {
    throw new PlaytestError('Could not instantiate the Kinoko WebAssembly module.', { cause });
  }

  return new KinokoRuntime(module, options.commonArchive, log, onLog);
};

export default createKinokoRuntime;
