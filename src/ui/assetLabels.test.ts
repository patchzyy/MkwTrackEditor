import { describe, expect, it } from 'vitest';
import { materialLabel, textureOptions } from './assetLabels';

describe('Asset labels', () => {
  it('uses the first meaningful texture name for a generic material', () => {
    expect(materialLabel('Material.005', ['tex1_256x256_m_a2bc86a259d8bbb5_14', 'stone_wall'], 5)).toBe('Stone wall');
    expect(materialLabel('Material.005', [], 5)).toBe('Material 6');
    expect(materialLabel('Material.005 Copy 2', ['stone_wall'], 7)).toBe('Stone wall Copy 2');
    expect(materialLabel('IceRoad', ['stone_wall'], 5)).toBe('Ice Road');
  });

  it('distinguishes texture choices and preserves the exact file names as values', () => {
    const names = ['wall_stone', 'Wall stone', 'AnyConv.com__tex1_256x256_m_020168990e325f96_14', ''];
    const options = textureOptions(names);
    expect(options.map(entry => entry.label)).toEqual(['Wall stone', 'Wall stone (2)', 'Texture 3', 'None']);
    expect(options.map(entry => entry.value)).toEqual(names);
    expect(textureOptions(names, 'missing').slice(0, names.length)).toEqual(options);
  });
});
