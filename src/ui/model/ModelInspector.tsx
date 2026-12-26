import { Boxes, Copy, RotateCcw, Trash2, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { MESH_SELECTION_GRANULARITIES, type MeshSelectionGranularity } from '../../lib/brresEditor';
import type { MenuSection } from '../components/Menu';
import { assetLabel } from '../assetLabels';
import { SegmentRow, ToggleRow, ValueRow, VectorRow } from '../inspector/fields/rows';
import { InspectorHeader, type InspectorHeaderAction } from '../inspector/InspectorHeader';
import { AdvancedCategory, DetailsCategory, DetailsEmpty, DetailsSheet } from '../inspector/PropertySheet';
import { KIND_ICONS, KindIcon } from '../inspector/selectionMedia';
import { meshDisplayName } from '../outliner/outlinerModel';
import type { OpenModelStudio } from '../studio/studioLaunch';
import type { ModelEditing } from './useModelEditing';

const GRANULARITY_OPTIONS: Array<{ value: MeshSelectionGranularity; label: string; tooltip: string }> = MESH_SELECTION_GRANULARITIES.map((value) => ({
  value,
  label: value === 'component' ? 'Piece' : value === 'shape' ? 'Mesh' : 'Bone',
  tooltip:
    value === 'component'
      ? 'One connected piece, like one tree out of a row of trees.'
      : value === 'shape'
        ? 'The whole mesh the piece belongs to.'
        : 'Everything attached to the same bone.',
}));

const ZERO = { x: 0, y: 0, z: 0 };
const ONE = { x: 1, y: 1, z: 1 };

/**
 * Details for a piece of track geometry or a placed model. Location, rotation and scale are an
 * offset from where the geometry already sits: that is what the gizmo produces and what the
 * exporter bakes.
 */
export function ModelInspector({
  editing,
  onOpenModelStudio,
  onFocus,
  children,
}: {
  editing: ModelEditing;
  onOpenModelStudio?: OpenModelStudio;
  onFocus?: () => void;
  /** More categories for the same selection, e.g. the clicked surface's material (`VisualDetails embedded`). */
  children?: ReactNode;
}) {
  const placed = editing.activePlaced;
  const mesh = editing.active ? editing.meshByDrawOp.get(editing.active.drawOpIndex) : undefined;
  if (!placed && !editing.active) return <DetailsEmpty>Nothing selected</DetailsEmpty>;

  const count = editing.selection.length + editing.selectedPlaced.length;
  const multi = count > 1;
  const actions: InspectorHeaderAction[] = [];
  actions.push({ id: 'duplicate', label: 'Duplicate', icon: <Copy size={14} />, onClick: editing.duplicateSelection });
  actions.push({ id: 'delete', label: placed ? 'Remove from the track' : 'Delete from the track', icon: <Trash2 size={14} />, onClick: editing.deleteSelection, danger: true });

  const menuItems: MenuSection['items'] = [];
  if (!placed) menuItems.push({ id: 'restore', label: 'Restore to how it was', icon: <RotateCcw size={14} />, onSelect: editing.resetSelection });
  if (onOpenModelStudio && editing.active) {
    const archivePath = editing.active.archivePath;
    menuItems.push({ id: 'studio', label: 'Open in Model Studio', icon: <Boxes size={14} />, onSelect: () => onOpenModelStudio({ trackArchivePath: archivePath }) });
  }

  const title = placed ? placed.label ?? placed.sourcePath : mesh && editing.granularity !== 'node' ? meshDisplayName(mesh) : editing.activeLabel;
  const typeName = multi ? `${count} ${placed ? 'placed models' : 'meshes'}` : placed ? (placed.sourceShape ? 'Placed model · copy of track geometry' : 'Placed model') : 'Course mesh';
  const summary = multi
    ? 'Visibility and delete apply to all of them; the numbers edit the last one clicked.'
    : placed
      ? 'A model you added to the track. It is exported as part of the course.'
      : 'Moving this mesh changes the scenery. Collision stays in place.';
  const transform = editing.activeTransform;

  return (
    <DetailsSheet
      className="modelInspector"
      header={
        <InspectorHeader
          media={<KindIcon icon={KIND_ICONS.mesh} />}
          title={title}
          onRename={placed && !multi ? (label) => editing.updatePlaced(placed.id, { label }) : undefined}
          typeName={typeName}
          description={summary}
          onFocus={onFocus}
          actions={actions}
          sections={[{ id: 'model-actions', items: menuItems }]}
        />
      }
    >
      {editing.activeDeleted ? (
        <p className="detailsWarning">
          <TriangleAlert size={13} aria-hidden="true" />
          Deleted. It will not be in the exported track; Restore in the ⋯ menu brings it back.
        </p>
      ) : (
        <DetailsCategory name="Transform">
          <VectorRow label="Location" help="How far it is moved from where it sits in the track." value={transform.translation} step={10} defaultValue={ZERO} onChange={(translation) => editing.setActiveTransform({ ...transform, translation })} />
          <VectorRow label="Rotation" unit="°" help="Added on top of its current rotation." value={transform.rotation} step={5} defaultValue={ZERO} onChange={(rotation) => editing.setActiveTransform({ ...transform, rotation })} />
          <VectorRow label="Scale" help="1 keeps its current size." value={transform.scale} step={0.1} defaultValue={ONE} onChange={(scale) => editing.setActiveTransform({ ...transform, scale })} />
        </DetailsCategory>
      )}

      {children}

      <DetailsCategory name={placed ? 'Model' : 'Mesh'}>
        {!editing.activeDeleted && <ToggleRow label="Include in export" help="Turn this off to exclude the geometry from the track. Use H to hide it only in the editor." checked={!editing.activeHidden} onChange={(visible) => editing.setHidden(!visible)} />}
        {placed ? (
          <ValueRow label="From">{placed.sourcePath.split(/[\\/]/).pop() ?? placed.sourcePath}</ValueRow>
        ) : (
          <>
            {!children && mesh?.materialName && <ValueRow label="Material">{assetLabel(mesh.materialName) ?? mesh.materialName}</ValueRow>}
            <SegmentRow label="Click selects" help="How much a click in the viewport picks." value={editing.granularity} options={GRANULARITY_OPTIONS} onChange={editing.setGranularity} />
          </>
        )}
      </DetailsCategory>

      {!placed && editing.active && (
        <AdvancedCategory>
          <ValueRow label="Name in file">{mesh?.shapeName || editing.activeLabel}</ValueRow>
          <ValueRow label="Material in file">{mesh?.materialName || 'None'}</ValueRow>
          <ValueRow label="Triangles">{(mesh?.triangleCount ?? 0).toLocaleString()}</ValueRow>
          <ValueRow label="Bone">{editing.meshList?.nodeNames.get(editing.active.nodeId) ?? String(editing.active.nodeId)}</ValueRow>
          <ValueRow label="Draw call">{String(editing.active.drawOpIndex)}</ValueRow>
        </AdvancedCategory>
      )}
    </DetailsSheet>
  );
}
