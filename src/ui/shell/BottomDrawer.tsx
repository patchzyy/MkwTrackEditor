import { ChevronDown, ChevronUp } from 'lucide-react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { IconButton } from '../components/Button';
import type { DrawerTab } from './shellLayout';
import { DockGrip } from './DockTargets';
import type { ShellLayoutApi } from './useShellLayout';

export interface DrawerTabSpec {
  id: DrawerTab;
  label: string;
  icon: ReactNode;
  /** Small count after the label (issues). */
  badge?: ReactNode;
  badgeTone?: 'default' | 'warning' | 'error';
  content: ReactNode;
  /** Kept mounted while another tab is in front, so its scroll and search survive. */
  keepMounted?: boolean;
}

/**
 * The bottom drawer: Content Browser, Camera Timeline and Issues as tabs. Folded, only the tab
 * strip shows; clicking the tab in front folds it, like Unreal's content drawer (Ctrl+Space).
 */
export function BottomDrawer({
  shell,
  tabs,
  activeTab,
  open,
  height,
  resizing,
  onClickTab,
  onToggleOpen,
  onBeginResize,
  onResetSize,
}: {
  shell: ShellLayoutApi;
  tabs: DrawerTabSpec[];
  activeTab: DrawerTab;
  open: boolean;
  height: number;
  resizing: boolean;
  onClickTab: (tab: DrawerTab) => void;
  onToggleOpen: () => void;
  onBeginResize: (event: ReactPointerEvent) => void;
  onResetSize: () => void;
}) {
  return (
    <section
      className={`shellDrawer${open ? ' isOpen' : ''}${resizing ? ' isResizing' : ''}`}
      style={open ? { height } : undefined}
      data-dock={shell.layout.drawerDock}
      aria-label="Editor drawer"
    >
      {open && (
        <div
          className="shellSplitter shellSplitterRow"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize the drawer"
          onPointerDown={onBeginResize}
          onDoubleClick={onResetSize}
        />
      )}
      <div className="shellTabStrip" role="tablist" aria-label="Drawer tabs">
        <DockGrip panel="drawer" onDock={shell.setDocking} />
        {tabs.map((tab) => {
          const selected = open && tab.id === activeTab;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              data-drawer-tab={tab.id}
              className={selected ? 'shellTab isActive' : 'shellTab'}
              onClick={() => onClickTab(tab.id)}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.badge !== undefined && tab.badge !== null && (
                <span className="shellTabBadge" data-tone={tab.badgeTone ?? 'default'}>
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
        <span className="shellTabStripSpacer" />
        <IconButton
          size="sm"
          variant="ghost"
          icon={open === (shell.layout.drawerDock === 'bottom') ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
          tooltip={open ? 'Fold the drawer away' : 'Open the drawer'}
          shortcut="Ctrl+Space"
          tooltipSide={shell.layout.drawerDock === 'top' ? 'bottom' : 'top'}
          onClick={onToggleOpen}
        />
      </div>
      {tabs.map((tab) => {
        const visible = open && tab.id === activeTab;
        if (!visible && !tab.keepMounted) return null;
        return (
          <div key={tab.id} className="shellDrawerBody" role="tabpanel" hidden={!visible} data-drawer-panel={tab.id}>
            {tab.content}
          </div>
        );
      })}
    </section>
  );
}
