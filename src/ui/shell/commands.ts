import type { MenuItem } from '../components/Menu';
import type { ShellMenu } from './MenuBar';

export interface EditorCommand extends MenuItem {
  label: string;
  group: string;
  key: string;
}

export function searchCommands(menus: readonly ShellMenu[], query: string): EditorCommand[] {
  const words = query.toLowerCase().trim().split(/\s+/);
  const matches: EditorCommand[] = [];
  for (const menu of menus) {
    for (const section of menu.sections) {
      const group = [menu.label, section.title].filter(Boolean).join(' / ');
      for (const item of section.items) {
        if (typeof item.label !== 'string' || !item.onSelect || item.id === 'commands') continue;
        const search = [group, item.label, item.shortcut, item.id.replaceAll('-', ' ')].join(' ').toLowerCase();
        if (words.every(word => search.includes(word))) {
          matches.push({ ...item, label: item.label, group, key: [menu.id, section.id, item.id].join('/') });
        }
      }
    }
  }
  const rank = (cmd: EditorCommand) => Number(!!cmd.disabled) * 2 + Number(!cmd.label.toLowerCase().startsWith(words[0]));
  return matches.sort((a, b) => rank(a) - rank(b));
}
