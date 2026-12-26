import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { readKmpFile, writeKmpFile } from '../kmpFile';
import { createKinokoRuntime } from '../playtest/kinokoRuntime';
import { DEFAULT_PLAYTEST_COURSE_OPTIONS } from '../playtest/types';
import { buildU8, parseU8 } from '../u8';
import { decodeYaz0 } from '../yaz0';

const common = 'public/data/MarioKartWii/Race/Common.szs';
const course = 'public/dev-tracks/beginner_course.szs';
const wasm = 'src/lib/playtest/wasm/kinoko.wasm';
const read = (path: string) => new Uint8Array(readFileSync(path));

it.skipIf(![common, course, wasm].every(path => existsSync(path)))(
  'reads each conveyor crate independently and clears child poses on restart', async () => {
    const entries = parseU8(decodeYaz0(read(course)));
    const entry = entries.find(e => e.path.endsWith('course.kmp'))!;
    const kmp = readKmpFile(entry.data!);
    const origin = kmp.startPoints[0].position;
    const points = [10000, 20000].map(dx => ({
      position: { ...origin, x: origin.x + dx }, setting1: 10, setting2: 0,
    }));
    const routeIndex = kmp.routes.push({ smooth: 0, forwardBackward: 1, points }) - 1;
    kmp.objects = [{
      objectId: 0xd3, extendedPresence: 0, routeIndex, presenceFlags: 1,
      position: points[0].position, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
      settings: [10, 0, 0, 0, 2, 20, 2, 0],
    }];
    entry.data = writeKmpFile(kmp);
    const runtime = await createKinokoRuntime({ commonArchive: read(common), wasmBinary: read(wasm) });
    try {
      runtime.loadCourse(buildU8(entries), DEFAULT_PLAYTEST_COURSE_OPTIONS);
      const readCrate = (part: number) => runtime.readObjectPose!(0, 0xd3, part)!;
      expect(readCrate(2)).toBeNull();
      expect(readCrate(0).state).toBe(1);
      for (let i = 0; i < 10; ++i) runtime.step();
      expect(readCrate(0).state).toBe(0);
      expect(readCrate(1).state).toBe(1);
      for (let i = 0; i < 20; ++i) runtime.step();
      expect(readCrate(1).state).toBe(0);
      expect(readCrate(0).pos[0]).toBeGreaterThan(readCrate(1).pos[0]);
      runtime.restart();
      expect(readCrate(0).state).toBe(1);
      expect(readCrate(1).state).toBe(1);
    } finally {
      runtime.dispose();
    }
  }, 120_000);

it.skipIf(![common, course, wasm].every(path => existsSync(path)))(
  'propagates a collision along traffic, tumbles a car beyond the first blast and restores it', async () => {
    const runtime = await createKinokoRuntime({ commonArchive: read(common), wasmBinary: read(wasm) });
    const advance = (n: number) => { for (let i = 0; i < n; i++) runtime.step(); };
    try {
      const archive = read(course);
      runtime.loadCourse(archive, DEFAULT_PLAYTEST_COURSE_OPTIONS);
      advance(450);
      const pos = runtime.readKartState().position;
      const entries = parseU8(decodeYaz0(archive));
      const entry = entries.find(e => e.path.endsWith('course.kmp'))!;
      const kmp = readKmpFile(entry.data!);
      const points = [-17000, -16000, -15000, 20000].map(dx => ({
        position: { ...pos, x: pos.x + dx }, setting1: 0, setting2: 0,
      }));
      const routeIndex = kmp.routes.push({ smooth: 0, forwardBackward: 0, points }) - 1;
      kmp.objects = [0xde, 0xf3, 0xd1].map((objectId, index) => ({
        objectId, extendedPresence: 0, routeIndex, presenceFlags: 1,
        position: points[2 - index].position,
        rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
        settings: [2 - index, 30, 30, 0, 0, 0, 0, 0],
      }));
      entry.data = writeKmpFile(kmp);
      runtime.loadCourse(buildU8(entries), DEFAULT_PLAYTEST_COURSE_OPTIONS);
      const pose = (i: number) => runtime.readObjectPose!(i, kmp.objects[i].objectId)!;
      advance(450);
      expect(pose(0).frame).toBe(-1);
      expect(pose(1).frame).toBe(-1);
      expect(runtime.readObjectPose!(0, 0xde, 0)).toBeNull();
      for (let i = 0; i < 80 && pose(0).frame < 0; i++) runtime.step();
      expect(pose(0).frame).toBe(0);
      advance(12);
      expect(pose(1).frame).toBeGreaterThan(0);
      expect(pose(2).pos[1]).toBeGreaterThan(pos.y + 500);
      expect(Math.abs(pose(2).basis[1][1])).toBeLessThan(0.9);
      advance(100);
      expect(pose(2).pos[1]).toBeCloseTo(pos.y, 1);
      expect(pose(2).basis[1][1]).toBeCloseTo(1);
      runtime.restart();
      expect(pose(1).frame).toBe(-1);
    } finally {
      runtime.dispose();
    }
  }, 120_000);
