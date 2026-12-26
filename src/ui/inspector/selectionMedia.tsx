import {
  Box,
  Camera,
  Cylinder,
  Flag,
  FlagTriangleRight,
  Globe,
  Image as ImageIcon,
  Layers,
  LifeBuoy,
  MapPin,
  Package,
  Palette,
  Rocket,
  Route,
  Settings2,
  Spline,
  Swords,
  type LucideIcon,
} from 'lucide-react';
import { GRAVITY_AREA_TYPE } from '../../lib/gravityField';
import type { KmpEntity } from '../../lib/kmp';
import type { NoclipBrresSummary } from '../../lib/noclipBrres';
import type { CommonResourceArchive } from '../../lib/objflow';
import { ObjectThumbnail } from '../contentBrowser/ObjectThumbnail';
import { kmpRecordKind, type KmpRecordKind } from './recordSummary';

/** One icon per kind of thing that can be selected, shared by the header and multi-selection. */
export const KIND_ICONS: Record<KmpRecordKind | 'mesh' | 'material' | 'texture' | 'gravity', LucideIcon> = {
  object: Package,
  checkpoint: Flag,
  enemyPoint: Route,
  itemPoint: Spline,
  routePoint: Route,
  area: Box,
  gravity: Globe,
  camera: Camera,
  respawn: LifeBuoy,
  cannon: Rocket,
  startPoint: FlagTriangleRight,
  battleFinish: Swords,
  stage: Settings2,
  unknown: MapPin,
  mesh: Layers,
  material: Palette,
  texture: ImageIcon,
};

/** A type icon in the header's picture square. */
export function KindIcon({ icon: Icon, size = 20 }: { icon: LucideIcon; size?: number }) {
  return (
    <span className="selectionMediaIcon">
      <Icon size={size} aria-hidden="true" />
    </span>
  );
}

/**
 * The picture for a selected track record: the object's rendered model when there is one,
 * otherwise the icon of its kind. Never a text label in a box.
 */
export function SelectionMedia({
  entity,
  commonArchive,
  commonBrresSummaries,
}: {
  entity: Pick<KmpEntity, 'section' | 'objectId'> & { area?: { type: number; shape?: number } };
  commonArchive?: CommonResourceArchive | null;
  commonBrresSummaries?: Record<string, NoclipBrresSummary>;
}) {
  if (entity.section === 'GOBJ' && entity.objectId !== undefined) {
    return <ObjectThumbnail objectId={entity.objectId} common={commonArchive ?? null} summaries={commonBrresSummaries} size={38} />;
  }
  const kind = kmpRecordKind(entity.section);
  const icon = kind === 'area' && entity.area?.type === GRAVITY_AREA_TYPE ? KIND_ICONS.gravity : kind === 'area' && entity.area?.shape === 1 ? Cylinder : KIND_ICONS[kind];
  return <KindIcon icon={icon} />;
}
