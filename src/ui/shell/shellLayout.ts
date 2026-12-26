/**
 * The level editor's dock layout, as plain data: what is open, how big, which tab is in front.
 * Pure so it can be tested; `useShellLayout` holds it in React state and persists it.
 */

export type DrawerTab = 'content' | 'timeline' | 'issues';
export type SideTab = 'details' | 'world';
export type DockSide = 'left' | 'right';
export type DockPanel = 'outliner' | 'inspector' | 'drawer';

export interface ShellLayout {
  inspectorDock: DockSide;
  outlinerDock: DockSide;
  outlinerWidth: number;
  drawerDock: 'top' | 'bottom';
  /** Width of the right column (Outliner over Details/World), in px. */
  sideWidth: number;
  sideOpen: boolean;
  /** Share of the right column the Outliner takes, 0..1. */
  outlinerShare: number;
  outlinerOpen: boolean;
  sideTab: SideTab;
  /** Height of the bottom drawer when open, in px. */
  drawerHeight: number;
  drawerOpen: boolean;
  drawerTab: DrawerTab;
}

export const SHELL_LAYOUT_STORAGE_KEY = 'mkw.shell.layout.v1';

export const SIDE_MIN_WIDTH = 280;
export const SIDE_MAX_WIDTH = 760;
export const DRAWER_MIN_HEIGHT = 140;
export const DRAWER_MAX_HEIGHT = 900;
export const OUTLINER_MIN_SHARE = 0.15;
export const OUTLINER_MAX_SHARE = 0.85;

export const DEFAULT_SHELL_LAYOUT: ShellLayout = {
  inspectorDock: 'right',
  outlinerDock: 'right',
  outlinerWidth: 300,
  drawerDock: 'bottom',
  sideWidth: 360,
  sideOpen: true,
  outlinerShare: 0.42,
  outlinerOpen: true,
  sideTab: 'details',
  drawerHeight: 260,
  drawerOpen: true,
  drawerTab: 'content',
};

const DRAWER_TABS: readonly DrawerTab[] = ['content', 'timeline', 'issues'];
const SIDE_TABS: readonly SideTab[] = ['details', 'world'];

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Keep a 360 × 200 viewport plus the two 1px gutters on each axis. */
export function fitSideWidth(width: number, frameWidth: number): number {
  return clamp(width, SIDE_MIN_WIDTH, Math.min(SIDE_MAX_WIDTH, frameWidth - 362));
}

export function fitDrawerHeight(height: number, frameHeight: number): number {
  return clamp(height, DRAWER_MIN_HEIGHT, Math.min(DRAWER_MAX_HEIGHT, frameHeight - 202));
}

function readNumber(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? clamp(value, min, max) : fallback;
}

function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function readChoice<T extends string>(value: unknown, choices: readonly T[], fallback: T): T {
  return typeof value === 'string' && (choices as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** A stored layout, with anything missing, malformed or out of range replaced by the default. */
export function parseShellLayout(raw: string | null): ShellLayout {
  if (!raw) return DEFAULT_SHELL_LAYOUT;
  let parsed: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return DEFAULT_SHELL_LAYOUT;
    parsed = value as Record<string, unknown>;
  } catch {
    return DEFAULT_SHELL_LAYOUT;
  }
  const d = DEFAULT_SHELL_LAYOUT;
  return {
    inspectorDock: readChoice(parsed.inspectorDock, ['left', 'right'], d.inspectorDock),
    outlinerDock: readChoice(parsed.outlinerDock, ['left', 'right'], d.outlinerDock),
    outlinerWidth: readNumber(parsed.outlinerWidth, d.outlinerWidth, SIDE_MIN_WIDTH, SIDE_MAX_WIDTH),
    drawerDock: readChoice(parsed.drawerDock, ['top', 'bottom'], d.drawerDock),
    sideWidth: readNumber(parsed.sideWidth, d.sideWidth, SIDE_MIN_WIDTH, SIDE_MAX_WIDTH),
    sideOpen: readBoolean(parsed.sideOpen, d.sideOpen),
    outlinerShare: readNumber(parsed.outlinerShare, d.outlinerShare, OUTLINER_MIN_SHARE, OUTLINER_MAX_SHARE),
    outlinerOpen: readBoolean(parsed.outlinerOpen, d.outlinerOpen),
    sideTab: readChoice(parsed.sideTab, SIDE_TABS, d.sideTab),
    drawerHeight: readNumber(parsed.drawerHeight, d.drawerHeight, DRAWER_MIN_HEIGHT, DRAWER_MAX_HEIGHT),
    drawerOpen: readBoolean(parsed.drawerOpen, d.drawerOpen),
    drawerTab: readChoice(parsed.drawerTab, DRAWER_TABS, d.drawerTab),
  };
}

// stack narrow layouts temporarily without changing the saved docks
export function fitShellLayout(layout: ShellLayout, width: number, height: number) {
  const canSplit = width >= SIDE_MIN_WIDTH * 2 + 364;
  const split = layout.outlinerOpen && layout.outlinerDock !== layout.inspectorDock && canSplit;
  const sideWidth = fitSideWidth(layout.sideWidth, width - (split ? SIDE_MIN_WIDTH + 2 : 0));
  const outlinerWidth = fitSideWidth(layout.outlinerWidth, width - sideWidth - 2);
  return {
    ...layout,
    sideWidth,
    outlinerWidth,
    drawerHeight: fitDrawerHeight(layout.drawerHeight, height),
    canSplit,
    split,
  };
}

/**
 * Clicking a drawer tab: the tab in front of an open drawer folds it away (Unreal's content
 * drawer); any other tab comes forward and opens the drawer.
 */
export function clickDrawerTab(layout: ShellLayout, tab: DrawerTab): ShellLayout {
  if (layout.drawerOpen && layout.drawerTab === tab) return { ...layout, drawerOpen: false };
  return { ...layout, drawerOpen: true, drawerTab: tab };
}

/** Brings a drawer tab forward and makes sure the drawer is open. */
export function showDrawerTab(layout: ShellLayout, tab: DrawerTab): ShellLayout {
  if (layout.drawerOpen && layout.drawerTab === tab) return layout;
  return { ...layout, drawerOpen: true, drawerTab: tab };
}
