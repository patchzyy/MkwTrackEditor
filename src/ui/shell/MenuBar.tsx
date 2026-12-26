import { Route } from 'lucide-react';
import { useRef, useState } from 'react';
import { MenuSurface, type MenuSection } from '../components/Menu';
import { Toggle } from '../components/Toggle';
import { useRrFeatures } from '../rrFeatures';

export interface ShellMenu {
  id: string;
  label: string;
  sections: MenuSection[];
}

/**
 * The window's menu bar: File, Edit, View, Window, Help, with the track name in the middle. Like a
 * desktop menu bar, once one menu is open, hovering another title switches to it.
 */
export function MenuBar({ menus, trackName, unsaved, onChangeRrFeatures }: {
  menus: ShellMenu[];
  trackName: string | null;
  unsaved: boolean;
  onChangeRrFeatures: (enabled: boolean) => void;
}) {
  const rrFeatures = useRrFeatures();
  const [openId, setOpenId] = useState<string | null>(null);
  const openIdRef = useRef(openId);
  openIdRef.current = openId;
  // The surface closes on any outside press, including one on its own title, just before the
  // title's handler runs; remembering that close stops the same press from reopening it.
  const closedRef = useRef<{ id: string | null; at: number }>({ id: null, at: 0 });
  const triggers = useRef(new Map<string, HTMLButtonElement>());
  const open = openId ? menus.find((menu) => menu.id === openId) ?? null : null;
  const rect = openId ? triggers.current.get(openId)?.getBoundingClientRect() : undefined;

  return (
    <header className="shellMenuBar" role="menubar" aria-label="Main menu" onKeyDown={(event) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      const current = openId ?? (event.target as HTMLElement).dataset.menu;
      const index = menus.findIndex((menu) => menu.id === current);
      if (index < 0) return;
      event.preventDefault();
      const next = menus[(index + menus.length + (event.key === 'ArrowRight' ? 1 : -1)) % menus.length];
      triggers.current.get(next.id)?.focus();
      if (openId) setOpenId(next.id);
    }}>
      <span className="shellBrand" aria-hidden="true">
        <Route size={14} />
      </span>
      {menus.map((menu) => (
        <button
          key={menu.id}
          ref={(element) => {
            if (element) triggers.current.set(menu.id, element);
            else triggers.current.delete(menu.id);
          }}
          type="button"
          role="menuitem"
          className={openId === menu.id ? 'shellMenuTitle isOpen' : 'shellMenuTitle'}
          aria-haspopup="menu"
          aria-expanded={openId === menu.id}
          data-menu={menu.id}
          onPointerDown={(event) => {
            event.preventDefault();
            event.currentTarget.focus({ preventScroll: true });
            const justClosed = closedRef.current.id === menu.id && performance.now() - closedRef.current.at < 120;
            setOpenId(justClosed || openIdRef.current === menu.id ? null : menu.id);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
              event.preventDefault();
              setOpenId(menu.id);
            }
          }}
          onPointerEnter={() => {
            if (openId && openId !== menu.id) {
              triggers.current.get(menu.id)?.focus({ preventScroll: true });
              setOpenId(menu.id);
            }
          }}
        >
          {menu.label}
        </button>
      ))}
      <div className="shellMenuBarTitle" title={trackName ? (unsaved ? `${trackName}, edited since the last export` : trackName) : undefined}>
        {trackName ?? 'No track open'}
        {unsaved && <span className="shellUnsavedDot" role="img" aria-label="Edited since the last export" />}
      </div>
      <div className="shellRrToggle" title="Show gravity fields, checkpoint music, 3D gates and lap conditions. Switching this off preserves your track data.">
        <Toggle label="Retro Rewind" checked={rrFeatures} onChange={onChangeRrFeatures} />
      </div>
      {open && rect && (
        <MenuSurface
          key={open.id}
          label={open.label}
          anchor={{ top: rect.top, left: rect.left, bottom: rect.bottom, right: rect.right }}
          sections={open.sections}
          onClose={() => {
            closedRef.current = { id: openIdRef.current, at: performance.now() };
            setOpenId(null);
          }}
          minWidth={240}
        />
      )}
    </header>
  );
}
