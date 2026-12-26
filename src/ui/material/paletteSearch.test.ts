import { describe, expect, it } from 'vitest';
import { COMMON_PALETTE_KEYS, searchPalette, type PaletteEntry } from './paletteSearch';

function entry(type: string, group: PaletteEntry['group'], keywords: string[] = []): PaletteEntry {
  return { key: `node:${type}`, kind: 'node', ref: type, title: type, summary: '', keywords, group, groupTitle: String(group), order: 0 };
}

const ENTRIES = [
  entry('texture', 'textures', ['picture']),
  entry('constant', 'inputs', ['tint', 'paint']),
  entry('multiply', 'maths'),
  entry('panner', 'coordinates', ['scroll', 'conveyor']),
  entry('oneMinus', 'maths', ['invert']),
];

describe('searchPalette', () => {
  it('leads with the common nodes when nothing is typed', () => {
    const sections = searchPalette(ENTRIES, '', [], [], COMMON_PALETTE_KEYS);
    expect(sections[0].title).toBe('Common');
    expect(sections[0].entries.map((item) => item.ref)).toEqual(['texture', 'constant', 'multiply', 'panner']);
  });

  it('keeps a common node out of Recent', () => {
    const sections = searchPalette(ENTRIES, '', ['node:texture', 'node:oneMinus'], [], COMMON_PALETTE_KEYS);
    expect(sections[1]).toEqual({ title: 'Recent', entries: [ENTRIES[4]] });
  });

  it('finds nodes by plain words', () => {
    expect(searchPalette(ENTRIES, 'conveyor')[0].entries[0].ref).toBe('panner');
    expect(searchPalette(ENTRIES, 'tint')[0].entries[0].ref).toBe('constant');
  });

  it('shows no Common section while searching', () => {
    expect(searchPalette(ENTRIES, 'picture', [], [], COMMON_PALETTE_KEYS).map((section) => section.title)).toEqual(['Results']);
  });
});
