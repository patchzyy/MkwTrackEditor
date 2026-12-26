import { GripVertical } from 'lucide-react';
import type { DockPanel, ShellLayout } from './shellLayout';
import type { ShellLayoutApi } from './useShellLayout';

export function DockGrip({ panel, onDock }: { panel: DockPanel; onDock: ShellLayoutApi['setDocking'] }) {
  return (
    <span
      className="shellDockGrip" draggable title="Drag to dock • Window for layout options"
      onDragStart={event => {
        event.dataTransfer.setData('application/x-editor-panel', panel);
        event.dataTransfer.effectAllowed = 'move';
        onDock(panel);
      }}
      onDragEnd={() => onDock(null)}
    ><GripVertical size={13} /></span>
  );
}

export function DockTargets({ shell }: { shell: ShellLayoutApi }) {
  const { docking, layout } = shell;
  if (!docking) return null;
  const target = (label: string, patch: Partial<ShellLayout>) => (
    <div
      className="shellDockTarget"
      onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; }}
      onDrop={event => {
        event.preventDefault();
        event.stopPropagation();
        shell.dock(patch);
        shell.setDocking(null);
      }}
    ><span>{label}</span></div>
  );
  const drawer = docking === 'drawer';
  return (
    <div className={drawer ? 'shellDockTargets isVertical' : 'shellDockTargets'}>
      {drawer ? <>
        {target('Dock at top', { drawerDock: 'top' })}
        {target('Dock at bottom', { drawerDock: 'bottom' })}
      </> : !layout.canSplit ? <>
        {target('Stack on left', { inspectorDock: 'left', outlinerDock: 'left' })}
        {target('Stack on right', { inspectorDock: 'right', outlinerDock: 'right' })}
      </> : <>
        {target('Dock left', docking === 'outliner' ? { outlinerDock: 'left', outlinerOpen: true } : { inspectorDock: 'left' })}
        {target('Stack panels', { outlinerDock: layout.inspectorDock, outlinerOpen: true })}
        {target('Dock right', docking === 'outliner' ? { outlinerDock: 'right', outlinerOpen: true } : { inspectorDock: 'right' })}
      </>}
    </div>
  );
}
