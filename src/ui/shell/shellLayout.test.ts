import { describe, expect, it } from 'vitest';
import { DEFAULT_SHELL_LAYOUT, SIDE_MAX_WIDTH, clickDrawerTab, fitDrawerHeight, fitShellLayout, fitSideWidth, parseShellLayout, showDrawerTab } from './shellLayout';

describe('shell layout', () => {
  it('keeps preferred docks when a small window temporarily stacks them', () => {
    const stored = parseShellLayout(JSON.stringify({ inspectorDock: 'left', outlinerDock: 'right', drawerDock: 'top', outlinerWidth: 450, sideWidth: 500 }));
    expect(stored.drawerDock).toBe('top');
    expect(fitShellLayout(stored, 900, 420)).toMatchObject({ split: false, drawerHeight: 218 });
    expect(fitShellLayout(stored, 1600, 900)).toMatchObject({ split: true, inspectorDock: 'left', outlinerDock: 'right', outlinerWidth: 450, sideWidth: 500 });
    const fitted = fitShellLayout(stored, 1024, 600);
    expect(fitted.split).toBe(true);
    expect(fitted.sideWidth + fitted.outlinerWidth).toBeLessThanOrEqual(1024 - 364);
    expect(fitShellLayout({ ...stored, outlinerOpen: false }, 1600, 900).split).toBe(false);
  });

  it('rejects invalid dock directions and keeps older preferences', () => {
    const layout = parseShellLayout(JSON.stringify({ sideWidth: 444, inspectorDock: 'top', outlinerDock: 1, drawerDock: ['top'], outlinerWidth: 'foo' }));
    expect(layout).toEqual({ ...DEFAULT_SHELL_LAYOUT, sideWidth: 444 });
  });

  it('keeps the viewport usable after moving to a smaller window', () => {
    expect(fitSideWidth(720, 840)).toBe(478);
    expect(fitDrawerHeight(800, 500)).toBe(298);
    expect(fitSideWidth(720, 1920)).toBe(720);
    expect(fitDrawerHeight(800, 1100)).toBe(800);
  });

  it('falls back to the default for missing or broken storage', () => {
    expect(parseShellLayout(null)).toEqual(DEFAULT_SHELL_LAYOUT);
    expect(parseShellLayout('not json')).toEqual(DEFAULT_SHELL_LAYOUT);
    expect(parseShellLayout('42')).toEqual(DEFAULT_SHELL_LAYOUT);
  });

  it('keeps valid fields, clamps sizes and rejects unknown tabs', () => {
    const layout = parseShellLayout(JSON.stringify({ sideWidth: 5000, drawerOpen: false, drawerTab: 'bogus', sideTab: 'world' }));
    expect(layout.sideWidth).toBe(SIDE_MAX_WIDTH);
    expect(layout.drawerOpen).toBe(false);
    expect(layout.drawerTab).toBe(DEFAULT_SHELL_LAYOUT.drawerTab);
    expect(layout.sideTab).toBe('world');
  });

  it('folds the drawer when its front tab is clicked, and opens another tab', () => {
    const open = { ...DEFAULT_SHELL_LAYOUT, drawerOpen: true, drawerTab: 'content' as const };
    expect(clickDrawerTab(open, 'content').drawerOpen).toBe(false);
    expect(clickDrawerTab(open, 'issues')).toMatchObject({ drawerOpen: true, drawerTab: 'issues' });
    const folded = { ...open, drawerOpen: false };
    expect(clickDrawerTab(folded, 'content')).toMatchObject({ drawerOpen: true, drawerTab: 'content' });
  });

  it('showing a tab never folds the drawer', () => {
    const open = { ...DEFAULT_SHELL_LAYOUT, drawerOpen: true, drawerTab: 'timeline' as const };
    expect(showDrawerTab(open, 'timeline')).toBe(open);
    expect(showDrawerTab({ ...open, drawerOpen: false }, 'timeline').drawerOpen).toBe(true);
  });
});
