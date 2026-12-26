import { Check } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ShellMenu } from './MenuBar';
import { searchCommands, type EditorCommand } from './commands';
import { ShellDialog } from './ShellDialog';
import { KbdSequence } from '../components/Tooltip';

export function CommandPalette({ menus, onClose }: { menus: ShellMenu[]; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const matches = searchCommands(menus, query);
  const count = matches.filter(item => !item.disabled).length;
  const active = count ? Math.min(count - 1, index) : -1;
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest' });
  }, [active, query]);
  function run(item: EditorCommand | undefined) {
    if (!item || item.disabled) return;
    onClose();
    item.onSelect?.();
  }
  return (
    <ShellDialog title="Find a command" onClose={onClose}>
      <input
        role="combobox" aria-label="Search commands" aria-expanded="true" aria-controls="shellCommands"
        aria-activedescendant={active < 0 ? undefined : 'command-' + active}
        placeholder="Search actions, panels and shortcuts…" value={query} spellCheck={false}
        onChange={event => { setQuery(event.target.value); setIndex(0); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || !count) return;
          if (event.key === 'Enter') run(matches[active]);
          else if (event.key === 'ArrowDown') setIndex((active + 1) % count);
          else if (event.key === 'ArrowUp') setIndex((active - 1 + count) % count);
          else return;
          event.preventDefault();
        }}
      />
      <div className="shellDialogList" role="listbox" aria-label="Commands" id="shellCommands">
        {!matches.length && <p>No matching commands</p>}
        {matches.map((item, i) => (
          <button
            type="button" className="shellResult" role="option" aria-selected={active === i}
            id={'command-' + i} key={item.key} ref={i === active ? selected : undefined}
            disabled={item.disabled} tabIndex={-1} onClick={() => run(item)}
          >
            <small>{item.group}</small><span>{item.label}</span>
            {item.checked && <Check size={14} aria-label="Enabled" />}
            {item.disabled && item.disabledReason ? <small>{item.disabledReason}</small> : item.shortcut && <KbdSequence shortcut={item.shortcut} />}
          </button>
        ))}
      </div>
    </ShellDialog>
  );
}
