import { useState, type ReactNode } from 'react';
import { Box, Check, Eye, Magnet, Grid3x3, MousePointer2, Move3D, RotateCw, Scale3D, Sun, Video } from 'lucide-react';
import { Popover, ToolButton, Toolbar, ToolbarGroup, ToolbarSeparator } from '../components';
import type { NavigationPreset } from './blenderNavigation';
import {
  CAMERA_SPEED_LEVELS,
  ROTATION_SNAP_DEGREES,
  SNAP_GRID_SIZES,
  type ViewportLitMode,
  type ViewportProjection,
} from './viewportSettings';
import './viewport.css';

type TransformTool = 'translate' | 'rotate' | 'scale';
type DofMode = 'full' | 'reduced' | 'off';
type MenuId = 'view' | 'lit' | 'show' | 'snap' | 'speed';

export interface ViewportShowLayer {
  key: string;
  label: string;
  visible: boolean;
}

export interface ViewportToolbarProps {
  projection: ViewportProjection;
  onChangeProjection: (projection: ViewportProjection) => void;
  navigationPreset: NavigationPreset;
  onChangeNavigationPreset: (preset: NavigationPreset) => void;
  litMode: ViewportLitMode;
  onChangeLitMode: (mode: ViewportLitMode) => void;
  layers: ViewportShowLayer[];
  onToggleLayer: (key: string) => void;
  collisionVisible: boolean;
  onChangeCollisionVisible: (visible: boolean) => void;
  skyboxVisible: boolean;
  onChangeSkyboxVisible: (visible: boolean) => void;
  fogEnabled: boolean;
  onChangeFogEnabled: (enabled: boolean) => void;
  /** False when the track has no fog to preview (World adds it). */
  fogAvailable?: boolean;
  /** False when the track has no depth of field to preview (World adds it). */
  dofAvailable?: boolean;
  dofMode: DofMode;
  onChangeDofMode: (mode: DofMode) => void;
  /** False while a draw tool (checkpoint, path) is armed. */
  selecting: boolean;
  onSelectTool: () => void;
  tool: TransformTool;
  onChangeTool: (tool: TransformTool) => void;
  snapEnabled: boolean;
  onChangeSnapEnabled: (enabled: boolean) => void;
  surfaceSnap?: boolean;
  onChangeSurfaceSnap?: (value: boolean) => void;
  snapGrid: number;
  onChangeSnapGrid: (size: number) => void;
  cameraSpeed: number;
  onChangeCameraSpeed: (level: number) => void;
}

const PROJECTIONS: Array<{ id: ViewportProjection; label: string; hint?: string }> = [
  { id: 'normal', label: 'Perspective' },
  { id: 'topdown', label: 'Top', hint: 'Ortho' },
  { id: 'front', label: 'Front', hint: 'Ortho' },
  { id: 'side', label: 'Side', hint: 'Ortho' },
  { id: 'ortho', label: 'Angled', hint: 'Ortho' },
];

const LIT_MODES: Array<{ id: ViewportLitMode; label: string; hint: string }> = [
  { id: 'lit', label: 'Lit', hint: 'Game look' },
  { id: 'unlit', label: 'Unlit', hint: 'No lighting' },
  { id: 'wireframe', label: 'Wireframe', hint: 'Edges' },
  { id: 'collision', label: 'Collision', hint: 'KCL only' },
];

const NAVIGATION: Array<{ id: NavigationPreset; label: string; hint: string }> = [
  { id: 'editor', label: 'Unreal', hint: 'RMB look, WASD fly' },
  { id: 'blender', label: 'Blender', hint: 'LMB select, MMB orbit' },
  { id: 'blender27', label: 'Blender 2.7', hint: 'RMB select' },
];

const DOF_MODES: Array<{ id: DofMode; label: string }> = [
  { id: 'off', label: 'Off' },
  { id: 'reduced', label: 'Reduced' },
  { id: 'full', label: 'Full' },
];

function classNames(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

function MenuTitle({ children }: { children: ReactNode }) {
  return <div className="uiMenuSectionTitle">{children}</div>;
}

function MenuRow({
  label,
  checked,
  radio = false,
  hint,
  disabled = false,
  onSelect,
}: {
  label: ReactNode;
  checked: boolean;
  radio?: boolean;
  hint?: string;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role={radio ? 'menuitemradio' : 'menuitemcheckbox'}
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      disabled={disabled}
      className={classNames('uiMenuItem', checked && 'is-checked', disabled && 'is-disabled')}
      onClick={onSelect}
    >
      <span className="uiMenuItemIcon">{checked ? <Check size={13} /> : null}</span>
      <span className="uiMenuItemLabel">{label}</span>
      {hint && <span className="uiMenuItemHint">{hint}</span>}
    </button>
  );
}

/**
 * The viewport's own toolbar, laid out like Unreal's: view, lighting and Show menus on the left,
 * transform tools, snapping and camera speed on the right.
 */
export function ViewportToolbar(props: ViewportToolbarProps) {
  const [openMenu, setOpenMenu] = useState<MenuId | null>(null);
  const menu = (id: MenuId) => ({
    open: openMenu === id,
    onOpenChange: (open: boolean) => setOpenMenu(open ? id : null),
  });
  const choose = (action: () => void) => () => {
    action();
    setOpenMenu(null);
  };
  const projectionLabel = PROJECTIONS.find((entry) => entry.id === props.projection)?.label ?? 'Perspective';
  const litLabel = LIT_MODES.find((entry) => entry.id === props.litMode)?.label ?? 'Lit';
  const fogAvailable = props.fogAvailable ?? true;
  const dofAvailable = props.dofAvailable ?? true;
  const hiddenCount =
    props.layers.filter((layer) => !layer.visible).length + (props.skyboxVisible ? 0 : 1) + (props.fogEnabled || !fogAvailable ? 0 : 1);

  return (
    <div className="viewportBar">
      <Toolbar variant="floating" label="View" className="viewportBarGroup">
        <Popover
          {...menu('view')}
          align="start"
          label="View"
          className="viewportMenu"
          trigger={({ open, toggle }) => (
            <ToolButton icon={<Box size={14} />} label={projectionLabel} caret active={open} tooltip="Viewpoint and navigation" onClick={toggle} />
          )}
        >
          <MenuTitle>Perspective</MenuTitle>
          {PROJECTIONS.slice(0, 1).map((entry) => (
            <MenuRow key={entry.id} radio label={entry.label} checked={props.projection === entry.id} onSelect={choose(() => props.onChangeProjection(entry.id))} />
          ))}
          <MenuTitle>Orthographic</MenuTitle>
          {PROJECTIONS.slice(1).map((entry) => (
            <MenuRow key={entry.id} radio label={entry.label} checked={props.projection === entry.id} onSelect={choose(() => props.onChangeProjection(entry.id))} />
          ))}
          <MenuTitle>Navigation</MenuTitle>
          {NAVIGATION.map((entry) => (
            <MenuRow
              key={entry.id}
              radio
              label={entry.label}
              hint={entry.hint}
              checked={props.navigationPreset === entry.id}
              onSelect={choose(() => props.onChangeNavigationPreset(entry.id))}
            />
          ))}
        </Popover>
        <Popover
          {...menu('lit')}
          align="start"
          label="View mode"
          className="viewportMenu"
          trigger={({ open, toggle }) => (
            <ToolButton icon={<Sun size={14} />} label={litLabel} caret active={open} tooltip="View mode" onClick={toggle} />
          )}
        >
          <MenuTitle>View mode</MenuTitle>
          {LIT_MODES.map((entry) => (
            <MenuRow
              key={entry.id}
              radio
              label={entry.label}
              hint={entry.hint}
              checked={props.litMode === entry.id}
              onSelect={choose(() => props.onChangeLitMode(entry.id))}
            />
          ))}
        </Popover>
        <Popover
          {...menu('show')}
          align="start"
          label="Show"
          className="viewportMenu"
          trigger={({ open, toggle }) => (
            <ToolButton
              icon={<Eye size={14} />}
              label={hiddenCount > 0 ? `Show (${hiddenCount} hidden)` : 'Show'}
              caret
              active={open}
              tooltip="Show or hide categories"
              onClick={toggle}
            />
          )}
        >
          <MenuTitle>Course data</MenuTitle>
          {props.layers.length === 0 ? (
            <div className="viewportMenuEmpty">Nothing in this track yet</div>
          ) : (
            props.layers.map((layer) => (
              <MenuRow key={layer.key} label={layer.label} checked={layer.visible} onSelect={() => props.onToggleLayer(layer.key)} />
            ))
          )}
          <MenuTitle>Viewport only (not saved)</MenuTitle>
          <MenuRow label="Collision overlay" checked={props.collisionVisible} onSelect={() => props.onChangeCollisionVisible(!props.collisionVisible)} />
          <MenuRow label="Sky" checked={props.skyboxVisible} onSelect={() => props.onChangeSkyboxVisible(!props.skyboxVisible)} />
          <MenuRow
            label="Fog"
            hint={fogAvailable ? undefined : 'None in this track'}
            disabled={!fogAvailable}
            checked={fogAvailable && props.fogEnabled}
            onSelect={() => props.onChangeFogEnabled(!props.fogEnabled)}
          />
          <MenuTitle>Depth of field preview</MenuTitle>
          {DOF_MODES.map((entry) => (
            <MenuRow
              key={entry.id}
              radio
              label={entry.label}
              disabled={!dofAvailable && entry.id !== 'off'}
              hint={!dofAvailable && entry.id === 'off' ? 'None in this track' : undefined}
              checked={props.dofMode === entry.id}
              onSelect={() => props.onChangeDofMode(entry.id)}
            />
          ))}
        </Popover>
      </Toolbar>

      <Toolbar variant="floating" label="Transform" className="viewportBarGroup">
        <ToolbarGroup>
          {/* The selection always carries a gizmo, so Move/Rotate/Scale show the mode and Select only leaves drawing. */}
          <ToolButton
            icon={<MousePointer2 size={14} />}
            tooltip="Select"
            tooltipDescription="Leaves the checkpoint and path drawing tools."
            shortcut="Q"
            onClick={props.onSelectTool}
          />
          <ToolButton
            icon={<Move3D size={14} />}
            tooltip="Move"
            shortcut="W"
            active={props.selecting && props.tool === 'translate'}
            onClick={() => props.onChangeTool('translate')}
          />
          <ToolButton
            icon={<RotateCw size={14} />}
            tooltip="Rotate"
            shortcut="E"
            active={props.selecting && props.tool === 'rotate'}
            onClick={() => props.onChangeTool('rotate')}
          />
          <ToolButton
            icon={<Scale3D size={14} />}
            tooltip="Scale"
            shortcut="R"
            active={props.selecting && props.tool === 'scale'}
            onClick={() => props.onChangeTool('scale')}
          />
        </ToolbarGroup>
        <ToolbarSeparator />
        <ToolbarGroup>
          <ToolButton
            icon={<Magnet size={14} />}
            label="KCL"
            active={props.surfaceSnap}
            disabled={!props.onChangeSurfaceSnap}
            tooltip="Surface snap"
            tooltipDescription="Drag an object to follow collision. Turn off to keep its height. Axis handles stay free. Y drops the selection onto the track."
            onClick={() => props.onChangeSurfaceSnap?.(!props.surfaceSnap)}
          />
          <ToolButton
            icon={<Grid3x3 size={14} />}
            tooltip={props.snapEnabled ? 'Grid snapping on' : 'Grid snapping off'}
            tooltipDescription={`Moves land on a ${props.snapGrid} unit grid and rotations on ${ROTATION_SNAP_DEGREES}° steps.`}
            active={props.snapEnabled}
            onClick={() => props.onChangeSnapEnabled(!props.snapEnabled)}
          />
          <Popover
            {...menu('snap')}
            label="Grid size"
            className="viewportMenu"
            trigger={({ open, toggle }) => (
              <ToolButton label={String(props.snapGrid)} caret active={open} tooltip="Grid size" onClick={toggle} />
            )}
          >
            <MenuTitle>Grid size</MenuTitle>
            {SNAP_GRID_SIZES.map((size) => (
              <MenuRow
                key={size}
                radio
                label={`${size} units`}
                checked={props.snapGrid === size}
                onSelect={choose(() => {
                  props.onChangeSnapGrid(size);
                  props.onChangeSnapEnabled(true);
                })}
              />
            ))}
          </Popover>
        </ToolbarGroup>
        <ToolbarSeparator />
        <Popover
          {...menu('speed')}
          label="Camera speed"
          className="viewportMenu"
          trigger={({ open, toggle }) => (
            <ToolButton icon={<Video size={14} />} label={String(props.cameraSpeed)} caret active={open} tooltip="Camera speed" onClick={toggle} />
          )}
        >
          <MenuTitle>Camera speed</MenuTitle>
          <label className="viewportSpeedField">
            <input
              type="range"
              min={1}
              max={CAMERA_SPEED_LEVELS.length}
              step={1}
              value={props.cameraSpeed}
              aria-label="Camera speed"
              onChange={(event) => props.onChangeCameraSpeed(Number(event.currentTarget.value))}
            />
            <output>{props.cameraSpeed}</output>
          </label>
          <div className="viewportMenuEmpty">Hold Shift while flying to go faster.</div>
        </Popover>
      </Toolbar>
    </div>
  );
}
