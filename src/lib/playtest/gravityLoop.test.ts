import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { GRAVITY_AREA_TYPE, GravityFlag, GravityMode } from '../gravityField';
import { buildKcl } from '../importCollision/kclWriter';
import { createEmptyKmpFile, createPathGroup, writeKmpFile, type KmpArea } from '../kmpFile';
import { buildU8 } from '../u8';
import { createKinokoRuntime } from './kinokoRuntime';
import {
  DEFAULT_PLAYTEST_COURSE_OPTIONS, NEUTRAL_PLAYTEST_INPUT, PLAYTEST_VEHICLES,
  type PlaytestInput, type PlaytestRuntime,
} from './types';

const radius = 6400;
const centerY = 15000;
const startAt = { x: 0, y: centerY - radius + 45, z: 0, yaw: 0 };

// a vertical loop built from road triangles so these tests also run without local tracks.
function loopCourse(flags = 0, extraField?: KmpArea) {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= 180; i++) {
    const angle = i * Math.PI / 90;
    const n = positions.length / 3;
    for (const x of [-3000, 3000]) positions.push(x, centerY - radius * Math.cos(angle), radius * Math.sin(angle));
    if (i) indices.push(n - 2, n, n + 1, n - 2, n + 1, n - 1);
  }
  const road = buildKcl({
    positions: Float32Array.from(positions), indices: Uint32Array.from(indices), flags: new Uint16Array(indices.length / 3),
  });
  const kmp = createEmptyKmpFile();
  const rotation = { x: 0, y: 0, z: 0 };
  kmp.startPoints = [{ position: startAt, rotation, playerIndex: -1, padding: 0 }];
  kmp.respawnPoints = [{ position: startAt, rotation, id: 0, extraUserData: -1 }];
  kmp.checkpoints = [-8000, 8000].map((z, type) => ({
    x1: 5000, z1: z, x2: -5000, z2: z, prev: 255, next: 255, type, respawnIndex: 0,
  }));
  kmp.checkpointGroups = [{ ...createPathGroup(0, 2), prev: [0], next: [0] }];
  kmp.areas = [{
    type: GRAVITY_AREA_TYPE, shape: 1, cameraIndex: 255, priority: 1, position: { x: -3500, y: centerY, z: 0 },
    rotation: { x: 0, y: 0, z: -90 }, scale: { x: 1.55, y: 0.7, z: 1.55 },
    setting1: 1300, setting2: 10, routeIndex: GravityMode.AxisRepel, enemyPointIndex: 1, padding: flags,
  }];
  if (extraField) kmp.areas.push(extraField);
  return buildU8([
    { type: 'file', path: './course.kmp', data: writeKmpFile(kmp) },
    { type: 'file', path: './course.kcl', data: road },
  ]);
}

let runtime: PlaytestRuntime;
const options = { ...DEFAULT_PLAYTEST_COURSE_OPTIONS, retroRewind: true, startAt };

beforeEach(async () => {
  runtime = await createKinokoRuntime({
    commonArchive: new Uint8Array(readFileSync('public/data/MarioKartWii/Race/Common.szs')),
    wasmBinary: new Uint8Array(readFileSync('src/lib/playtest/wasm/kinoko.wasm')),
  });
});
afterEach(() => runtime.dispose());

function startRace() {
  for (let i = 0; i < 500 && runtime.readRaceState().stage !== 'race'; i++) runtime.step();
  expect(runtime.readRaceState().stage).toBe('race');
}

it.each([PLAYTEST_VEHICLES.Standard_Kart_L, PLAYTEST_VEHICLES.Flame_Runner])(
  'keeps the camera inside a full loop with vehicle %i', vehicle => {
    runtime.loadCourse(loopCourse(), { ...options, vehicle });
    startRace();
    runtime.setInput({ ...NEUTRAL_PLAYTEST_INPUT, accelerate: true });
    let inverted = false;
    for (let i = 0; i < 800; i++) {
      runtime.step();
      const { gravityUp: up, airborne } = runtime.readKartState();
      const camera = runtime.readCameraState()!;
      expect(airborne).toBe(false);
      expect(camera.up).toEqual(up);
      expect(Math.hypot(camera.position.y - centerY, camera.position.z)).toBeLessThan(radius - 100);
      if (up!.y < -0.99) inverted = true;
      if (inverted && up!.y > 0.999) return;
    }
    throw new Error('did not drive a full loop');
  },
);

it.each([0, GravityFlag.CameraWorldUp])('starts and restarts on the ceiling with camera flags %i', flags => {
  runtime.loadCourse(loopCourse(flags), { ...options, startAt: { ...startAt, y: centerY + radius - 45 } });
  for (let run = 0; run < 2; run++) {
    if (run) runtime.restart();
    const { up, position, target } = runtime.readCameraState()!;
    expect(up!.y).toBeCloseTo(flags ? 1 : -1);
    expect(position.y).toBeLessThan(target.y - 100);
  }
});

it('keeps the horizon aligned throughout a fast change of gravity', () => {
  runtime.loadCourse(loopCourse(0, {
    type: GRAVITY_AREA_TYPE, shape: 0, cameraIndex: 255, priority: 2,
    position: { x: 0, y: startAt.y, z: 1800 }, rotation: { x: 120, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 2 },
    setting1: 1300, setting2: 5, routeIndex: GravityMode.Parallel, enemyPointIndex: 0, padding: 0,
  }), options);
  startRace();
  runtime.setInput({ ...NEUTRAL_PLAYTEST_INPUT, accelerate: true });
  for (let i = 0; i < 250; i++) {
    runtime.step();
    const up = runtime.readKartState().gravityUp!;
    const camera = runtime.readCameraState()!;
    expect(camera.up).toEqual(up);
    if (up.z > 0.85 && up.y < -0.49) return;
  }
  throw new Error('never entered the second gravity field');
});

it('spends one per press and refills once, without replacing an item from a box', () => {
  runtime.loadCourse(loopCourse(), options);
  startRace();
  const step = (input: Partial<PlaytestInput> = {}) => {
    runtime.setInput({ ...NEUTRAL_PLAYTEST_INPUT, ...input });
    runtime.step();
    return runtime.readKartState().mushrooms;
  };
  expect(step()).toBe(3);
  for (const left of [2, 1, 0]) {
    expect(step({ item: true })).toBe(left);
    expect(step({ item: true })).toBe(left);
    expect(step()).toBe(left);
  }
  expect(step({ refillMushrooms: true, trick: 'left', item: true })).toBe(2);
  runtime.step();
  expect(runtime.readKartState().mushrooms).toBe(2);
  expect(step()).toBe(2);
  expect(step({ refillMushrooms: true, item: true })).toBe(2);
  expect(step({ refillMushrooms: true })).toBe(3);
  for (let i = 0; i < 3; i++) {
    step({ item: true });
    step();
  }
  runtime.collectItemBox!(1);
  expect(step({ refillMushrooms: true })).toBe(0);
  expect(runtime.readKartState().item).toMatchObject({ id: 2, count: 1 });
  runtime.restart();
  expect(runtime.readKartState().mushrooms).toBe(3);
});

it('keeps infinite mode separate from manual refills across course loads', () => {
  const course = loopCourse();
  for (const infiniteMushrooms of [true, false]) {
    runtime.loadCourse(course, { ...options, infiniteMushrooms });
    startRace();
    runtime.setInput({ ...NEUTRAL_PLAYTEST_INPUT, item: true });
    runtime.step();
    expect(runtime.readKartState().mushrooms).toBe(infiniteMushrooms ? 3 : 2);
  }
});
