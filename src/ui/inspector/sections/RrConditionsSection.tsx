import { Fragment } from 'react';
import type { KmpEntity } from '../../../lib/kmp';
import { GROUP_INVERT, GROUP_LAPS, readObjectCondition, type ObjectConditionField } from '../../../lib/rrConditions';
import { Button } from '../../components/Button';
import { useRrFeatures } from '../../rrFeatures';
import { ChoiceRow, NumberRow, ToggleRow } from '../fields/rows';
import { DetailsCategory, PropertyRow } from '../PropertySheet';
import { useMixed } from '../selectionContext';

type ObjectEdit = (field: ObjectConditionField, value: number) => void;
type GroupEdit = (mask: number, checked: boolean) => void;

export interface RrConditionActions {
  onChangeObjectCondition?: ObjectEdit;
  onChangeRouteCondition?: GroupEdit;
}

export function RrConditionsSection({ entity, onChangeObjectCondition, onChangeRouteCondition }: { entity: KmpEntity } & RrConditionActions) {
  const enabled = useRrFeatures();
  if (!enabled) return null;
  if (entity.section === 'GOBJ' && onChangeObjectCondition) return <ObjectConditions entity={entity} onChange={onChangeObjectCondition} />;
  if (entity.routeGroup && onChangeRouteCondition) return <RouteConditions entity={entity} onChange={onChangeRouteCondition} />;
  return null;
}

const modes = [
  { value: 0, label: 'None' },
  { value: 1, label: 'Show on laps' },
  { value: 3, label: 'Hide on laps' },
  { value: 2, label: 'Show in regions' },
  { value: 4, label: 'Hide in regions' },
  { value: 5, label: 'Show by progress' },
  { value: 6, label: 'Hide by progress' },
];

function describeCondition(entity: KmpEntity) {
  const { mode, start, end, inverted, checkpoint, progress, startPercent, endPercent } = readObjectCondition(entity);
  if (!mode) return 'No condition.';
  const unit = checkpoint ? 'region' : 'lap';
  const from = `${unit} ${start}${progress ? ` at ${startPercent}%` : ''}`;
  const to = `${unit} ${end}${progress ? ` at ${endPercent}%` : ''}`;
  const step = (lap: number, percent: number) => Math.min(799, (lap - 1) * 100 + percent);
  const wraps = progress ? step(start, startPercent) > step(end, endPercent) : start > end;
  const range = from === to ? `on ${from}` : `from ${from} to ${to}`;
  return `${inverted ? 'Hidden' : 'Active only'} ${range}${wraps ? ' (wraps around)' : ''}.`;
}

function ObjectConditions({ entity, onChange }: { entity: KmpEntity; onChange: ObjectEdit }) {
  const mixed = useMixed(entity);
  const condition = readObjectCondition(entity);
  const mixedMode = mixed((candidate) => readObjectCondition(candidate).mode);
  const unit = condition.checkpoint ? ' region' : ' lap';
  const help = 'Laps run from 1 to 8. Checkpoint regions run from 0 to 7, dividing the checkpoint list into eight parts. A later start wraps around.';
  function field(key: ObjectConditionField) {
    return {
      value: condition[key],
      mixed: mixed((candidate) => readObjectCondition(candidate)[key]),
      onChange: (value: number) => onChange(key, value),
    };
  }
  return (
    <DetailsCategory name="Conditional objects" help="Setting a condition enables object rules for this track. Manage them under World → Retro Rewind.">
      <ChoiceRow label="Condition" options={modes} help="Choose when this object appears. Regions divide the checkpoint list into eight parts. Progress uses a percentage of the lap." {...field('mode')} />
      {!mixedMode && condition.mode !== 0 && (['start', 'end'] as const).map((key) => {
        const label = key === 'start' ? 'Start' : 'End';
        return (
          <Fragment key={key}>
            <NumberRow label={label + unit} help={help} integer min={condition.checkpoint ? 0 : 1} max={condition.checkpoint ? 7 : 8} {...field(key)} />
            {condition.progress && <NumberRow label={label + ' progress'} unit="%" help="How far through this lap the driver must be." integer min={0} max={100} {...field(key === 'start' ? 'startPercent' : 'endPercent')} />}
          </Fragment>
        );
      })}
      <p className="detailsNote">{mixed(describeCondition) ? 'Selected objects have different conditions.' : describeCondition(entity)}</p>
    </DetailsCategory>
  );
}

const laps = [1, 2, 3, 4, 5, 6, 7, 8];

function RouteConditions({ entity, onChange }: { entity: KmpEntity; onChange: GroupEdit }) {
  const mixed = useMixed(entity);
  const flags = entity.routeGroup!.linkFlags;
  const inverted = !!(flags & GROUP_INVERT);
  const mixedInvert = mixed((candidate) => (candidate.routeGroup?.linkFlags ?? 0) & GROUP_INVERT);
  const mixedLaps = mixed((candidate) => (candidate.routeGroup?.linkFlags ?? 0) & GROUP_LAPS);
  const selected = laps.filter((lap) => flags & (1 << lap));
  const description = mixedLaps || mixedInvert
    ? 'Selected groups have different lap rules.'
    : selected.length === 0 ? 'Enabled on all laps.' : `${inverted ? 'Enabled only' : 'Disabled'} on ${selected.length === 1 ? 'lap' : 'laps'} ${selected.join(', ')}.`;
  return (
    <DetailsCategory name="Route group conditions" help="Applies to the entire group. Editing a rule enables route conditions under World → Retro Rewind.">
      <PropertyRow
        wide
        label={mixedInvert ? 'Selected laps' : inverted ? 'Only enable on laps' : 'Disabled laps'}
        help="Select any laps from 1 to 8. Clear all laps to allow this group on every lap."
        mixed={mixedLaps}
        onReset={selected.length || mixedLaps ? () => onChange(GROUP_LAPS, false) : undefined}
      >
        <span className="propChips">
          {laps.map((lap) => {
            const bit = 1 << lap;
            const differs = mixed((candidate) => (candidate.routeGroup?.linkFlags ?? 0) & bit);
            const active = !!(flags & bit);
            return (
              <Button key={lap} size="sm" aria-label={`Lap ${lap}`} aria-pressed={differs ? 'mixed' : active} onClick={() => onChange(bit, differs || !active)}>
                {differs ? `${lap} ±` : lap}
              </Button>
            );
          })}
        </span>
      </PropertyRow>
      <ToggleRow label="Only selected laps" checked={inverted} mixed={mixedInvert} help="Turn on to use this route only on selected laps. Turn off to skip those laps. Clear the selection to use the route on every lap." onChange={(checked) => onChange(GROUP_INVERT, checked)} />
      <p className="detailsNote">{description}</p>
    </DetailsCategory>
  );
}
