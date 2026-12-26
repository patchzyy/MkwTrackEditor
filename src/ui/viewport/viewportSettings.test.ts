import { describe, expect, it } from 'vitest';
import {
  CAMERA_SPEED_LEVELS,
  DEFAULT_CAMERA_SPEED,
  ORTHO_VIEW_ANGLES,
  cameraSpeedValue,
  effectiveLighting,
  sceneViewMode,
  snapChangedAxes,
  snapValue,
} from './viewportSettings';

describe('viewport view modes', () => {
  it('draws collision only in the collision lit mode, on any projection', () => {
    expect(sceneViewMode('normal', 'collision')).toBe('dev');
    expect(sceneViewMode('topdown', 'collision')).toBe('dev');
    expect(sceneViewMode('topdown', 'lit')).toBe('topdown');
    expect(sceneViewMode('front', 'wireframe')).toBe('front');
  });

  it('temporarily restores normal lighting for Play and Game view', () => {
    for (const mode of ['unlit', 'collision', 'wireframe'] as const) {
      expect(effectiveLighting(mode, true, false)).toBe('lit');
      expect(effectiveLighting(mode, false, true)).toBe('lit');
      expect(effectiveLighting(mode, false, false)).toBe(mode);
    }
  });

  it('has camera angles for every orthographic view', () => {
    for (const view of ['topdown', 'front', 'side', 'ortho']) expect(ORTHO_VIEW_ANGLES[view]).toHaveLength(2);
  });
});

describe('grid snapping', () => {
  it('rounds to the nearest step and leaves a zero step alone', () => {
    expect(snapValue(149, 100)).toBe(100);
    expect(snapValue(151, 100)).toBe(200);
    expect(snapValue(-26, 50)).toBe(-50);
    expect(snapValue(12.3, 0)).toBe(12.3);
  });

  it('snaps only the axes the drag moved', () => {
    const start = { x: 13, y: 7, z: -3 };
    expect(snapChangedAxes({ x: 61, y: 7, z: -3 }, start, 50)).toEqual({ x: 50, y: 7, z: -3 });
    expect(snapChangedAxes({ x: 61, y: 7, z: 124 }, start, 50)).toEqual({ x: 50, y: 7, z: 100 });
  });
});

describe('camera speed', () => {
  it('maps the default step to noclip\'s default speed and clamps out-of-range steps', () => {
    expect(cameraSpeedValue(DEFAULT_CAMERA_SPEED)).toBe(60);
    expect(cameraSpeedValue(0)).toBe(CAMERA_SPEED_LEVELS[0]);
    expect(cameraSpeedValue(99)).toBe(CAMERA_SPEED_LEVELS[CAMERA_SPEED_LEVELS.length - 1]);
  });
});
