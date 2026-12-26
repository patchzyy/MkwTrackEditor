import { existsSync, readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { mat4 } from 'gl-matrix';
import { createKinokoRuntime } from './kinokoRuntime';
import { PlaytestKartAnimator } from './kartAnimation';
import { parsePlaytestKartDisplay, readPlaytestKartDisplayFiles } from './kartAssets';
import { DEFAULT_PLAYTEST_COURSE_OPTIONS, PLAYTEST_VEHICLES, PLAYTEST_CHARACTERS } from './types';

import { placePreviewBikePart } from './previewBike';

const course = 'public/dev-tracks/beginner_course.szs';
const read = (file: string) => new Uint8Array(readFileSync(file));
it.skipIf(!existsSync(course))('poses the bundled preview bike at rest', async () => {
  const commonArchive = read('public/data/MarioKartWii/Race/Common.szs');
  const runtime = await createKinokoRuntime({ commonArchive, wasmBinary: read('src/lib/playtest/wasm/kinoko.wasm'), onLog: () => {} });
  try {
    const vehicle = PLAYTEST_VEHICLES.Wario_Bike;
    const character = PLAYTEST_CHARACTERS.Funky_Kong;
    runtime.loadCourse(read(course), { ...DEFAULT_PLAYTEST_COURSE_OPTIONS, vehicle, character });
    const display = parsePlaytestKartDisplay(readPlaytestKartDisplayFiles(commonArchive), character, vehicle);
    const animator = new PlaytestKartAnimator({ vehicle, display });
    for (let i = 0; i < 200; i++) runtime.step();
    const pose = animator.tick(runtime.readKartVisualState(), runtime.readKartState(), runtime.readRaceState().stage);
    expect(pose.tireCount).toBe(2);
    const parts = {
      driver: pose.seat, handle: pose.handleBase, tire_f: pose.tires[0], tire_r: pose.tires[1],
      f_sus: pose.parts.get('f_sus')![0], r_sus: pose.parts.get('r_sus')![0], swingarm: pose.parts.get('swingarm')![0],
    };
    for (const [name, part] of Object.entries(parts)) {
      const expected = placePreviewBikePart(mat4.create(), pose.body, name);
      for (let i = 0; i < 16; i++) expect(expected[i], name).toBeCloseTo(part[i], 1);
    }
  } finally {
    runtime.dispose();
  }
});
