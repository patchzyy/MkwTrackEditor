import { Boxes, Copy, EyeOff, Trash2 } from 'lucide-react';
import type { Vec3 } from '../../lib/kmp';
import { VectorRow } from './fields/rows';
import { InspectorHeader, type InspectorHeaderAction } from './InspectorHeader';
import { DetailsCategory, DetailsSheet } from './PropertySheet';
import { KindIcon } from './selectionMedia';

/**
 * Details for a selection that mixes kinds (track data, meshes, placed models): what is selected,
 * the actions that work on all of it, and the one transform every kind shares, its location.
 * Moving the centre moves everything by the same amount, keeping their spacing.
 */
export function MixedSelectionDetails({
  summary,
  center,
  onMove,
  onFocus,
  onDuplicate,
  onDelete,
  onHide,
}: {
  /** "3 objects, 2 meshes". */
  summary: string;
  /** The middle of everything selected, or null when it is not known yet. */
  center: Vec3 | null;
  /** Moves the whole selection by `offset`, as one undo step. */
  onMove: (offset: Vec3) => void;
  onFocus: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onHide: () => void;
}) {
  const actions: InspectorHeaderAction[] = [
    { id: 'duplicate', label: 'Duplicate all', icon: <Copy size={14} />, shortcut: 'Ctrl+D', onClick: onDuplicate },
    { id: 'delete', label: 'Delete all', icon: <Trash2 size={14} />, shortcut: 'Delete', onClick: onDelete, danger: true },
  ];
  return (
    <DetailsSheet
      className="mixedSelectionDetails"
      header={
        <InspectorHeader
          media={<KindIcon icon={Boxes} />}
          title={summary}
          typeName="Mixed selection"
          description="Moving, hiding, duplicating and deleting apply to all of them."
          onFocus={onFocus}
          actions={actions}
          sections={[{ id: 'view', items: [{ id: 'hide', label: 'Hide in the viewport', icon: <EyeOff size={14} />, shortcut: 'H', onSelect: onHide }] }]}
        />
      }
    >
      <DetailsCategory name="Transform">
        {center && (
          <VectorRow
            label="Location"
            help="The middle of the selection. Changing it moves everything selected by the same amount."
            value={center}
            precision={1}
            onChange={(next) => onMove({ x: next.x - center.x, y: next.y - center.y, z: next.z - center.z })}
          />
        )}
      </DetailsCategory>
    </DetailsSheet>
  );
}
