import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { readKmpFile, writeKmpFile } from '../kmpFile';
import { createKinokoRuntime } from '../playtest/kinokoRuntime';
import { DEFAULT_PLAYTEST_COURSE_OPTIONS } from '../playtest/types';
import { buildU8, parseU8 } from '../u8';
import { decodeYaz0 } from '../yaz0';
import { MushroomController } from './mushroom';

const vertical = [0, 80, 4, 0, 2, 0, 0, 0];
const tilt = [0, 30, 4, 1, 0, 0, 0, 0];
const platform = (bends: boolean) => new MushroomController(bends, [0, 10, 0], [0, 0, 0],
  [1, 1, 1], bends ? tilt : vertical);

it('pauses at the base, tilts in degrees and repeats the top of the cycle', () => {
  const lift = platform(false), bend = platform(true);
  const heights: number[] = [];
  for (const sine of [0.5, 0, -0.5, 0, 0, 0.5, 0, -0.5]) {
    lift.step();
    bend.step();
    heights.push(Math.round(lift.pos[1]));
    expect(bend.basis[0][1]).toBeCloseTo(sine);
  }
  expect(heights).toEqual([90, 50, 10, 10, 10, 50, 90, 90]);
});

const common = 'public/data/MarioKartWii/Race/Common.szs';
const course = 'public/dev-tracks/beginner_course.szs';
const wasm = 'src/lib/playtest/wasm/kinoko.wasm';
const cap = '.scratch/retail/kinoko_course/kinoko_r.kcl';
const read = (file: string) => new Uint8Array(readFileSync(file));

it.skipIf(![common, course, wasm, cap].every(path => existsSync(path)))(
  'matches the live collision positions and tilt over a full pulse and rest', async () => {
    const entries = parseU8(decodeYaz0(read(course)));
    const entry = entries.find(e => e.path.endsWith('course.kmp'))!;
    entries.push({ type: 'file', path: entry.path.replace('course.kmp', 'kinoko_r.kcl'), data: read(cap) });
    const kmp = readKmpFile(entry.data!);
    kmp.objects = [vertical, tilt].map((settings, i) => ({
      objectId: 0x1f5 + i, extendedPresence: 0, routeIndex: 0xffff, presenceFlags: 1,
      position: { x: 0, y: 10, z: i * 5000 },
      rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, settings,
    }));
    entry.data = writeKmpFile(kmp);
    const runtime = await createKinokoRuntime({ commonArchive: read(common), wasmBinary: read(wasm) });
    try {
      runtime.loadCourse(buildU8(entries), DEFAULT_PLAYTEST_COURSE_OPTIONS);
      const lift = platform(false), bend = platform(true);
      for (let i = 0; i < 60; i++) {
        runtime.step();
        lift.step();
        bend.step();
        const a = runtime.readObjectPose!(0, 0x1f5)!;
        const b = runtime.readObjectPose!(1, 0x1f6)!;
        expect(a.pos[1], 'height at ' + i).toBeCloseTo(lift.pos[1], 2);
        expect(a.scale[0], 'pulse at ' + i).toBeCloseTo(lift.scale[0], 4);
        expect(b.basis[0][1], 'tilt at ' + i).toBeCloseTo(bend.basis[0][1], 3);
      }
    } finally {
      runtime.dispose();
    }
  },
);
