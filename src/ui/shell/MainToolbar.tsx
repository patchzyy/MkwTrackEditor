import { Download, Eye, Gamepad2, Keyboard, MousePointer2, PenLine, Plus, Search, Spline } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button, IconButton } from '../components/Button';
import { Select } from '../components/Select';
import type { MenuSection } from '../components/Menu';
import { DropdownButton } from './DropdownButton';

export type EditorTool = 'select' | 'path' | 'checkpoint';

export const TOOL_INFO: Record<EditorTool, { label: string; icon: ReactNode; shortcut: string; hint: string }> = {
  select: { label: 'Select', icon: <MousePointer2 size={14} />, shortcut: 'Q', hint: 'Click to select, drag the gizmo to move.' },
  path: { label: 'Draw path', icon: <Spline size={14} />, shortcut: 'Shift+P', hint: 'Click the track to add route points after the selected one.' },
  checkpoint: { label: 'Draw checkpoints', icon: <PenLine size={14} />, shortcut: 'Shift+C', hint: 'Drag across the track to lay down a checkpoint.' },
};

/**
 * The main toolbar under the menu bar, as in Unreal: Export, the tool picker, "+ Add" and Play on
 * the left; the Game view switch and the shortcut sheet on the right.
 */
export function MainToolbar({
  canExport,
  unsaved,
  onExport,
  tool,
  toolSections,
  addSections,
  canAdd,
  play,
  lapPreview,
  gameView,
  onToggleGameView,
  onShowShortcuts,
  onShowCommands,
}: {
  canExport: boolean;
  unsaved: boolean;
  onExport: () => void;
  tool: EditorTool;
  toolSections: MenuSection[];
  addSections: MenuSection[];
  canAdd: boolean;
  /** The Play split button. */
  play: ReactNode;
  lapPreview?: {
    lap: number; count: number; onChange: (lap: number) => void;
    percent?: number; onProgress: (progress: number) => void;
    region: number; regions: number[]; onRegion: (region: number) => void;
  };
  gameView: boolean;
  onToggleGameView: () => void;
  onShowShortcuts: () => void;
  onShowCommands?: () => void;
}) {
  const info = TOOL_INFO[tool];
  return (
    <div className="shellToolbar" role="toolbar" aria-label="Main toolbar">
      <Button
        icon={<Download size={14} />}
        tooltip={unsaved ? 'Save your edits as a playable .szs' : 'Save the track as a playable .szs'}
        shortcut="Ctrl+S"
        disabled={!canExport}
        disabledReason="Open a track first"
        onClick={onExport}
      >
        Export
      </Button>
      <span className="shellToolbarSeparator" aria-hidden="true" />
      <DropdownButton
        icon={info.icon}
        label={info.label}
        tooltip={info.hint}
        menuLabel="Tools"
        sections={toolSections}
        className={tool === 'select' ? undefined : 'isToolActive'}
        minWidth={260}
      />
      <DropdownButton
        icon={<Plus size={14} />}
        label="Add"
        tooltip="Add something to the track at the middle of the view"
        menuLabel="Add"
        sections={addSections}
        disabled={!canAdd}
        disabledReason="Open a track first"
        minWidth={250}
      />
      {play}
      <span className="shellToolbarSpacer" />
      {onShowCommands && <IconButton icon={<Search size={14} />} tooltip="Find a command" shortcut="Ctrl+K" onClick={onShowCommands} />}
      {lapPreview && lapPreview.lap > 0 && lapPreview.percent !== undefined && (
        <label className="shellLapProgress" title="Progress through this lap">
          <input type="range" min={0} max={99} step={1} aria-label="Lap progress" value={lapPreview.percent}
            onChange={event => lapPreview.onProgress(event.currentTarget.valueAsNumber)} />
          <output>{lapPreview.percent}%</output>
        </label>
      )}
      {lapPreview && lapPreview.lap > 0 && lapPreview.regions.length > 0 && (
        <Select label="Checkpoint region" className="shellLapPreview" size="sm" value={lapPreview.region}
          onChange={value => lapPreview.onRegion(Number(value))}>
          {lapPreview.regions.map(i => <option key={i} value={i}>Region {i}</option>)}
        </Select>
      )}
      {lapPreview && (
        <Select
          label="Lap preview"
          title="Preview objects and routes on a lap. All laps shows every variant."
          size="sm"
          className="shellLapPreview"
          value={lapPreview.lap}
          onChange={value => lapPreview.onChange(Number(value))}
        >
          <option value={0}>All laps</option>
          {Array.from({ length: lapPreview.count }, (_, i) => <option key={i} value={i + 1}>Lap {i + 1}</option>)}
        </Select>
      )}
      <Button
        icon={gameView ? <Gamepad2 size={14} /> : <Eye size={14} />}
        active={gameView}
        tooltip={gameView ? 'Show editor helpers' : 'Hide paths, checkpoints and editing tools'}
        shortcut="G"
        onClick={onToggleGameView}
      >
        Game view
      </Button>
      <IconButton icon={<Keyboard size={14} />} tooltip="Keyboard shortcuts" shortcut="?" onClick={onShowShortcuts} />
    </div>
  );
}
