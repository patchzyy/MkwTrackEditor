import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readKmpFile, writeKmpFile } from '../kmpFile';
import { buildU8, parseU8 } from '../u8';
import { decodeYaz0 } from '../yaz0';
import { createKinokoRuntime } from './kinokoRuntime';
import { DEFAULT_PLAYTEST_COURSE_OPTIONS, NEUTRAL_PLAYTEST_INPUT, type PlaytestRuntime } from './types';

const common = 'public/data/MarioKartWii/Race/Common.szs';
const course = 'public/dev-tracks/beginner_course.szs';
const wasm = 'src/lib/playtest/wasm/kinoko.wasm';
const read = (file: string) => new Uint8Array(readFileSync(file));

async function play(run: (runtime: PlaytestRuntime) => void) {
  const runtime = await createKinokoRuntime({ commonArchive: read(common), wasmBinary: read(wasm) });
  try {
    runtime.loadCourse(read(course), DEFAULT_PLAYTEST_COURSE_OPTIONS);
    run(runtime);
  } finally {
    runtime.dispose();
  }
}

function use(runtime: PlaytestRuntime, stickY = 0) {
  runtime.setInput({ ...NEUTRAL_PLAYTEST_INPUT, item: true, stickY });
  runtime.step();
  runtime.setInput(NEUTRAL_PLAYTEST_INPUT);
  runtime.step();
}

function emptySlot(runtime: PlaytestRuntime) {
  runtime.setInput(NEUTRAL_PLAYTEST_INPUT);
  for (let i = 0; i < 500 && runtime.readRaceState().stage !== 'race'; i++) runtime.step();
  expect(runtime.readRaceState().stage).toBe('race');
  for (let i = 0; i < 3; i++) use(runtime);
  expect(runtime.readKartState().item).toMatchObject({ id: 20, count: 0 });
}

describe.skipIf(![common, course, wasm].every(path => existsSync(path)))('Play item boxes', () => {
  it('respects countdown, slot occupancy, single and triple counts and mixed rewards', () => play(runtime => {
    use(runtime);
    runtime.collectItemBox!(1);
    expect(runtime.readKartState().mushrooms).toBe(3);
    const rewards = [
      [4], [2], [4], [5], [9], [16], [2, 4], [0], [6], [1], [11], [14], [9, 4], [4], [4], [4], [4],
    ];
    for (const [setting, ids] of rewards.entries()) {
      runtime.restart();
      emptySlot(runtime);
      runtime.collectItemBox!(setting);
      const { item, mushrooms } = runtime.readKartState();
      expect(ids, `setting ${setting}`).toContain(setting === 11 ? item!.activeId : item!.id);
      const count = setting === 11 ? 0 : setting === 3 || setting === 5 ? 3 : 1;
      expect(item!.count).toBe(count);
      expect(mushrooms).toBe(item!.id === 4 || item!.id === 5 ? count : 0);
    }
  }), 30_000);

  it('deploys three orbiting shells, then fires one per press and clears the course on restart', () => play(runtime => {
    emptySlot(runtime);
    runtime.collectItemBox!(5);
    use(runtime);
    expect(runtime.readKartState().hazards).toHaveLength(3);
    for (const count of [2, 1, 0]) {
      use(runtime);
      expect(runtime.readKartState().item!.count).toBe(count);
    }
    runtime.restart();
    expect(runtime.readKartState().hazards).toHaveLength(0);
  }), 30_000);

  it('applies timed power-ups, then clears them on restart', () => play(runtime => {
    for (const [setting, id, duration] of [[4, 9, 450], [10, 11, 450], [11, 14, 600]]) {
      emptySlot(runtime);
      runtime.collectItemBox!(setting);
      if (setting !== 11) use(runtime);
      const item = runtime.readKartState().item!;
      expect(item.activeId).toBe(id);
      expect(item.frames).toBe(duration - (setting === 11 ? 0 : 1));
      runtime.collectItemBox!(1);
      expect(runtime.readKartState().item).toMatchObject({ id: 2, activeId: id });
      for (let i = 0; i < 10; i++) runtime.step();
      expect(runtime.readKartState().item!.frames).toBe(item.frames - 10);
      runtime.restart();
      expect(runtime.readKartState().item).toMatchObject({ activeId: 20, frames: 0 });
    }
  }), 30_000);

  it('drops a bomb behind the stationary kart and loses the subsequent item in the blast', () => play(runtime => {
    emptySlot(runtime);
    for (let i = 0; i < 400 && runtime.readKartState().speed > 1; i++) runtime.step();
    runtime.collectItemBox!(8);
    use(runtime, -1);
    expect(runtime.readKartState().hazards![0]).toMatchObject({ id: 6, exploding: false });
    runtime.collectItemBox!(1);
    expect(runtime.readKartState().item!.id).toBe(2);
    for (let i = 0; i < 90; i++) runtime.step();
    expect(runtime.readKartState().hazards![0]).toMatchObject({ id: 6, exploding: true });
    expect(runtime.readKartState().item!.id).toBe(20);
  }), 30_000);

  it('filters red shell routes only on marked Retro Rewind courses', () => play(runtime => {
    const entries = parseU8(decodeYaz0(read(course)));
    const entry = entries.find(e => e.path.endsWith('course.kmp'))!;
    const kmp = readKmpFile(entry.data!);
    const { position, rotation } = kmp.startPoints[0];
    const dx = Math.sin(rotation.y * Math.PI / 180);
    const dz = Math.cos(rotation.y * Math.PI / 180);
    kmp.itemPoints = [-2000, 3500].map(offset => ({
      position: { x: position.x + dx * 3200 + dz * offset, y: position.y, z: position.z + dz * 3200 - dx * offset },
      range: 1, setting1: 0, setting2: 0,
    }));
    const end = Array(6).fill(255);
    kmp.itemGroups = [2, 0].map((linkFlags, start) => ({ start, length: 1, prev: end, next: end, linkFlags }));
    entry.data = writeKmpFile(kmp);
    const lateral = (retroRewind: boolean) => {
      runtime.loadCourse(buildU8(entries), { ...DEFAULT_PLAYTEST_COURSE_OPTIONS, retroRewind });
      emptySlot(runtime);
      runtime.collectItemBox!(9);
      use(runtime);
      const { velocity, id } = runtime.readKartState().hazards![0];
      expect(id).toBe(1);
      return velocity.x * dz - velocity.z * dx;
    };
    expect(lateral(true)).toBeLessThan(0);
    entries.push({ type: 'file', path: 'enable.rgrp', data: new Uint8Array([1]) });
    expect(lateral(false)).toBeLessThan(0);
    expect(lateral(true)).toBeGreaterThan(0);
  }), 30_000);
});
