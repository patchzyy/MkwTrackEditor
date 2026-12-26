import { describe, expect, it } from 'vitest';
import { clampStudioSize, defaultStudioLayout, parseStudioLayout, STUDIO_LAYOUT_LIMITS } from './studioLayout';

describe('studio layout', () => {
  it('starts with the viewport-first defaults when nothing is stored', () => {
    expect(parseStudioLayout(null)).toEqual(defaultStudioLayout);
    expect(parseStudioLayout('junk')).toEqual(defaultStudioLayout);
  });

  it('keeps stored sizes inside their limits and drops values of the wrong type', () => {
    const layout = parseStudioLayout({ leftWidth: 5, detailsWidth: 99999, graphHeight: 'tall', leftCollapsed: true, leftTab: 'animations' });
    expect(layout.leftWidth).toBe(STUDIO_LAYOUT_LIMITS.left.min);
    expect(layout.detailsWidth).toBe(STUDIO_LAYOUT_LIMITS.details.max);
    expect(layout.graphHeight).toBe(defaultStudioLayout.graphHeight);
    expect(layout.leftCollapsed).toBe(true);
    expect(layout.detailsCollapsed).toBe(false);
    expect(layout.leftTab).toBe('animations');
    expect(parseStudioLayout({ leftTab: 'nodes' }).leftTab).toBe('materials');
  });

  it('clamps a dragged size and survives NaN', () => {
    expect(clampStudioSize('left', 300.4)).toBe(300);
    expect(clampStudioSize('graph', Number.NaN)).toBe(STUDIO_LAYOUT_LIMITS.graph.initial);
  });

  it('restores a supported camera speed and keeps older layouts usable', () => {
    expect(parseStudioLayout({ cameraSpeed: 0.1 }).cameraSpeed).toBe(0.1);
    for (const cameraSpeed of [undefined, 0, -1, 100, '2', NaN]) {
      expect(parseStudioLayout({ cameraSpeed }).cameraSpeed).toBe(1);
    }
  });
});
