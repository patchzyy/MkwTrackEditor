import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defaultCheckpointGate } from '../checkpoint3d';
import { GRAVITY_AREA_TYPE, GravityMode, sampleGravity } from '../gravityField';
import { readKmpFile, writeKmpFile, type KmpFile } from '../kmpFile';
import { buildU8, parseU8 } from '../u8';
import { decodeYaz0 } from '../yaz0';
import { createKinokoRuntime } from './kinokoRuntime';
import { DEFAULT_PLAYTEST_COURSE_OPTIONS, NEUTRAL_PLAYTEST_INPUT, PLAYTEST_VEHICLES } from './types';

const common = 'public/data/MarioKartWii/Race/Common.szs';
const course = 'public/dev-tracks/beginner_course.szs';
const wasm = 'src/lib/playtest/wasm/kinoko.wasm';
const read = (path: string) => new Uint8Array(readFileSync(path));
const makeRuntime = () => createKinokoRuntime({ commonArchive: read(common), wasmBinary: read(wasm) });

function fixture(edit: (kmp: KmpFile) => void) {
  const entries = parseU8(decodeYaz0(read(course)));
  const entry = entries.find(e => e.path.endsWith('course.kmp'))!;
  const kmp = readKmpFile(entry.data!);
  edit(kmp);
  entry.data = writeKmpFile(kmp);
  return { bytes: buildU8(entries), start: kmp.startPoints[0] };
}

describe.skipIf(![common, course, wasm].every(path => existsSync(path)))('Retro Rewind in Play', () => {
  it('uses the editor gravity direction for each field mode, including a banked gate pair', async () => {
    const runtime = await makeRuntime();
    try {
      for (const mode of Object.values(GravityMode)) {
        const startAt = { x: 1000, y: 21000, z: 0, yaw: 0 };
        const path = mode === GravityMode.Path;
        const fields = [{
          type: GRAVITY_AREA_TYPE, shape: 0, priority: 1, cameraIndex: 255,
          position: { x: 0, y: 18000, z: path ? -5000 : 0 }, rotation: { x: 0, y: 0, z: path ? 0 : 20 },
          scale: { x: 2, y: 1, z: 2 }, setting1: 1300, setting2: 10,
          routeIndex: mode, enemyPointIndex: path ? 1 : 2, padding: 0,
        }];
        if (path) {
          fields.push({ ...fields[0], position: { x: 0, y: 18000, z: 5000 },
            rotation: { x: 0, y: 0, z: 60 }, enemyPointIndex: 255 });
        }
        const { bytes } = fixture(kmp => { kmp.areas = fields; });
        const records = fields.map((f, index) => ({ ...f, index, enemyIndex: f.enemyPointIndex, flags: 0 }));
        const expected = sampleGravity(records, startAt)!.up;
        runtime.loadCourse(bytes, { ...DEFAULT_PLAYTEST_COURSE_OPTIONS, startAt, retroRewind: true });
        runtime.step();
        const up = runtime.readKartState().gravityUp!;
        for (const axis of ['x', 'y', 'z'] as const) {
          expect(up[axis], `mode ${mode} ${axis}`).toBeCloseTo(expected[axis], 3);
        }
      }
    } finally {
      runtime.dispose();
    }
  }, 30_000);

  it('accelerates upward in a ceiling field, resets on restart and ignores it in stock mode', async () => {
    const { bytes, start } = fixture(kmp => {
      const { x, y, z } = kmp.startPoints[0].position;
      kmp.areas = [{
        type: GRAVITY_AREA_TYPE, shape: 0, priority: 1, cameraIndex: 255,
        position: { x, y: y + 20000, z }, rotation: { x: 0, y: 0, z: 180 },
        scale: { x: 2, y: 3, z: 2 }, setting1: 1300, setting2: 10,
        routeIndex: GravityMode.Parallel, enemyPointIndex: 0, padding: 0,
      }];
    });
    const runtime = await makeRuntime();
    const startAt = { ...start.position, y: start.position.y + 10000, yaw: start.rotation.y };
    const options = { ...DEFAULT_PLAYTEST_COURSE_OPTIONS, startAt, vehicle: PLAYTEST_VEHICLES.Standard_Kart_L };
    const advance = () => {
      for (let i = 0; i < 30; i++) runtime.step();
      return runtime.readKartState();
    };
    try {
      runtime.loadCourse(bytes, { ...options, retroRewind: true });
      const inverted = advance();
      expect(inverted.gravityUp!.y).toBeCloseTo(-1);
      expect(inverted.position.y).toBeGreaterThan(startAt.y + 50);
      runtime.restart();
      expect(advance().position.y).toBeCloseTo(inverted.position.y);
      runtime.loadCourse(bytes, { ...options, retroRewind: false });
      const stock = advance();
      expect(stock.gravityUp!.y).toBeCloseTo(1);
      expect(stock.position.y).toBeLessThan(startAt.y - 50);
    } finally {
      runtime.dispose();
    }
  }, 30_000);

  it.each([1, 9])('checks gate height and finishes after %i timed laps', async laps => {
    // alternating keys and finish gates let one drive down the straight exercise every split.
    const straight = (height: number) => fixture(kmp => {
      const { position, rotation } = kmp.startPoints[0];
      const yaw = rotation.y * Math.PI / 180;
      const dx = Math.sin(yaw);
      const dz = Math.cos(yaw);
      const length = 24;
      const links = [0, 255, 255, 255, 255, 255];
      kmp.stage[0].lapCount = laps;
      kmp.checkpoints3D = true;
      kmp.checkpointGroups = [{ start: 0, length, prev: links, next: links, linkFlags: 0 }];
      kmp.checkpoints = Array.from({ length }, (_, i) => {
        const x = position.x + dx * (i * 300 - 150);
        const z = position.z + dz * (i * 300 - 150);
        const y = position.y + height;
        return {
          x1: x + dz * 3000, z1: z - dx * 3000, x2: x - dz * 3000, z2: z + dx * 3000,
          respawnIndex: 0, type: i === 0 ? 255 : i % 2 === 1 ? 0 : 1,
          prev: i === 0 ? 255 : i - 1, next: i === length - 1 ? 255 : i + 1,
          gate3d: { ...defaultCheckpointGate(y, y), heightAbove: 2000, heightBelow: 2000 },
        };
      });
    });
    const runtime = await makeRuntime();
    const drive = (height: number, retroRewind: boolean) => {
      const { bytes, start } = straight(height);
      const startAt = { ...start.position, yaw: start.rotation.y };
      runtime.loadCourse(bytes, { ...DEFAULT_PLAYTEST_COURSE_OPTIONS, startAt, retroRewind });
      for (let i = 0; i < 500 && runtime.readRaceState().stage !== 'race'; i++) runtime.step();
      expect(runtime.readRaceState().stage).toBe('race');
      runtime.setInput({ ...NEUTRAL_PLAYTEST_INPUT, accelerate: true });
      for (let i = 0; i < 240 && runtime.readRaceState().stage === 'race'; i++) runtime.step();
      return runtime.readRaceState();
    };
    try {
      const { bytes, start } = straight(0);
      const entries = parseU8(bytes);
      const entry = entries.find(e => e.path.endsWith('course.kmp'))!;
      const kmp = readKmpFile(entry.data!);
      // the progress case needs a single finish and a genuine middle sector
      kmp.checkpoints.forEach((cp, i) => { cp.type = i === 1 ? 0 : i === 10 ? 1 : 255; });
      kmp.objects[0].presenceFlags = 7 | (5 << 3);
      kmp.objects[0].extendedPresence = (45 << 8) | 60;
      entry.data = writeKmpFile(kmp);
      entries.push({ type: 'file', path: './enable.cobj', data: new Uint8Array([1]) });
      const yaw = start.rotation.y;
      const startAt = { ...start.position, yaw, z: start.position.z + Math.cos(yaw * Math.PI / 180) * 3600 };
      runtime.loadCourse(buildU8(entries), { ...DEFAULT_PLAYTEST_COURSE_OPTIONS, startAt, retroRewind: true });
      for (let i = 0; i < 350; i++) runtime.step();
      expect(runtime.readRaceState().checkpointId).toBe(12);
      expect(runtime.objectActive!(0)).toBe(true);

      kmp.checkpoints[0].type = 0;
      kmp.checkpoints[1].type = 255;
      entry.data = writeKmpFile(kmp);
      runtime.loadCourse(buildU8(entries), { ...DEFAULT_PLAYTEST_COURSE_OPTIONS, startAt: { ...start.position, yaw }, retroRewind: true });
      for (let i = 0; i < 500 && runtime.readRaceState().stage !== 'race'; i++) runtime.step();
      expect(runtime.readRaceState()).toMatchObject({ stage: 'race', lap: 1, checkpointId: 0, lapSplitsMs: [] });

      kmp.checkpointGroups[0].length = 10;
      entry.data = writeKmpFile(kmp);
      runtime.loadCourse(buildU8(entries), { ...DEFAULT_PLAYTEST_COURSE_OPTIONS, startAt, retroRewind: true });
      for (let i = 0; i < 20; i++) runtime.step();
      expect(runtime.readRaceState().checkpointId).not.toBe(12);
      expect(drive(20000, true)).toMatchObject({ stage: 'race', checkpointId: 0, lapSplitsMs: [] });
      expect(drive(20000, false).stage).toBe('finished');
      const race = drive(0, true);
      expect(race.stage).toBe('finished');
      expect(race.maxLap).toBe(laps);
      expect(race.lapSplitsMs).toHaveLength(laps);
      expect(race.lapSplitsMs.every(ms => ms > 0)).toBe(true);
    } finally {
      runtime.dispose();
    }
  }, 30_000);
});
