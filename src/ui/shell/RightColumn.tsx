import { ListTree, PanelRightClose, SlidersHorizontal, Sun } from 'lucide-react';
import { useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { IconButton } from '../components/Button';
import type { SideTab } from './shellLayout';
import { DockGrip } from './DockTargets';
import type { ShellLayoutApi } from './useShellLayout';

/**
 * The right-hand column: the Outliner on top and the tabbed Details | World panel under it, with
 * a draggable split between them. Either half can be folded to its header.
 */
export function RightColumn({
  shell,
  outliner,
  details,
  world,
  outlinerOpen,
  outlinerShare,
  tab,
  resizing,
  onToggleOutliner,
  onChangeTab,
  onBeginSplitResize,
  onResetSplit,
  onClose,
  detailsTitle,
}: {
  shell: ShellLayoutApi;
  outliner: ReactNode;
  details: ReactNode;
  world: ReactNode;
  outlinerOpen: boolean;
  outlinerShare: number;
  tab: SideTab;
  resizing: boolean;
  onToggleOutliner: () => void;
  onChangeTab: (tab: SideTab) => void;
  onBeginSplitResize: (event: ReactPointerEvent, columnHeight: number) => void;
  onResetSplit: () => void;
  onClose: () => void;
  /** Shown after "Details" in its tab, e.g. the selection count. */
  detailsTitle?: string;
}) {
  const columnRef = useRef<HTMLDivElement | null>(null);
  const { layout } = shell;
  return (
    <div ref={columnRef} className={`shellSide${resizing ? ' isResizing' : ''}`}>
      <section
        className={outlinerOpen ? 'shellPane shellOutlinerPane' : 'shellPane shellOutlinerPane isFolded'}
        style={layout.split ? { flexBasis: layout.outlinerWidth, order: layout.outlinerDock === 'left' ? -2 : 2 } : outlinerOpen ? { flexBasis: `${outlinerShare * 100}%` } : undefined}
        aria-label="Outliner"
      >
        <header className="shellPaneHeader">
          <DockGrip panel="outliner" onDock={shell.setDocking} />
          <button type="button" className="shellPaneTitle" onClick={onToggleOutliner} aria-expanded={outlinerOpen} title={outlinerOpen ? 'Fold the Outliner' : 'Show the Outliner'}>
            <ListTree size={13} />
            Outliner
          </button>
          <span className="shellTabStripSpacer" />
          <IconButton size="sm" variant="ghost" icon={<PanelRightClose size={14} />} tooltip="Hide the side panels" tooltipSide="left" onClick={onClose} />
        </header>
        {outlinerOpen && <div className="shellPaneBody">{outliner}</div>}
      </section>
      {layout.split && (
        <div
          style={{ order: layout.outlinerDock === 'left' ? -1 : 1 }}
          className="shellSplitter shellSplitterColumn"
          role="separator" aria-orientation="vertical" aria-label="Resize the detached Outliner"
          onPointerDown={shell.beginOutlinerWidthResize}
          onDoubleClick={shell.resetOutlinerWidth}
        />
      )}
      {outlinerOpen && !layout.split && (
        <div
          className="shellSplitter shellSplitterRow"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize the Outliner"
          onPointerDown={(event) => onBeginSplitResize(event, columnRef.current?.getBoundingClientRect().height ?? 600)}
          onDoubleClick={onResetSplit}
        />
      )}
      <section className="shellPane shellDetailsPane" style={layout.split ? { flex: '0 0 ' + layout.sideWidth + 'px', order: layout.inspectorDock === 'left' ? -2 : 2 } : undefined} aria-label={tab === 'details' ? 'Details' : 'World settings'}>
        <header className="shellPaneHeader shellTabStrip" role="tablist" aria-label="Details or World">
          <DockGrip panel="inspector" onDock={shell.setDocking} />
          <button type="button" role="tab" aria-selected={tab === 'details'} data-side-tab="details" className={tab === 'details' ? 'shellTab isActive' : 'shellTab'} onClick={() => onChangeTab('details')}>
            <SlidersHorizontal size={13} />
            <span>Details</span>
            {detailsTitle && <span className="shellTabBadge">{detailsTitle}</span>}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'world'} data-side-tab="world" className={tab === 'world' ? 'shellTab isActive' : 'shellTab'} onClick={() => onChangeTab('world')}>
            <Sun size={13} />
            <span>World</span>
          </button>
        </header>
        <div className="shellPaneBody" role="tabpanel" hidden={tab !== 'details'} data-side-panel="details">
          {details}
        </div>
        <div className="shellPaneBody" role="tabpanel" hidden={tab !== 'world'} data-side-panel="world">
          {world}
        </div>
      </section>
    </div>
  );
}
