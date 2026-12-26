import { Plus, Repeat, Trash2, X } from 'lucide-react';
import { Button } from '../../components/Button';
import { Select } from '../../components/Select';
import { InspectorActionsMenu } from '../InspectorHeader';
import { ActionsRow, ValueRow } from '../fields/rows';
import { DetailsCategory, PropertyRow } from '../PropertySheet';
import { useRecordTools } from '../recordToolsContext';

const MAX_LINKS = 6;

/**
 * Where an enemy route point, item route point or checkpoint sits in its path, the edits made
 * constantly (insert, delete, split, join), and which groups lead in and out. Rare whole-group
 * edits sit in the category's "⋯".
 */
export function PathSection() {
  const tools = useRecordTools();
  const path = tools?.context.path;
  if (!tools || !path) return null;
  const pathName = capitalize(path.pathLabel);
  return (
    <DetailsCategory name="Path">
      <ValueRow label="Position" help={`Point ${path.localIndex + 1} of ${path.groupSize} in group ${path.groupIndex + 1}.`}>
        Point {path.localIndex + 1} of {path.groupSize}, group {path.groupIndex + 1} of {path.groupCount}
      </ValueRow>
      <ActionsRow>
        <Button size="sm" tooltip={`Add a ${path.pointLabel} halfway to the previous one`} onClick={tools.onInsertPointBefore}>
          Insert before
        </Button>
        <Button size="sm" tooltip={`Add a ${path.pointLabel} halfway to the next one`} onClick={tools.onInsertPointAfter}>
          Insert after
        </Button>
        <Button size="sm" tooltip={`Delete this ${path.pointLabel}`} onClick={tools.onDeletePoint}>
          Delete
        </Button>
      </ActionsRow>
      <ActionsRow>
        <Button size="sm" disabled={!path.canSplit} disabledReason="Pick a point that is not the first in its group" tooltip="Start a new group at this point" onClick={tools.onSplitGroup}>
          Split here
        </Button>
        <Button size="sm" disabled={!path.canMerge} disabledReason="Only a group with exactly one plain continuation can be joined" tooltip="Join this group with the one it leads into" onClick={tools.onMergeGroup}>
          Join with next
        </Button>
        <span className="propActionsMenu">
          <InspectorActionsMenu
            label="More path actions"
            sections={[
              {
                id: 'group',
                items: [
                  { id: 'reverse-group', label: 'Reverse this group', icon: <Repeat size={14} />, onSelect: tools.onReverseGroup },
                  { id: 'reverse-path', label: `Reverse the whole ${path.pathLabel}`, icon: <Repeat size={14} />, onSelect: tools.onReversePath },
                  { id: 'delete-group', label: 'Delete this group', icon: <Trash2 size={14} />, danger: true, onSelect: tools.onDeleteGroup },
                ],
              },
            ]}
          />
        </span>
      </ActionsRow>
      <LinkEditor
        label="Comes from"
        help={`Groups of the ${pathName.toLowerCase()} that lead into this one.`}
        links={path.prevGroups}
        groupCount={path.groupCount}
        onChange={(links) => tools.onChangeGroupLinks('prev', links)}
      />
      <LinkEditor
        label="Leads to"
        help={path.canLink ? 'Up to six groups can follow this one. You can also drag a group end onto another group in the viewport.' : 'This group already has the maximum of six connections.'}
        links={path.nextGroups}
        groupCount={path.groupCount}
        onChange={(links) => tools.onChangeGroupLinks('next', links)}
      />
    </DetailsCategory>
  );
}

/** A group's links as removable chips plus an "add" picker, clamped to the game's limit of six. */
function LinkEditor({ label, help, links, groupCount, onChange }: { label: string; help: string; links: number[]; groupCount: number; onChange: (links: number[]) => void }) {
  const options = Array.from({ length: groupCount }, (_, index) => index).filter((index) => !links.includes(index));
  return (
    <PropertyRow label={label} help={help}>
      <span className="propChips">
        {links.length === 0 && <span className="propChipsEmpty">None</span>}
        {links.map((groupIndex) => (
          <button
            key={groupIndex}
            type="button"
            className="propChip"
            aria-label={`Remove group ${groupIndex + 1}`}
            onClick={(event) => {
              event.preventDefault();
              onChange(links.filter((value) => value !== groupIndex));
            }}
          >
            Group {groupIndex + 1}
            <X size={10} aria-hidden="true" />
          </button>
        ))}
        {links.length < MAX_LINKS && options.length > 0 && (
          <Select label={`Add to ${label.toLowerCase()}`} value="" className="propChipAdd" onChange={(next) => next !== '' && onChange([...links, Number(next)])}>
            <option value="">Add…</option>
            {options.map((index) => (
              <option key={index} value={index}>
                Group {index + 1}
              </option>
            ))}
          </Select>
        )}
      </span>
    </PropertyRow>
  );
}

/** A movement route (objects, cameras): where this point is, add one at the end, reverse it. */
export function RouteToolsRows() {
  const tools = useRecordTools();
  const route = tools?.context.route;
  if (!tools || !route) return null;
  return (
    <>
      <ValueRow label="Point">
        {route.pointIndex + 1} of {route.pointCount}
      </ValueRow>
      <ActionsRow>
        <Button size="sm" icon={<Plus size={12} />} onClick={tools.onAppendRoutePoint}>
          Add point at end
        </Button>
        <Button size="sm" icon={<Repeat size={12} />} onClick={tools.onReverseRoute}>
          Reverse
        </Button>
      </ActionsRow>
    </>
  );
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
