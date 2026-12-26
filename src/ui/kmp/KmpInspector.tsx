import { useState, type ReactNode } from 'react';
import { Copy, MoveVertical, Trash2 } from 'lucide-react';
import type { KmpEntity } from '../../lib/kmp';
import type { NoclipBrresSummary } from '../../lib/noclipBrres';
import type { CommonResourceArchive } from '../../lib/objflow';
import { Button } from '../components/Button';
import type { MenuItem, MenuSection } from '../components/Menu';
import type { ObjectOption } from '../objects/objectCatalog';
import { ObjectIdSelect } from '../inspector/fields/ObjectIdSelect';
import { InspectorActionsHost } from '../inspector/InspectorActionsContext';
import { InspectorHeader, type InspectorHeaderAction } from '../inspector/InspectorHeader';
import { describeSelection } from '../inspector/Inspector';
import { DetailsCategory, DetailsEmpty, DetailsSheet, PropertyRow } from '../inspector/PropertySheet';
import { describeKmpRecord, describeMultiSelection, kmpRecordKind } from '../inspector/recordSummary';
import { RecordToolsContext, type RecordTools } from '../inspector/recordToolsContext';
import { SelectionProvider } from '../inspector/selectionContext';
import { KIND_ICONS, KindIcon, SelectionMedia } from '../inspector/selectionMedia';

import '../inspector/inspector.css';
import type { KmpSelectionContext } from './kmpSelectionContext';

export interface KmpInspectorProps {
  /** The primary selected record, or null when nothing is selected. */
  entity: KmpEntity | null;
  /** Every selected record. */
  entities: KmpEntity[];
  entityLabel: (entity: KmpEntity) => string;
  /** The shared per-record property inspector, already bound to the edit actions. */
  selectedInspector: ReactNode;
  context: KmpSelectionContext;
  objectOptions: ObjectOption[];
  /** True when every selected record is an object, so a batch type swap makes sense. */
  canBatchReplaceObjects: boolean;
  hasCollision: boolean;
  /** Supplies the object picture in the header. Optional so the panel works without game data. */
  commonArchive?: CommonResourceArchive | null;
  commonBrresSummaries?: Record<string, NoclipBrresSummary>;

  onSelectEntity: (entityId: string) => void;
  /** Frames the selection in the viewport; adds the header's Focus button. */
  onFocusSelection?: () => void;
  onSelectMatchingObjects: () => void;
  onReplaceObjectTypes: (objectId: number) => void;
  onDeleteSelection: () => void;
  onDuplicateSelection: () => void;
  onSnapToCollision: () => void;

  onInsertPointBefore: () => void;
  onInsertPointAfter: () => void;
  onDeletePoint: () => void;
  onSplitGroup: () => void;
  onMergeGroup: () => void;
  onReverseGroup: () => void;
  onReversePath: () => void;
  onDeleteGroup: () => void;
  onChangeGroupLinks: (side: 'prev' | 'next', links: number[]) => void;

  onSetCheckpointKind: (kind: 'lap' | 'key' | 'normal') => void;
  onAssignNearestRespawn: () => void;
  onAssignAllRespawns: () => void;
  onCreateRespawnHere: () => void;
  onRenumberKeyCheckpoints: () => void;

  onAppendRoutePoint: () => void;
  onReverseRoute: () => void;
}

/**
 * Details for track records (objects, checkpoints, routes, areas, cameras ...).
 *
 * A header says what is selected and holds Focus, Duplicate, Delete and a "⋯" menu (which also
 * gets the record's own rare commands). Below it the record's categories, with the selection
 * tools (insert point, finish line, respawn ...) placed in the categories they belong to.
 */
export function KmpInspector(props: KmpInspectorProps) {
  const { entity, entities } = props;
  if (!entity) return <DetailsEmpty>Nothing selected</DetailsEmpty>;

  const tools: RecordTools = {
    context: props.context,
    hasCollision: props.hasCollision,
    onSelectEntity: props.onSelectEntity,
    onInsertPointBefore: props.onInsertPointBefore,
    onInsertPointAfter: props.onInsertPointAfter,
    onDeletePoint: props.onDeletePoint,
    onSplitGroup: props.onSplitGroup,
    onMergeGroup: props.onMergeGroup,
    onReverseGroup: props.onReverseGroup,
    onReversePath: props.onReversePath,
    onDeleteGroup: props.onDeleteGroup,
    onChangeGroupLinks: props.onChangeGroupLinks,
    onSetCheckpointKind: props.onSetCheckpointKind,
    onAssignNearestRespawn: props.onAssignNearestRespawn,
    onAssignAllRespawns: props.onAssignAllRespawns,
    onCreateRespawnHere: props.onCreateRespawnHere,
    onRenumberKeyCheckpoints: props.onRenumberKeyCheckpoints,
    onAppendRoutePoint: props.onAppendRoutePoint,
    onReverseRoute: props.onReverseRoute,
  };

  return (
    <SelectionProvider entities={entities}>
      <RecordToolsContext.Provider value={tools}>
        <InspectorActionsHost
          render={(recordSections) => (
            <DetailsSheet className="kmpInspector" header={<SelectionHeader {...props} entity={entity} recordSections={recordSections} />}>
              {entities.length > 1 && <SelectionCategory {...props} />}
              {props.selectedInspector}
            </DetailsSheet>
          )}
        />
      </RecordToolsContext.Provider>
    </SelectionProvider>
  );
}

/** Name, kind, one sentence, the quick actions and the "⋯" menu. */
function SelectionHeader({
  entity,
  entities,
  entityLabel,
  hasCollision,
  commonArchive,
  commonBrresSummaries,
  onFocusSelection,
  onSnapToCollision,
  onDuplicateSelection,
  onDeleteSelection,
  onSelectMatchingObjects,
  recordSections,
}: KmpInspectorProps & { entity: KmpEntity; recordSections: MenuSection[] }) {
  const multiple = entities.length > 1;
  // A track has exactly one settings record; copying or deleting it makes no sense.
  const unique = describeKmpRecord(entity).kind === 'stage';

  const selectionItems: MenuItem[] = [];
  if (!unique) {
    selectionItems.push({
      id: 'snap',
      label: 'Drop onto the track surface',
      icon: <MoveVertical size={14} />,
      disabled: !hasCollision,
      disabledReason: 'This track has no collision data',
      onSelect: onSnapToCollision,
    });
  }
  if (entity.section === 'GOBJ') {
    selectionItems.push({ id: 'select-same', label: 'Select every object of this type', icon: <Copy size={14} />, onSelect: onSelectMatchingObjects });
  }
  const sections: MenuSection[] = [];
  if (selectionItems.length > 0) sections.push({ id: 'selection', items: selectionItems });
  // Delete is an action in the header, so the record's own copy of it would be a second one.
  if (!multiple) {
    for (const section of recordSections) {
      const items = section.items.filter((item) => item.id !== 'delete');
      if (items.length > 0) sections.push({ ...section, items });
    }
  }
  const actions: InspectorHeaderAction[] = unique
    ? []
    : [
        { id: 'duplicate', label: multiple ? 'Duplicate all' : 'Duplicate', icon: <Copy size={14} />, shortcut: 'Ctrl+D', onClick: onDuplicateSelection },
        { id: 'delete', label: multiple ? 'Delete all' : 'Delete', icon: <Trash2 size={14} />, shortcut: 'Delete', onClick: onDeleteSelection, danger: true },
      ];

  if (multiple) {
    const group = describeMultiSelection(entities);
    // Several of one object type show that object's picture rather than a generic icon.
    const oneObjectType = entities.every((candidate) => candidate.section === 'GOBJ' && candidate.objectId !== undefined && candidate.objectId === entities[0].objectId);
    return (
      <InspectorHeader
        media={
          oneObjectType ? (
            <SelectionMedia entity={entities[0]} commonArchive={commonArchive} commonBrresSummaries={commonBrresSummaries} />
          ) : (
            <KindIcon icon={KIND_ICONS[group.kind]} />
          )
        }
        title={group.title}
        typeName={group.typeName}
        description="Changes apply to all of them. Moving keeps their spacing."
        onFocus={onFocusSelection}
        actions={actions}
        sections={sections}
      />
    );
  }

  const identity = describeSelection(entity, null);
  // Named as the Outliner names it, so the two always agree.
  const outlinerName = entityLabel(entity).trim();
  const title = outlinerName ? outlinerName.charAt(0).toUpperCase() + outlinerName.slice(1) : identity.name;
  return (
    <InspectorHeader
      media={<SelectionMedia entity={entity} commonArchive={commonArchive} commonBrresSummaries={commonBrresSummaries} />}
      title={title}
      typeName={identity.typeName}
      description={identity.summary}
      onFocus={onFocusSelection}
      actions={actions}
      sections={sections}
    />
  );
}

/** What only makes sense for several records at once. */
function SelectionCategory({ entities, objectOptions, canBatchReplaceObjects, onReplaceObjectTypes }: KmpInspectorProps) {
  const [objectId, setObjectId] = useState<number | null>(null);
  const firstObject = entities.find((candidate) => candidate.objectId !== undefined)?.objectId ?? null;
  const effectiveObjectId = objectId ?? firstObject;
  if (!canBatchReplaceObjects || effectiveObjectId === null) return null;
  const allObjects = entities.every((candidate) => kmpRecordKind(candidate.section) === 'object');
  if (!allObjects) return null;
  return (
    <DetailsCategory name="Selection">
      <PropertyRow label="Change all to" help="Swap every selected object for another object type, keeping where they are." wide>
        <div className="propStack">
          <ObjectIdSelect value={effectiveObjectId} options={objectOptions} onChange={setObjectId} />
          <div className="propActions">
            <Button size="sm" disabled={entities.every((candidate) => candidate.objectId === effectiveObjectId)} onClick={() => onReplaceObjectTypes(effectiveObjectId)}>
              Change {entities.length} objects
            </Button>
          </div>
        </div>
      </PropertyRow>
    </DetailsCategory>
  );
}
