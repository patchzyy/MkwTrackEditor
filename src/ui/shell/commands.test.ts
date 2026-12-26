import { describe, expect, it, vi } from 'vitest';
import { searchCommands } from './commands';
import type { ShellMenu } from './MenuBar';

const onSelect = vi.fn();
const menus: ShellMenu[] = [{
  id: 'window', label: 'Window', sections: [{
    id: 'panels', title: 'Panels', items: [
      { id: 'disabled', label: 'Show issues', disabled: true, disabledReason: 'Track required', onSelect },
      { id: 'toggle-drawer', label: 'Always show drawer', checked: true, onSelect },
      { id: 'search', label: 'Show results', shortcut: 'Ctrl+R', onSelect },
      { id: 'commands', label: 'Find a command', onSelect },
      { id: 'heading', label: 'Other' },
    ],
  }],
}];

describe('command search', () => {
  it('matches words from different fields and preserves the menu action', () => {
    expect(searchCommands(menus, ' PANELS  window CTRL+R ')).toMatchObject([{ id: 'search', onSelect }]);
    expect(searchCommands(menus, 'drawer toggle')).toMatchObject([{ checked: true, id: 'toggle-drawer' }]);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('prioritizes enabled prefix matches and never offers to open itself', () => {
    const items = searchCommands(menus, 'show');
    expect(items.map(item => item.id)).toEqual(['search', 'toggle-drawer', 'disabled']);
    expect(items[2].disabledReason).toBe('Track required');
    expect(searchCommands(menus, '')).toHaveLength(3);
    expect(searchCommands(menus, 'unknown')).toHaveLength(0);
  });
});
