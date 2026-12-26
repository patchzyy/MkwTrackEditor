import { describe, expect, it } from 'vitest';
import type { KmpDocument, KmpRoute } from '../kmp';
import { fixPlaytestKmp } from './courseSanitizer';

function route(index: number, rawOffset: number, points: number, smooth: number): KmpRoute {
  return {
    index,
    rawOffset,
    setting1: smooth,
    setting2: 0,
    points: Array.from({ length: points }, (_, pointIndex) => ({
      position: { x: 0, y: 0, z: 0 },
      setting1: 0,
      setting2: 0,
      rawOffset: rawOffset + 4 + pointIndex * 0x10,
      routeIndex: index,
      pointIndex,
    })),
  };
}

function kmpWith(routes: KmpRoute[]): KmpDocument {
  const original = new Uint8Array(0x100);
  for (const r of routes) {
    original[r.rawOffset + 1] = r.points.length;
    original[r.rawOffset + 2] = r.setting1;
  }
  return { original, sections: [], entities: [], pathGraphs: [], routes, warnings: [] };
}

describe('fixPlaytestKmp', () => {
  it('leaves a track without short smooth routes alone', () => {
    const kmp = kmpWith([route(0, 0x10, 3, 1), route(1, 0x50, 2, 0)]);
    expect(fixPlaytestKmp(kmp)).toEqual({ data: null, changes: [] });
  });

  it('turns two-point smooth routes into straight ones, on a copy', () => {
    const kmp = kmpWith([route(0, 0x10, 2, 1), route(1, 0x40, 4, 1), route(2, 0x90, 1, 1)]);
    const fixes = fixPlaytestKmp(kmp);
    expect(fixes.data).not.toBeNull();
    expect(fixes.data![0x10 + 2]).toBe(0);
    expect(fixes.data![0x40 + 2]).toBe(1);
    expect(fixes.data![0x90 + 2]).toBe(0);
    expect(fixes.changes).toHaveLength(2);
    expect(kmp.original[0x10 + 2]).toBe(1);
  });
});
