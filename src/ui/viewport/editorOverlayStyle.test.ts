import { describe, expect, it } from 'vitest';
import {
  brightenOverlayColor,
  editorLineStyles,
  editorMarkerStyles,
  editorSelectionColor,
  lineKindForSection,
  markerDistanceScale,
  markerKindForSection,
} from '../../../vendor/noclip.website/src/MarioKartWii/EditorOverlayStyle';

const SECTIONS = ['KTPT', 'ENPT', 'ITPT', 'CKPT', 'JGPT', 'POTI', 'AREA', 'CNPT', 'MSPT', 'CAME', 'GOBJ'];

describe('editor overlay style', () => {
  it('gives every KMP section its own marker shape or colour', () => {
    const looks = new Set(SECTIONS.map((section) => {
      const style = editorMarkerStyles[markerKindForSection(section)];
      return `${style.shape}|${style.color.join(',')}`;
    }));
    expect(looks.size).toBe(SECTIONS.length);
  });

  it('keeps markers small and screen-sized', () => {
    for (const style of Object.values(editorMarkerStyles)) {
      expect(style.size).toBeGreaterThan(0);
      expect(style.size).toBeLessThanOrEqual(8);
    }
  });

  it('draws thin route lines with direction arrows on driving routes', () => {
    for (const style of Object.values(editorLineStyles)) expect(style.width).toBeLessThanOrEqual(2.5);
    expect(editorLineStyles[lineKindForSection('ENPT')].arrow).toBe(true);
    expect(editorLineStyles[lineKindForSection('ITPT')].arrow).toBe(true);
    expect(lineKindForSection('UNKNOWN')).toBe('guide');
  });

  it('selects in orange and brightens on hover without overflowing', () => {
    expect(editorSelectionColor[0]).toBe(1);
    expect(editorSelectionColor[1]).toBeGreaterThan(editorSelectionColor[2]);
    const bright = brightenOverlayColor([0.2, 0.4, 0.9, 0.95]);
    expect(bright[0]).toBeGreaterThan(0.2);
    expect(Math.max(...bright)).toBeLessThanOrEqual(1);
  });

  it('shrinks distant markers but never below the floor', () => {
    expect(markerDistanceScale(100)).toBe(1);
    expect(markerDistanceScale(1e9)).toBeCloseTo(0.62);
    expect(markerDistanceScale(0)).toBe(1);
  });
});
