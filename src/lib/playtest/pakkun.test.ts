import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { readKmpFile, writeKmpFile } from '../kmpFile';
import { buildU8, parseU8 } from '../u8';
import { decodeYaz0 } from '../yaz0';
import { createKinokoRuntime } from './kinokoRuntime';
import { DEFAULT_PLAYTEST_COURSE_OPTIONS } from './types';

const common = 'public/data/MarioKartWii/Race/Common.szs';
const course = 'public/dev-tracks/old_mario_gc.szs';
const shared = 'public/data/MarioKartWii/Race/Course/Object/pakkun_f.brres';
const wasm = 'src/lib/playtest/wasm/kinoko.wasm';
const read = (path: string) => new Uint8Array(readFileSync(path));

it.skipIf(![common, course, shared, wasm].every(path => existsSync(path)))(
  'aims at a nearby kart and recovers for 60 frames after a v3 or v5 attack', async () => {
    const runtime = await createKinokoRuntime({ commonArchive: read(common), wasmBinary: read(wasm) });
    try {
      const source = read(course);
      runtime.loadCourse(source, DEFAULT_PLAYTEST_COURSE_OPTIONS);
      runtime.step();
      const { x, y, z } = runtime.readKartState().position;
      const entries = parseU8(decodeYaz0(source));
      const entry = entries.find(e => e.path.endsWith('course.kmp'))!;
      const kmp = readKmpFile(entry.data!);
      const plant = kmp.objects.find(o => o.objectId === 0x194)!;
      kmp.objects = [1200, 2400].map(distance => ({
        ...plant, position: { x: x - distance, y, z }, rotation: { x: 0, y: 0, z: 0 },
        settings: [1, 0, 0, 0, 0, 0, 0, 0], presenceFlags: 1,
      }));
      entry.data = writeKmpFile(kmp);
      const pose = (i = 0) => runtime.readObjectPose!(i, 0x194)!;
      for (const duration of [41, 40]) {
        if (duration === 40) entries.find(e => e.path.endsWith('pakkun_f.brres'))!.data = read(shared);
        runtime.loadCourse(buildU8(entries), DEFAULT_PLAYTEST_COURSE_OPTIONS);
        runtime.step();
        expect(pose().state).toBe(1);
        expect(pose(1).state).toBe(0);
        const start = pose().frame;
        for (let frame = start; frame < duration + 60; frame++) {
          expect(pose().state).toBe(frame < duration ? 1 : 0);
          if (frame === 10) expect(pose().basis[2][0]).toBeGreaterThan(0.8);
          if (frame === duration) expect(pose().frame).toBe(0);
          runtime.step();
        }
        expect(pose().state).toBe(0);
        expect(pose(1).state).toBe(0);
        runtime.step();
        expect(pose()).toMatchObject({ state: 1, frame: 0 });
      }
    } finally {
      runtime.dispose();
    }
  }, 30_000,
);
