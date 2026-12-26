import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { readKmpFile, writeKmpFile } from '../kmpFile';
import { buildU8, parseU8 } from '../u8';
import { decodeYaz0 } from '../yaz0';
import { createKinokoRuntime } from './kinokoRuntime';
import { DEFAULT_PLAYTEST_COURSE_OPTIONS } from './types';

const common = 'public/data/MarioKartWii/Race/Common.szs';
const course = 'public/dev-tracks/beginner_course.szs';
const wasm = 'src/lib/playtest/wasm/kinoko.wasm';
const read = (path: string) => new Uint8Array(readFileSync(path));

it.skipIf(![common, course, wasm].every(path => existsSync(path)))(
  'skips a press over a gap and exposes moving collision parts and the aurora clock across restarts', async () => {
    const entries = parseU8(decodeYaz0(read(course)));
    const entry = entries.find(e => e.path.endsWith('course.kmp'))!;
    const kmp = readKmpFile(entry.data!);
    const { x, y, z } = kmp.startPoints[0].position;
    const object = (objectId: number, values: number[], dx = 0) => ({
      objectId, extendedPresence: 0, routeIndex: 0xffff, presenceFlags: 1,
      position: { x: x + dx, y: y + 1000, z },
      rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
      settings: Array.from({ length: 8 }, (_, i) => values[i] ?? 0),
    });
    kmp.objects = [
      object(0x19d, [0, 1, 60], 250000),
      object(0x19d, [0, 1, 60]),
      object(0x195, [2, 90, 2, 2], 2000),
      object(0x1a5, [2, 90, 2, 2], 3500),
      object(0x1a1, [4, 90, 0, 2], 5000),
      object(0x1a8, [2, 0, 1400], 6500),
      object(0x204, [], 30000),
      object(0x72, []),
    ];
    entry.data = writeKmpFile(kmp);
    const archive = buildU8(entries);
    const runtime = await createKinokoRuntime({ commonArchive: read(common), wasmBinary: read(wasm) });
    try {
      runtime.loadCourse(archive, DEFAULT_PLAYTEST_COURSE_OPTIONS);
      const pose = (i: number, part?: number) => runtime.readObjectPose!(i, kmp.objects[i].objectId, part)!;
      expect(pose(0).state).toBe(1);
      expect(pose(1).state).toBe(0);
      expect(pose(7)).toBeNull();
      const start = pose(6).frame;
      let animated = false;
      for (let i = 0; i < 250 && (pose(6).frame < 30 || !animated); i++) {
        runtime.step();
        if (pose(1).frame > 0) animated = true;
      }
      expect(animated).toBe(true);
      expect(pose(6).frame).toBeGreaterThan(start);
      expect(pose(5).state).toBe(0);
      expect(pose(5, 1).state).toBe(0);
      expect(pose(5, 1).pos[0]).toBeLessThan(pose(5).pos[0]);
      for (const i of [2, 3, 4]) {
        const first = pose(i, 0).pos;
        const center = pose(i).pos;
        expect(Math.hypot(first[0] - center[0], first[1] - center[1])).toBeCloseTo(200, 0);
        expect(pose(i, 1).pos).not.toEqual(first);
        expect(pose(i, 4)).toBeNull();
        runtime.step();
        expect(pose(i, 0).pos).not.toEqual(first);
      }
      runtime.loadCourse(archive, DEFAULT_PLAYTEST_COURSE_OPTIONS);
      expect(pose(6).frame).toBe(start);
      expect(pose(0).state).toBe(1);
    } finally {
      runtime.dispose();
    }
  }, 30_000,
);
