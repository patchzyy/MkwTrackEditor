import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { importCollision } from '../importCollision/fromModel';
import { importModelFiles } from '../modelImport';
import { buildU8, parseU8 } from '../u8';
import { decodeYaz0 } from '../yaz0';
import { createKinokoRuntime } from './kinokoRuntime';
import { DEFAULT_PLAYTEST_COURSE_OPTIONS, NEUTRAL_PLAYTEST_INPUT, PLAYTEST_VISUAL_FLAGS } from './types';

const common = 'public/data/MarioKartWii/Race/Common.szs';
const course = 'public/dev-tracks/beginner_course.szs';
const wasm = 'src/lib/playtest/wasm/kinoko.wasm';
const read = (path: string) => new Uint8Array(readFileSync(path));

it.skipIf(![common, course, wasm].every(path => existsSync(path)))('drives on collision generated from an imported OBJ', async () => {
  const runtime = await createKinokoRuntime({ commonArchive: read(common), wasmBinary: read(wasm) });
  try {
    const source = read(course);
    runtime.loadCourse(source, DEFAULT_PLAYTEST_COURSE_OPTIONS);
    runtime.step();
    const { x, y, z } = runtime.readKartState().position;
    const floor = Math.round(y - 120);
    const obj = [
      'o Road',
      ...[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([i, j]) => ['v', x + i * 30000, floor, z + j * 30000].join(' ')),
      'f 1 2 3', 'f 3 2 4',
    ].join('\n');
    const model = await importModelFiles([new File([obj], 'Road.obj')]);
    const entries = parseU8(decodeYaz0(source));
    entries.find(entry => entry.path.endsWith('course.kcl'))!.data = importCollision(model, 1, [0]).bytes;
    runtime.loadCourse(buildU8(entries), DEFAULT_PLAYTEST_COURSE_OPTIONS);
    for (let frame = 0; frame < 600 && runtime.readRaceState().stage !== 'race'; frame++) runtime.step();
    runtime.setInput({ ...NEUTRAL_PLAYTEST_INPUT, accelerate: true });
    for (let frame = 0; frame < 150; frame++) runtime.step();
    const kart = runtime.readKartState();
    expect(runtime.readRaceState().stage).toBe('race');
    expect(runtime.readKartVisualState().flags & PLAYTEST_VISUAL_FLAGS.ground).toBeTruthy();
    expect(Math.abs(kart.position.y - floor)).toBeLessThan(150);
    expect(Math.hypot(kart.position.x - x, kart.position.z - z)).toBeGreaterThan(1000);
  } finally {
    runtime.dispose();
  }
}, 30_000);
