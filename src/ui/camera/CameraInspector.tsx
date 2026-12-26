import { Crosshair, Eye, MapPin, Play, TriangleAlert } from 'lucide-react';
import type { TrackIssue } from '../../lib/track';
import type { KmpEntity } from '../../lib/kmp';
import type { MenuSection } from '../components/Menu';
import { InspectorHeader, type InspectorHeaderAction } from '../inspector/InspectorHeader';
import { DetailsEmpty, DetailsSheet } from '../inspector/PropertySheet';
import { KIND_ICONS, KindIcon } from '../inspector/selectionMedia';
import { CameraFields } from './CameraFields';
import { getCameraRole } from './cameraFieldMeta';
import type { CameraRow, CameraValues } from './cameraDocument';

export interface CameraInspectorProps {
  entity: KmpEntity | null;
  row: CameraRow | null;
  /** The camera's Outliner name, e.g. "Goal camera". */
  name?: string;
  cameraCount: number;
  cameraNames?: string[];
  routeCount: number;
  routePointCounts: number[];
  /** Camera issues from the track validator, already filtered to this camera plus the chains. */
  issues: TrackIssue[];
  hasViewport: boolean;
  onChange: (values: Partial<CameraValues>, statusMessage?: string) => void;
  /** Plays the shot. Leave out where the surrounding panel already offers it. */
  onPreview?: () => void;
  onLookFromCamera: () => void;
  onSetFromViewport: () => void;
  onSetViewPointFromViewport: (which: 'start' | 'end') => void;
  onJumpToIssue: (issue: TrackIssue) => void;
  /** Selects another camera, for the "Then cuts to" link. */
  onSelectCamera?: (index: number) => void;
  /** Frames the camera in the viewport. */
  onFocus?: () => void;
}

/** Details for the selected camera: role, timing, field of view, what it looks at. */
export function CameraInspector({
  entity,
  row,
  name,
  cameraCount,
  cameraNames,
  routeCount,
  routePointCounts,
  issues,
  hasViewport,
  onChange,
  onPreview,
  onLookFromCamera,
  onSetFromViewport,
  onSetViewPointFromViewport,
  onJumpToIssue,
  onSelectCamera,
  onFocus,
}: CameraInspectorProps) {
  if (!entity || !entity.camera || !row) return <DetailsEmpty>Nothing selected</DetailsEmpty>;

  const role = getCameraRole(row.type);
  const noViewport = 'The viewport is not ready yet';
  const sections: MenuSection[] = [
    {
      id: 'look-at',
      title: 'Look-at points',
      items: [
        { id: 'look-start', label: 'Put the look-at start here', icon: <Crosshair size={14} />, disabled: !hasViewport, disabledReason: noViewport, onSelect: () => onSetViewPointFromViewport('start') },
        { id: 'look-end', label: 'Put the look-at end here', icon: <Crosshair size={14} />, disabled: !hasViewport, disabledReason: noViewport, onSelect: () => onSetViewPointFromViewport('end') },
      ],
    },
  ];
  const actions: InspectorHeaderAction[] = [
    ...(onPreview ? [{ id: 'preview', label: 'Play this shot', icon: <Play size={14} />, onClick: onPreview }] : []),
    { id: 'look-from', label: 'Look through this camera', icon: <Eye size={14} />, onClick: onLookFromCamera, disabled: !hasViewport, disabledReason: noViewport },
    { id: 'set-from', label: 'Move this camera to the current view', icon: <MapPin size={14} />, onClick: onSetFromViewport, disabled: !hasViewport, disabledReason: noViewport },
  ];

  return (
    <DetailsSheet
      className="cameraInspector"
      header={
        <InspectorHeader
          media={<KindIcon icon={KIND_ICONS.camera} />}
          title={name ?? row.name ?? `Camera ${row.index + 1}`}
          typeName={`Camera · ${role.label}`}
          description={role.description}
          onFocus={onFocus}
          actions={actions}
          sections={sections}
        />
      }
    >
      {issues.map((issue, index) => (
        <p key={`${issue.code}-${index}`} className="detailsWarning" data-level={issue.level}>
          <TriangleAlert size={13} aria-hidden="true" />
          {issue.entityId ? (
            <button type="button" className="detailsWarningLink" onClick={() => onJumpToIssue(issue)}>
              {issue.message}
            </button>
          ) : (
            <span>{issue.message}</span>
          )}
        </p>
      ))}
      <CameraFields
        entity={entity}
        cameraCount={cameraCount}
        cameraNames={cameraNames}
        routeCount={routeCount}
        routePointCounts={routePointCounts}
        onSelectCamera={onSelectCamera}
        onChange={onChange}
      />
    </DetailsSheet>
  );
}
