import { Eye, Focus, RotateCw, Sun } from 'lucide-react';
import { IconButton, Select } from '../components';
import { STUDIO_CAMERA_SPEEDS } from './studioLayout';
import { StudioMenuButton } from './StudioMenuButton';
import type { StudioRenderSettings, StudioViewMode } from './useStudioSession';

const VIEW_MODES: Array<{ value: StudioViewMode; label: string }> = [
  { value: 'lit', label: 'Lit' },
  { value: 'unlit', label: 'Unlit' },
  { value: 'vertexColors', label: 'Vertex colours' },
  { value: 'wireframe', label: 'Wireframe' },
];

export function StudioViewportChrome({
  cameraSpeed,
  onCameraSpeed,
  settings,
  onChange,
  wireframeSupported,
  onFrame,
  frameTooltip,
}: {
  cameraSpeed: number;
  onCameraSpeed: (speed: number) => void;
  settings: StudioRenderSettings;
  onChange: (next: StudioRenderSettings) => void;
  wireframeSupported: boolean;
  onFrame: () => void;
  frameTooltip: string;
}) {
  const modes = VIEW_MODES.filter((mode) => mode.value !== 'wireframe' || wireframeSupported);
  const current = VIEW_MODES.find((mode) => mode.value === settings.viewMode) ?? VIEW_MODES[0];
  return (
    <div className="studioViewToolbar" role="toolbar" aria-label="Viewport">
      <StudioMenuButton
        icon={<Sun size={13} />}
        label={current.label}
        variant="ghost"
        menuLabel="View mode"
        tooltip="How the model is drawn"
        minWidth={180}
        sections={[
          {
            id: 'mode',
            items: modes.map((mode) => ({
              id: mode.value,
              label: mode.label,
              checked: settings.viewMode === mode.value,
              onSelect: () => onChange({ ...settings, viewMode: mode.value }),
            })),
          },
        ]}
      />
      <StudioMenuButton
        icon={<Eye size={13} />}
        label="Show"
        variant="ghost"
        menuLabel="Show"
        minWidth={180}
        sections={[
          {
            id: 'show',
            items: [
              { id: 'grid', label: 'Grid', checked: settings.grid, onSelect: () => onChange({ ...settings, grid: !settings.grid }) },
              { id: 'bounds', label: 'Selection outline', checked: settings.bounds, onSelect: () => onChange({ ...settings, bounds: !settings.bounds }) },
            ],
          },
        ]}
      />
      <span className="studioViewToolbarDivider" aria-hidden="true" />
      <label className="studioCameraSpeed">
        Speed
        <Select label="Camera speed" size="sm" value={cameraSpeed} onChange={(value) => onCameraSpeed(Number(value))}>
          {STUDIO_CAMERA_SPEEDS.map(speed => <option key={speed} value={speed}>{speed}×</option>)}
        </Select>
      </label>
      <IconButton tooltip={frameTooltip} tooltipSide="bottom" shortcut="F" size="sm" variant="ghost" icon={<Focus size={13} />} onClick={onFrame} />
      <IconButton
        tooltip="Turntable"
        tooltipSide="bottom"
        size="sm"
        variant="ghost"
        icon={<RotateCw size={13} />}
        active={settings.turntable}
        onClick={() => onChange({ ...settings, turntable: !settings.turntable })}
      />
    </div>
  );
}
