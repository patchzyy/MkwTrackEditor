// The studio's panel sizes, remembered in this browser between sessions.

import type { StudioLeftTab } from './StudioLeftPanel';

export interface StudioLayout {
  leftWidth: number;
  detailsWidth: number;
  graphHeight: number;
  leftCollapsed: boolean;
  detailsCollapsed: boolean;
  leftTab: StudioLeftTab;
  cameraSpeed: number;
}

export const STUDIO_CAMERA_SPEEDS = [0.1, 0.25, 0.5, 1, 2, 4];

export const STUDIO_LAYOUT_LIMITS = {
  left: { min: 200, max: 480, initial: 272 },
  details: { min: 280, max: 620, initial: 360 },
  graph: { min: 180, max: 2000, initial: 380 },
} as const;

const STORAGE_KEY = 'mkw.studio.layout.v2';

export const defaultStudioLayout: StudioLayout = {
  leftWidth: STUDIO_LAYOUT_LIMITS.left.initial,
  detailsWidth: STUDIO_LAYOUT_LIMITS.details.initial,
  graphHeight: STUDIO_LAYOUT_LIMITS.graph.initial,
  leftCollapsed: false,
  detailsCollapsed: false,
  leftTab: 'materials',
  cameraSpeed: 1,
};

export function clampStudioSize(which: keyof typeof STUDIO_LAYOUT_LIMITS, value: number): number {
  const limits = STUDIO_LAYOUT_LIMITS[which];
  if (!Number.isFinite(value)) return limits.initial;
  return Math.round(Math.min(limits.max, Math.max(limits.min, value)));
}

/** Reads a stored layout, keeping only values that make sense and defaulting the rest. */
export function parseStudioLayout(raw: unknown): StudioLayout {
  if (typeof raw !== 'object' || raw === null) return { ...defaultStudioLayout };
  const value = raw as Record<string, unknown>;
  const number = (key: string, which: keyof typeof STUDIO_LAYOUT_LIMITS, fallback: number) =>
    typeof value[key] === 'number' ? clampStudioSize(which, value[key] as number) : fallback;
  const tab = value.leftTab === 'textures' || value.leftTab === 'animations' || value.leftTab === 'materials' ? value.leftTab : 'materials';
  return {
    leftWidth: number('leftWidth', 'left', defaultStudioLayout.leftWidth),
    detailsWidth: number('detailsWidth', 'details', defaultStudioLayout.detailsWidth),
    graphHeight: number('graphHeight', 'graph', defaultStudioLayout.graphHeight),
    leftCollapsed: value.leftCollapsed === true,
    detailsCollapsed: value.detailsCollapsed === true,
    leftTab: tab,
    cameraSpeed: typeof value.cameraSpeed === 'number' && STUDIO_CAMERA_SPEEDS.includes(value.cameraSpeed)
      ? value.cameraSpeed : defaultStudioLayout.cameraSpeed,
  };
}

export function readStudioLayout(): StudioLayout {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return parseStudioLayout(stored ? JSON.parse(stored) : null);
  } catch {
    return { ...defaultStudioLayout };
  }
}

export function storeStudioLayout(layout: StudioLayout): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // Without storage the layout starts at its defaults next time.
  }
}
