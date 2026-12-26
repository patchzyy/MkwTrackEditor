import { ArrowUpRight } from 'lucide-react';
import type { ReactNode } from 'react';
import type { KmpEntity, Vec3 } from '../../lib/kmp';
import { framesToSeconds, secondsToFrames } from '../../lib/cameraPreview';
import { IconButton } from '../components/Button';
import { Select } from '../components/Select';
import { NumberRow, VectorRow } from '../inspector/fields/rows';
import { AdvancedCategory, DetailsCategory, PropertyRow } from '../inspector/PropertySheet';
import { NO_CAMERA_LINK, readCameraValues, type CameraValues } from './cameraDocument';
import {
  CAMERA_FIELD_HINTS,
  CAMERA_TYPE_OPTIONS,
  CAMERA_USAGE_GROUP_LABELS,
  getCameraFieldRelevance,
  getCameraRole,
  getViewStartHint,
  getViewStartLabel,
} from './cameraFieldMeta';

/** A label and a control in a Details row; `hint` is the tooltip on the label. */
export function Field({ label, hint, wide, children }: { label: string; hint: string; wide?: boolean; children: ReactNode }) {
  return (
    <PropertyRow label={label} help={hint} wide={wide}>
      {children}
    </PropertyRow>
  );
}

function CameraSelect({
  label,
  hint,
  value,
  count,
  names,
  currentIndex,
  onChange,
  onOpen,
}: {
  label: string;
  hint: string;
  value: number;
  count: number;
  names?: string[];
  currentIndex?: number;
  onChange: (value: number) => void;
  onOpen?: (index: number) => void;
}) {
  const missing = value !== NO_CAMERA_LINK && value >= count;
  return (
    <PropertyRow label={label} help={hint}>
      <span className="propLink">
        <Select label={label} value={value} onChange={(next) => onChange(Number(next))}>
          <option value={NO_CAMERA_LINK}>None (ends here)</option>
          {missing && <option value={value}>Camera {value} (missing)</option>}
          {Array.from({ length: count }, (_, index) => (
            <option key={index} value={index} disabled={index === currentIndex}>
              {names?.[index] ?? `Camera ${index + 1}`}
              {index === currentIndex ? ' (this one)' : ''}
            </option>
          ))}
        </Select>
        {onOpen && value !== NO_CAMERA_LINK && !missing && (
          <IconButton size="sm" variant="ghost" icon={<ArrowUpRight size={13} />} tooltip={`Select ${names?.[value] ?? `camera ${value + 1}`}`} onClick={() => onOpen(value)} />
        )}
      </span>
    </PropertyRow>
  );
}

export interface CameraFieldsProps {
  entity: KmpEntity;
  /** How many cameras the track has, for the hand-over dropdown. */
  cameraCount: number;
  cameraNames?: string[];
  /** How many routes the track has, for the route dropdown. */
  routeCount: number;
  /** Number of points in each route, so the picker can flag unusable ones. */
  routePointCounts?: number[];
  /** Include the Transform category (Location, Rotation). Off where the host draws its own. */
  showPlacement?: boolean;
  /**
   * `main` is the camera's everyday settings, `advanced` the speeds, flags and fields this type
   * ignores (for the host's Advanced category), `all` both with the Advanced category included.
   */
  part?: 'main' | 'advanced' | 'all';
  /** Selects another camera, for the hand-over link. */
  onSelectCamera?: (index: number) => void;
  onChange: (values: Partial<CameraValues>, statusMessage?: string) => void;
}

/**
 * A camera in plain words: its role, how long the shot plays, its field of view and what it looks
 * at. Speeds, flags and the fields its role ignores are Advanced. Shared by every place a camera
 * is selected, so it reads the same everywhere.
 */
export function CameraFields({ entity, cameraCount, cameraNames, routeCount, routePointCounts = [], showPlacement = true, part = 'all', onSelectCamera, onChange }: CameraFieldsProps) {
  const values = readCameraValues(entity);
  const relevance = getCameraFieldRelevance(values.type);
  const setVec = (key: 'position' | 'rotation' | 'viewStart' | 'viewEnd') => (next: Vec3) => onChange({ [key]: next } as Partial<CameraValues>);

  const groups = (['opening', 'replay', 'goal', 'unused'] as const)
    .map((usage) => [CAMERA_USAGE_GROUP_LABELS[usage], CAMERA_TYPE_OPTIONS.filter((option) => option.usage === usage)] as const)
    .filter(([, options]) => options.length > 0);

  const main = (
    <>
      {showPlacement && (
        <DetailsCategory name="Transform">
          {relevance.position && <VectorRow label="Location" help={CAMERA_FIELD_HINTS.position} value={values.position} step={10} onChange={setVec('position')} />}
          <VectorRow label="Rotation" unit="°" help={CAMERA_FIELD_HINTS.rotation} value={values.rotation} defaultValue={{ x: 0, y: 0, z: 0 }} onChange={setVec('rotation')} />
        </DetailsCategory>
      )}
      <DetailsCategory name="Camera">
        <PropertyRow label="Role" help={getCameraRole(values.type).description}>
          <Select label="Role" value={values.type} onChange={(next) => onChange({ type: Number(next) })}>
            {!CAMERA_TYPE_OPTIONS.some((option) => option.value === values.type) && <option value={values.type}>Camera type {values.type}</option>}
            {groups.map(([groupLabel, options]) => (
              <optgroup key={groupLabel} label={groupLabel}>
                {options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </PropertyRow>
        {relevance.duration && (
          <NumberRow
            label="Plays for"
            unit="s"
            help={`${CAMERA_FIELD_HINTS.duration} ${values.time} frames.`}
            value={Number(framesToSeconds(values.time).toFixed(2))}
            step={0.1}
            precision={2}
            min={0}
            onChange={(next) => onChange({ time: secondsToFrames(next) })}
          />
        )}
        {relevance.zoom && (
          <>
            <NumberRow label="Field of view" unit="°" help={CAMERA_FIELD_HINTS.zoomStart} value={values.zoomStart} min={1} max={179} step={1} onChange={(next) => onChange({ zoomStart: next })} />
            {relevance.viewEnd && (
              <NumberRow label="Zooms to" unit="°" help={CAMERA_FIELD_HINTS.zoomEnd} value={values.zoomEnd} min={1} max={179} step={1} onChange={(next) => onChange({ zoomEnd: next })} />
            )}
          </>
        )}
        <VectorRow label={getViewStartLabel(values.type)} help={getViewStartHint(values.type)} value={values.viewStart} step={10} onChange={setVec('viewStart')} />
        {relevance.viewEnd && <VectorRow label="Pans to" help={CAMERA_FIELD_HINTS.viewEnd} value={values.viewEnd} step={10} onChange={setVec('viewEnd')} />}
        {relevance.nextCamera && (
          <CameraSelect
            label="Then cuts to"
            hint={CAMERA_FIELD_HINTS.nextCamera}
            value={values.nextCam}
            count={cameraCount}
            names={cameraNames}
            currentIndex={entity.index}
            onChange={(next) => onChange({ nextCam: next })}
            onOpen={onSelectCamera}
          />
        )}
        {relevance.route && (
          <PropertyRow label="Route" help={CAMERA_FIELD_HINTS.route}>
            <Select label="Route" value={values.routeIndex} onChange={(next) => onChange({ routeIndex: Number(next) })}>
              <option value={NO_CAMERA_LINK}>None</option>
              {values.routeIndex !== NO_CAMERA_LINK && values.routeIndex >= routeCount && <option value={values.routeIndex}>Route {values.routeIndex + 1} (missing)</option>}
              {Array.from({ length: routeCount }, (_, index) => (
                <option key={index} value={index}>
                  Route {index + 1}
                  {routePointCounts[index] !== undefined ? ` (${routePointCounts[index]} points)` : ''}
                </option>
              ))}
            </Select>
          </PropertyRow>
        )}
      </DetailsCategory>
    </>
  );

  const advanced = (
    <>
      {relevance.viewEnd && (
        <NumberRow label="Pan speed" unit="units/100 f" help={CAMERA_FIELD_HINTS.viewSpeed} value={values.vView} step={10} min={0} max={0xffff} integer onChange={(next) => onChange({ vView: Math.round(next) })} />
      )}
      {relevance.zoom && (
        <>
          <NumberRow label="Zoom speed" unit="°/100 f" help={CAMERA_FIELD_HINTS.zoomSpeed} value={values.vZoom} step={10} min={0} max={0xffff} integer defaultValue={0} onChange={(next) => onChange({ vZoom: Math.round(next) })} />
          {!relevance.viewEnd && (
            <NumberRow label="Zoom end" unit="°" help={CAMERA_FIELD_HINTS.zoomEnd} value={values.zoomEnd} min={1} max={179} step={1} onChange={(next) => onChange({ zoomEnd: next })} />
          )}
        </>
      )}
      {relevance.moveSpeed && (
        <NumberRow label="Travel speed" unit="units/100 f" help={CAMERA_FIELD_HINTS.moveSpeed} value={values.vCam} step={10} min={0} max={0xffff} integer onChange={(next) => onChange({ vCam: Math.round(next) })} />
      )}
      <NumberRow label="Duration" unit="frames" help={relevance.duration ? CAMERA_FIELD_HINTS.duration : `${CAMERA_FIELD_HINTS.duration} This role ignores it.`} value={values.time} min={0} integer onChange={(next) => onChange({ time: next })} />
      {!relevance.nextCamera && (
        <CameraSelect label="Then cuts to" hint={`${CAMERA_FIELD_HINTS.nextCamera} This role ignores it.`} value={values.nextCam} count={cameraCount} names={cameraNames} currentIndex={entity.index} onChange={(next) => onChange({ nextCam: next })} />
      )}
      {!relevance.route && (
        <NumberRow label="Route (raw)" help={`${CAMERA_FIELD_HINTS.route} This role ignores it.`} value={values.routeIndex} min={0} max={255} integer onChange={(next) => onChange({ routeIndex: Math.round(next) })} />
      )}
      <NumberRow label="Shake" help={CAMERA_FIELD_HINTS.shake} value={values.shake} min={0} max={255} integer defaultValue={0} onChange={(next) => onChange({ shake: Math.round(next) })} />
      <NumberRow label="Start flag" help={CAMERA_FIELD_HINTS.startFlag} value={values.start} min={0} max={255} integer onChange={(next) => onChange({ start: Math.round(next) })} />
      <NumberRow label="Movie flag" help={CAMERA_FIELD_HINTS.movieFlag} value={values.movie} min={0} max={255} integer defaultValue={0} onChange={(next) => onChange({ movie: Math.round(next) })} />
    </>
  );

  if (part === 'main') return main;
  if (part === 'advanced') return advanced;
  return (
    <>
      {main}
      <AdvancedCategory>{advanced}</AdvancedCategory>
    </>
  );
}
