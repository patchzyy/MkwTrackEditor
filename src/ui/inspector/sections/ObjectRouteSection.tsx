import { ArrowUpRight, Plus } from 'lucide-react';
import type { KmpEntity } from '../../../lib/kmp';
import type { ReferenceCounts } from '../../../lib/kmpEdit';
import { IconButton } from '../../components/Button';
import { Select } from '../../components/Select';
import type { ObjectInspectorProfile } from '../../objects/objectProfiles';
import { PropertyRow } from '../PropertySheet';
import { useMixed } from '../selectionContext';

const NO_ROUTE = 0xffff;

/**
 * The route an object moves along, as a named link: pick another route, jump to it (↗), or
 * make one when it has none (+). Routes count from 1, as in the Outliner.
 */
export function ObjectRouteSection({
  entity,
  objectProfile,
  referenceCounts,
  onChangeRouteIndex,
  onCreateObjectRoute,
  onSelectObjectRoute,
}: {
  entity: KmpEntity;
  objectProfile: ObjectInspectorProfile | null;
  referenceCounts: ReferenceCounts;
  onChangeRouteIndex: (routeIndex: number) => void;
  onCreateObjectRoute?: () => void;
  onSelectObjectRoute?: () => void;
}) {
  const mixed = useMixed(entity);
  if (entity.routeIndex === undefined) return null;
  const routeIndex = entity.routeIndex;
  const hasRoute = routeIndex !== NO_ROUTE;
  const missing = hasRoute && routeIndex >= referenceCounts.routes;
  const label = routeLabel(objectProfile?.routeLabel);
  return (
    <PropertyRow label={label} help="The route this object moves along." mixed={mixed((candidate) => candidate.routeIndex)}>
      <span className="propLink">
        <Select label={label} value={routeIndex} onChange={(next) => onChangeRouteIndex(Number(next))}>
          <option value={NO_ROUTE}>None</option>
          {missing && <option value={routeIndex}>Route {routeIndex + 1} (missing)</option>}
          {Array.from({ length: referenceCounts.routes }, (_, index) => (
            <option key={index} value={index}>
              Route {index + 1}
            </option>
          ))}
        </Select>
        {hasRoute && !missing && onSelectObjectRoute && (
          <IconButton size="sm" variant="ghost" icon={<ArrowUpRight size={13} />} tooltip={`Select route ${routeIndex + 1}`} onClick={onSelectObjectRoute} />
        )}
        {!hasRoute && onCreateObjectRoute && (
          <IconButton size="sm" variant="ghost" icon={<Plus size={13} />} tooltip="Make a new route for it" onClick={onCreateObjectRoute} />
        )}
      </span>
    </PropertyRow>
  );
}

/** "Sound Range path" reads as "Sound range"; anything else is the route. */
function routeLabel(label: string | undefined): string {
  if (!label) return 'Route';
  const trimmed = label.replace(/\s*(path|route)$/i, '').trim();
  if (!trimmed) return 'Route';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
}
