import { describe, expect, it } from 'vitest';
import { DEFAULT_SHELL_LAYOUT, SIDE_MAX_WIDTH, clickDrawerTab, fitDrawerHeight, fitSideWidth, parseShellLayout, showDrawerTab } from './shellLayout';

describe('shell layout', () => {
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
