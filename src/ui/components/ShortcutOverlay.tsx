import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { IconButton } from './Button';
import { KbdSequence } from './Tooltip';

export interface ShortcutEntry {
  keys: string;
  description: string;
}

export interface ShortcutGroup {
  title: string;
  entries: ShortcutEntry[];
}

/** The editor's global keyboard map, as shown by the `?` overlay. */
export const EDITOR_SHORTCUTS: ShortcutGroup[] = [
  {
    title: 'File',
    entries: [
      { keys: 'Ctrl+O', description: 'Open a track' },
      { keys: 'Ctrl+K', description: 'Find a command' },
      { keys: 'Ctrl+S', description: 'Export the track' },
      { keys: 'Ctrl+Alt+R', description: 'Refresh the viewport from your edits' },
      { keys: 'Ctrl+Z', description: 'Undo' },
      { keys: 'Ctrl+Shift+Z', description: 'Redo' },
      { keys: 'Ctrl+Y', description: 'Redo (alternative)' },
    ],
  },
  {
    title: 'Selection',
    entries: [
      { keys: 'Click', description: 'Select what is under the cursor: a marker, an object or a piece of the track' },
      { keys: 'Ctrl+Click', description: 'Add to or remove from the selection' },
      { keys: 'Drag', description: 'Marquee-select in the viewport' },
      { keys: 'Right-click', description: 'Actions for what is under the cursor' },
      { keys: 'Ctrl+A', description: 'Select everything' },
      { keys: 'Esc', description: 'Deselect, or go back to the Select tool' },
      { keys: 'Ctrl+C', description: 'Copy the selection' },
      { keys: 'Ctrl+V', description: 'Paste' },
      { keys: 'Ctrl+D', description: 'Duplicate the selection' },
      { keys: 'Delete', description: 'Delete the selection' },
      { keys: 'Ctrl+L', description: 'Fill the gap between two matching objects' },
    ],
  },
  {
    title: 'Tools',
    entries: [
      { keys: 'Q', description: 'Select tool' },
      { keys: 'Shift+P', description: 'Draw path: click the track to add route points' },
      { keys: 'Shift+C', description: 'Draw checkpoints: drag across the track' },
      { keys: 'W', description: 'Move · drag the object itself to follow collision' },
      { keys: 'Y', description: 'Drop selection onto collision below' },
      { keys: 'Alt+Click', description: 'Place the chosen object or pick one' },
      { keys: 'Alt+Drag', description: 'Drag a copy of an object' },
      { keys: 'E', description: 'Rotate' },
      { keys: 'R', description: 'Scale' },
      { keys: 'Drag', description: 'Scrub any number field left or right' },
      { keys: 'Shift+Drag', description: 'Scrub in fine steps' },
      { keys: 'Ctrl+Drag', description: 'Scrub in coarse steps' },
    ],
  },
  {
    title: 'View',
    entries: [
      { keys: 'F', description: 'Focus the selection' },
      { keys: 'Right-drag', description: 'Look around' },
      { keys: 'RMB+WASD', description: 'Fly through the track' },
      { keys: 'Middle-drag', description: 'Pan' },
      { keys: 'Alt+Left-drag', description: 'Orbit from empty space' },
      { keys: 'G', description: 'Toggle Game view to hide editor helpers' },
      { keys: 'H', description: 'Hide the selection' },
      { keys: 'Alt+H', description: 'Show everything hidden' },
      { keys: '[ ]', description: 'Smaller / larger piece of the track per click' },
      { keys: 'Ctrl+Space', description: 'Open or fold the bottom drawer' },
    ],
  },
  {
    title: 'Play',
    entries: [
      { keys: 'Alt+P', description: 'Drive the track' },
      { keys: 'Esc', description: 'Stop driving' },
    ],
  },
  {
    title: 'Blender navigation',
    entries: [
      { keys: 'Right-click', description: 'Select in Blender 2.7; modern Blender uses left-click' },
      { keys: 'MMB', description: 'Orbit around the view pivot' },
      { keys: 'Shift+MMB', description: 'Pan the view' },
      { keys: 'Ctrl+MMB', description: 'Zoom (or use the mouse wheel)' },
      { keys: 'Numpad 1 / 3 / 7', description: 'Front / right / top view; Ctrl shows the opposite' },
      { keys: 'Numpad 5', description: 'Toggle perspective / orthographic projection' },
      { keys: 'Numpad 2 / 4 / 6 / 8', description: 'Orbit in 15° steps; Ctrl or Shift pans' },
      { keys: 'Numpad 9', description: 'View from the opposite side' },
      { keys: 'Numpad + / −', description: 'Zoom in / out' },
      { keys: 'Numpad .', description: 'Frame the selection and set the orbit pivot' },
      { keys: 'Home', description: 'Frame the whole track' },
    ],
  },
  {
    title: 'Shader graph',
    entries: [
      { keys: 'Right-drag', description: 'Pan the graph (middle-drag and Space+Drag too)' },
      { keys: 'Right-click', description: 'Add a node, or a node/wire menu over one' },
      { keys: 'Double-click', description: 'Open the add-node menu on empty space' },
      { keys: 'Double-click a wire', description: 'Add a reroute dot to bend the wire' },
      { keys: 'Wheel', description: 'Zoom about the cursor (trackpad scroll pans, pinch zooms)' },
      { keys: 'Drag', description: 'Marquee-select on empty space' },
      { keys: 'F', description: 'Frame the selection, or everything' },
      { keys: 'Home', description: 'Frame the whole graph' },
      { keys: 'Alt+Click', description: 'Break the wires on a pin' },
      { keys: 'Shift+Click', description: 'Add a node to the selection' },
      { keys: 'Ctrl+Drag', description: 'Snap moved nodes to the grid' },
      { keys: 'Ctrl+A', description: 'Select every node' },
      { keys: 'Ctrl+D', description: 'Duplicate the selected nodes' },
      { keys: 'Ctrl+C', description: 'Copy the selected nodes as JSON' },
      { keys: 'Ctrl+V', description: 'Paste nodes' },
      { keys: 'Ctrl+Z', description: 'Undo a graph change' },
      { keys: 'Ctrl+Y', description: 'Redo a graph change' },
      { keys: 'Delete', description: 'Delete the selected nodes or wire' },
    ],
  },
  {
    title: 'Interface',
    entries: [
      { keys: '?', description: 'Show or hide this sheet' },
      { keys: 'Esc', description: 'Close menus and popovers' },
      { keys: 'Double-click', description: 'Reset a dock handle to its default size' },
    ],
  },
];

/** Modal sheet listing every keyboard shortcut. Focus is trapped until it is closed. */
export function ShortcutOverlay({ open, onClose, groups = EDITOR_SHORTCUTS }: { open: boolean; onClose: () => void; groups?: ShortcutGroup[] }) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    setQuery('');
    searchRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === '?') {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>('button, [href], input, select, [tabindex]:not([tabindex="-1"])');
      if (!focusable || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;
  const needle = query.trim().toLowerCase();
  const matches = groups.map(group => ({
    ...group,
    entries: group.entries.filter(entry => `${group.title} ${entry.keys} ${entry.description}`.toLowerCase().includes(needle)),
  })).filter(group => group.entries.length);

  return (
    <div className="uiShortcutScrim" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <div ref={dialogRef} className="uiShortcutSheet" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onKeyDown={event => event.stopPropagation()}>
        <header className="uiShortcutHeader">
          <h2>Keyboard shortcuts</h2>
          <input ref={searchRef} type="search" aria-label="Search shortcuts" placeholder="Search keys or actions" value={query} onChange={event => setQuery(event.target.value)} />
          <IconButton icon={<X size={15} />} tooltip="Close" variant="ghost" onClick={onClose} />
        </header>
        <div className="uiShortcutColumns">
          {matches.length === 0 && <span role="status">No matching shortcuts</span>}
          {matches.map((group) => (
            <section className="uiShortcutGroup" key={group.title}>
              <h3>{group.title}</h3>
              <dl>
                {group.entries.map((entry) => (
                  <div className="uiShortcutRow" key={`${group.title}-${entry.keys}-${entry.description}`}>
                    <dt>
                      <KbdSequence shortcut={entry.keys} />
                    </dt>
                    <dd>{entry.description}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
