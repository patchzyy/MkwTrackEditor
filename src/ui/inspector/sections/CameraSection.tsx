import { ArrowUpRight } from 'lucide-react';
import type { getKmpCameraHeader, KmpCameraField, KmpCameraHeaderField, KmpEntity, Vec3 } from '../../../lib/kmp';
import type { ReferenceCounts } from '../../../lib/kmpEdit';
import { CameraFields } from '../../camera/CameraFields';
import { NO_CAMERA_LINK, type CameraValues } from '../../camera/cameraDocument';
import { IconButton } from '../../components/Button';
import { Select } from '../../components/Select';
import { PropertyRow } from '../PropertySheet';
import { useRecordTools } from '../recordToolsContext';
import type { InspectorScope } from './scope';

function ChainStartSelect({
  label,
  hint,
  value,
  count,
  onChange,
  onOpen,
}: {
  label: string;
  hint: string;
  value: number;
  count: number;
  onChange: (value: number) => void;
  onOpen?: (index: number) => void;
}) {
  return (
    <PropertyRow label={label} help={hint}>
      <span className="propLink">
        <Select label={label} value={value} onChange={(next) => onChange(Number(next))}>
          <option value={NO_CAMERA_LINK}>None</option>
          {value !== NO_CAMERA_LINK && value >= count && <option value={value}>Camera {value} (missing)</option>}
          {Array.from({ length: count }, (_, index) => (
            <option key={index} value={index}>
              Camera {index}
            </option>
          ))}
        </Select>
        {onOpen && value !== NO_CAMERA_LINK && value < count && (
          <IconButton size="sm" variant="ghost" icon={<ArrowUpRight size={13} />} tooltip={`Select camera ${value}`} onClick={() => onOpen(value)} />
        )}
      </span>
    </PropertyRow>
  );
}

/**
 * A camera selected among the track's records: the same rows as everywhere else a camera is
 * shown ({@link CameraFields}). The record's own Transform category already covers placement.
 * Which camera starts each pan is track-wide, so it sits under Advanced.
 */
export function CameraSection({
  entity,
  scope,
  cameraHeader,
  referenceCounts,
  onChangeCameraField,
  onChangeCameraHeaderField,
  onChangeCameraViewPosition,
}: {
  entity: KmpEntity;
  scope: InspectorScope;
  cameraHeader: ReturnType<typeof getKmpCameraHeader> | null;
  referenceCounts: ReferenceCounts;
  onChangeCameraField: (field: KmpCameraField, value: number) => void;
  onChangeCameraHeaderField: (field: KmpCameraHeaderField, value: number) => void;
  onChangeCameraViewPosition: (side: 'start' | 'end', position: Vec3) => void;
}) {
  const tools = useRecordTools();
  if (!entity.camera) return null;
  const selectCamera = tools ? (index: number) => tools.onSelectEntity(`CAME-${index}`) : undefined;

  // Every control changes exactly one field.
  function applyValues(values: Partial<CameraValues>) {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) continue;
      if (key === 'viewStart') onChangeCameraViewPosition('start', value as Vec3);
      else if (key === 'viewEnd') onChangeCameraViewPosition('end', value as Vec3);
      else if (key !== 'position' && key !== 'rotation') onChangeCameraField(key as KmpCameraField, value as number);
    }
  }

  const fields = (part: 'main' | 'advanced') => (
    <CameraFields
      entity={entity}
      cameraCount={referenceCounts.cameras}
      routeCount={referenceCounts.routes}
      showPlacement={false}
      part={part}
      onSelectCamera={selectCamera}
      onChange={applyValues}
    />
  );

  if (scope === 'essentials') return fields('main');
  return (
    <>
      {fields('advanced')}
      {cameraHeader && (
        <>
          <ChainStartSelect
            label="Opening flyover starts at"
            hint="Track-wide: the first shot of the flyover before the race."
            value={cameraHeader.firstIntroCam}
            count={referenceCounts.cameras}
            onChange={(next) => onChangeCameraHeaderField('firstIntroCam', next)}
            onOpen={selectCamera}
          />
          <ChainStartSelect
            label="Track preview starts at"
            hint="Track-wide: the first shot of the pan shown on the track selection screen."
            value={cameraHeader.firstSelectionCam}
            count={referenceCounts.cameras}
            onChange={(next) => onChangeCameraHeaderField('firstSelectionCam', next)}
            onOpen={selectCamera}
          />
        </>
      )}
    </>
  );
}
