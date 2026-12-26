import { describe, expect, it } from 'vitest';
import { OBJECT_SETTING_BLOCKS, objectSettingFields, unmappedSettingSlots } from './objectSettingSchemas';

describe('object setting schemas', () => {
  it('only offers movement controls supported by the selected mushroom', () => {
    const labels = (id: number) => objectSettingFields('Bouncy mushroom', id).map(field => field.label);
    expect(labels(0x1f5)).toEqual(['Appearance', 'Vertical travel', 'Period', 'Starting frame', 'Pause at base']);
    expect(labels(0x1f6)).toEqual(['Appearance', 'Maximum tilt', 'Period', 'Starting frame']);
    expect(objectSettingFields('Green mushroom', 0x1fa).map(field => field.label)).toEqual(['Appearance']);
  });

  it('names every field in plain words, never as a slot number or section code', () => {
    for (const block of OBJECT_SETTING_BLOCKS) {
      for (const field of block.fields) {
        expect(field.index).toBeGreaterThanOrEqual(0);
        expect(field.index).toBeLessThan(8);
        expect(field.label, `${block.title}`).not.toMatch(/^setting \d/i);
        expect(field.label, `${block.title}`).not.toMatch(/\b(ENPH|ENPT|KCL|GOBJ|POTI)\b/);
        expect(field.label.charAt(0)).toBe(field.label.charAt(0).toUpperCase());
      }
    }
  });

  it('picks the variant-specific block for an object id', () => {
    expect(objectSettingFields('Flame Jet', 0x216).map((field) => field.label)).toContain('Time outside lava');
    expect(objectSettingFields('Flame Jet', 0x1fd).map((field) => field.label)).not.toContain('Time outside lava');
    expect(objectSettingFields('Fire Bar', 0x1a1).map((field) => field.label)).toContain('Radius');
    expect(objectSettingFields('Fire Bar', 0x1a0).map((field) => field.label)).toContain('Number of arms');
  });

  it('combines the shared block with the variant block', () => {
    const itemBox = objectSettingFields('Item Box', 0xc9).map((field) => field.label);
    expect(itemBox).toEqual(expect.arrayContaining(['Player item', 'CPU item', 'Start speed', 'Shadow']));
  });

  it('names both traffic speeds alongside the car color or truck texture', () => {
    for (const id of [0xd0, 0xd1, 0xde, 0xf3]) {
      const fields = objectSettingFields('Traffic Vehicle', id);
      expect(fields.slice(0, 3).map(({ index, label }) => [index, label])).toEqual([
        [0, 'Route start point'], [1, 'Local speed'], [2, 'Highway speed'],
      ]);
      if (id === 0xd1) expect(fields[3].label).toBe('Car color');
      if (id === 0xd0) expect(fields[3].label).toBe('Truck texture');
    }
  });

  it('returns nothing for objects without settings and reports the slots nothing explains', () => {
    expect(objectSettingFields('Lens Flare', 0x1f)).toEqual([]);
    expect(objectSettingFields(undefined, 0x65)).toEqual([]);
    expect(unmappedSettingSlots(objectSettingFields('Penguin', 0x82))).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('pulls units out of labels', () => {
    const podoboo = objectSettingFields('Podoboo', 0);
    expect(podoboo[0]).toMatchObject({ label: 'Start delay', unit: 'frames' });
  });
});
