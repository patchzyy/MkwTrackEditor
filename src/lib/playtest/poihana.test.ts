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
const poihana = 0x197;
const read = (path: string) => new Uint8Array(readFileSync(path));

it.skipIf(![common, course, wasm].every(path => existsSync(path)))(
  'chases the kart from the edge of Luigi Circuit and throws it into the air', async () => {
    const entries = parseU8(decodeYaz0(read(course)));
    const entry = entries.find(e => e.path.endsWith('course.kmp'))!;
    const kmp = readKmpFile(entry.data!);
    const { x, y, z } = kmp.startPoints[0].position;
    // Inside the detection box, far enough away to reach the kart after the countdown.
    kmp.objects = [{
      objectId: poihana, extendedPresence: 0, routeIndex: 0xffff, presenceFlags: 1,
      position: { x: x - 2100, y: y + 550, z: z - 6950 },
      rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
      settings: [0, 8500, 0, 0, 0, 0, 0, 0],
    }];
    entry.data = writeKmpFile(kmp);

    const runtime = await createKinokoRuntime({ commonArchive: read(common), wasmBinary: read(wasm) });
    try {
      runtime.loadCourse(buildU8(entries), DEFAULT_PLAYTEST_COURSE_OPTIONS);
      const bird = () => runtime.readObjectPose!(0, poihana)!;
      expect(runtime.readObjectPose!(0, 0x144)).toBeNull();
      expect(runtime.readObjectPose!(1, poihana)).toBeNull();
      const advance = (n: number) => {
        for (let i = 0; i < n; i++) runtime.step();
      };
      advance(30);
      const pause = bird().frame;
      advance(18);
      expect(bird().frame).toBe(pause);
      advance(1);
      expect(bird().frame).toBeCloseTo(pause + 2.7);

      const ground = runtime.readKartState().position.y;
      for (let i = 0; i < 500 && bird().state === 0; i++) runtime.step();
      expect(bird()).toMatchObject({ state: 1, frame: 0 });
      expect(runtime.readRaceState().stage).toBe('race');
      advance(10);
      const kart = runtime.readKartState();
      expect(kart.airborne).toBe(true);
      expect(kart.position.y).toBeGreaterThan(ground + 300);
      advance(70);
      expect(bird()).toMatchObject({ state: 1, frame: 80 });
      advance(1);
      expect(bird().state).toBe(0);

      kmp.objects[0].presenceFlags = 7 | (1 << 3) | (1 << 6) | (1 << 9);
      entry.data = writeKmpFile(kmp);
      entries.push({ type: 'file', path: './enable.cobj', data: new Uint8Array([1]) });
      const archive = buildU8(entries);
      runtime.loadCourse(archive, { ...DEFAULT_PLAYTEST_COURSE_OPTIONS, retroRewind: true });
      expect(runtime.objectActive!(0)).toBe(false);
      advance(550);
      expect(runtime.readKartState().airborne).toBe(false);
      expect(bird().state).toBe(0);
      runtime.loadCourse(archive, { ...DEFAULT_PLAYTEST_COURSE_OPTIONS, retroRewind: false });
      expect(runtime.objectActive!(0)).toBe(true);
      for (let i = 0; i < 550 && bird().state === 0; i++) runtime.step();
      expect(bird().state).toBe(1);
    } finally {
      runtime.dispose();
    }
  }, 30_000,
);
