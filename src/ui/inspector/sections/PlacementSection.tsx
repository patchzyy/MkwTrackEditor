import type { KmpEntity, Vec3 } from '../../../lib/kmp';
import { VectorRow } from '../fields/rows';
import { DetailsCategory } from '../PropertySheet';
import { useMixed } from '../selectionContext';
import { useRrFeatures } from '../../rrFeatures';

const ZERO: Vec3 = { x: 0, y: 0, z: 0 };
const ONE: Vec3 = { x: 1, y: 1, z: 1 };

/**
 * Location, Rotation and Scale with coloured X / Y / Z, always the first category for anything
 * that sits in the world. With several things selected, a change moves each of them by the same
 * amount.
 */
export function TransformCategory({
  entity,
  showLocation = true,
  showRotation = true,
  onChangePosition,
  onChangeRotation,
  onChangeScale,
}: {
  entity: KmpEntity;
  showLocation?: boolean;
  showRotation?: boolean;
  onChangePosition: (position: Vec3) => void;
  onChangeRotation: (rotation: Vec3) => void;
  onChangeScale: (scale: Vec3) => void;
}) {
  const mixed = useMixed(entity);
  const rrFeatures = useRrFeatures();
  const hasLocation = showLocation && entity.section !== 'STGI';
  const hasRotation = showRotation && entity.rotation !== undefined;
  const hasScale = entity.scale !== undefined;
  if (!hasLocation && !hasRotation && !hasScale) return null;
  return (
    <DetailsCategory name="Transform">
      {hasLocation && <VectorRow label="Location" value={entity.position} step={10} mixed={mixed((e) => e.position)} onChange={onChangePosition} />}
      {hasRotation && entity.rotation && (
        <VectorRow label="Rotation" unit="°" help={entity.respawn && rrFeatures ? 'X and Z tilt the respawn inside a gravity field. Y sets the driving direction.' : undefined} value={entity.rotation} step={1} defaultValue={ZERO} mixed={mixed((e) => e.rotation)} onChange={onChangeRotation} />
      )}
      {hasScale && entity.scale && <VectorRow label="Scale" value={entity.scale} step={0.05} defaultValue={ONE} mixed={mixed((e) => e.scale)} onChange={onChangeScale} />}
    </DetailsCategory>
  );
}
