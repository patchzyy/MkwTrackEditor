import type { Vec3 } from '../../lib/kmp';

/** Projection half of the old `ViewMode`; `dev` is the collision Lit mode. */
export type ViewportProjection = 'normal' | 'topdown' | 'front' | 'side' | 'ortho';
export type ViewportLitMode = 'lit' | 'unlit' | 'wireframe' | 'collision';
export type SceneViewMode = ViewportProjection | 'dev';

/** The mode the scene draws in: collision replaces the course model, everything else keeps it. */
export function sceneViewMode(viewMode: ViewportProjection, litMode: ViewportLitMode): SceneViewMode {
  return litMode === 'collision' ? 'dev' : viewMode;
}

export function effectiveLighting(mode: ViewportLitMode, playing: boolean, gameView: boolean): ViewportLitMode {
  return playing || gameView ? 'lit' : mode;
}

/** OrthoCameraController orbit angles (x, y) for each orthographic view. */
export const ORTHO_VIEW_ANGLES: Record<string, readonly [number, number]> = {
  topdown: [-Math.PI * 0.5, Math.PI - 0.001],
  front: [-Math.PI * 0.5, Math.PI * 0.5],
  side: [0, Math.PI * 0.5],
  ortho: [-Math.PI * 0.75, Math.PI * 0.68],
};

export const SNAP_GRID_SIZES = [10, 50, 100, 500, 1000] as const;
export const ROTATION_SNAP_DEGREES = 15;
/** FPS key move speed per camera speed step (1-based); step 4 is noclip's default of 60. */
export const CAMERA_SPEED_LEVELS = [10, 20, 40, 60, 90, 140, 220, 350] as const;
export const DEFAULT_CAMERA_SPEED = 4;

export function snapValue(value: number, step: number): number {
  if (!(step > 0)) return value;
  return Math.round(value / step) * step;
}

/** Grid-snaps only the axes a drag actually moved, so an axis drag never nudges the other two. */
export function snapChangedAxes(position: Vec3, start: Vec3, step: number): Vec3 {
  const snap = (value: number, from: number) => (Math.abs(value - from) > 1e-6 ? snapValue(value, step) : value);
  return { x: snap(position.x, start.x), y: snap(position.y, start.y), z: snap(position.z, start.z) };
}

export function cameraSpeedValue(level: number): number {
  const index = Math.min(CAMERA_SPEED_LEVELS.length, Math.max(1, Math.round(level))) - 1;
  return CAMERA_SPEED_LEVELS[index];
}

const STORAGE_PREFIX = 'mkw.viewport.';

export function readViewportSetting(key: string, fallback: string): string {
  try {
    return globalThis.localStorage?.getItem(STORAGE_PREFIX + key) ?? fallback;
  } catch {
    return fallback;
  }
}

export function saveViewportSetting(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_PREFIX + key, value);
  } catch {
    // Private mode: the setting just does not persist.
  }
}

export function readSnapGrid(): number {
  const value = Number(readViewportSetting('snapGrid', '100'));
  return (SNAP_GRID_SIZES as readonly number[]).includes(value) ? value : 100;
}

export function readCameraSpeed(): number {
  const value = Number(readViewportSetting('cameraSpeed', String(DEFAULT_CAMERA_SPEED)));
  return Number.isInteger(value) && value >= 1 && value <= CAMERA_SPEED_LEVELS.length ? value : DEFAULT_CAMERA_SPEED;
}
