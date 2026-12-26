import { ArrowUpRight } from 'lucide-react';
import { GRAVITY_AREA_TYPE, planAreaTypeChange, type GravityAreaPatch, type GravityAreaRecord } from '../../../lib/gravityField';
import type { KmpAreaField, KmpEntity } from '../../../lib/kmp';
import type { ReferenceCounts } from '../../../lib/kmpEdit';
import { areaTypePickerOptions, getAreaInspectorConfig, getAreaTypeInfo, type AreaInspectorResources } from '../../areas/areaInspectorConfig';
import { GravityFieldSection } from '../../areas/GravityFieldSection';
import { useRrFeatures } from '../../rrFeatures';
import { IconButton } from '../../components/Button';
import { Select } from '../../components/Select';
import { ChoiceRow, NumberRow, SegmentRow } from '../fields/rows';
import { DetailsCategory, PropertyRow } from '../PropertySheet';
import { useRecordTools } from '../recordToolsContext';
import { useMixed } from '../selectionContext';
import type { InspectorScope } from './scope';

const NONE = 0xff;
const standardAreaTypes = areaTypePickerOptions.filter(({ value }) => value !== GRAVITY_AREA_TYPE);

/** What the gravity field inspector needs: every AREA (gate links and chains span AREAs). */
export interface AreaGravityProps {
  gravityRecords?: readonly (GravityAreaRecord | undefined)[];
  onApplyAreaPatches?: (patches: GravityAreaPatch[]) => void;
  onExtendGravityChain?: () => void;
  onSelectArea?: (index: number) => void;
}

/**
 * Areas. Up front: what the area does (picked by meaning), its shape, and the one or two things
 * that type points at, each named for what it means for that type. Overlap priority and settings
 * the type does not read are Advanced. Gravity fields get their own controls.
 */
export function AreaSection({
  entity,
  scope,
  referenceCounts,
  areaInspectorResources,
  onChangeAreaField,
  gravityRecords,
  onApplyAreaPatches,
  onExtendGravityChain,
  onSelectArea,
}: {
  entity: KmpEntity;
  scope: InspectorScope;
  referenceCounts: ReferenceCounts;
  areaInspectorResources: AreaInspectorResources;
  onChangeAreaField: (field: KmpAreaField, value: number) => void;
} & AreaGravityProps) {
  const tools = useRecordTools();
  const rrFeatures = useRrFeatures();
  const mixed = useMixed(entity);
  const area = entity.area;
  if (!area) return null;
  const config = getAreaInspectorConfig(area.type, areaInspectorResources);
  const gravityRecord = gravityRecords?.[entity.index];
  const isGravity = area.type === GRAVITY_AREA_TYPE;
  const changeType = (type: number) => {
    if (!rrFeatures && type === GRAVITY_AREA_TYPE) return;
    // Entering / leaving a gravity field rewrites the fields it repurposes.
    if (gravityRecord && onApplyAreaPatches && (isGravity || type === GRAVITY_AREA_TYPE)) onApplyAreaPatches(planAreaTypeChange(gravityRecord, type));
    else onChangeAreaField('type', type);
  };
  const clamp16 = (value: number) => Math.max(0, Math.min(0xffff, Math.trunc(value)));

  if (scope === 'advanced') {
    return (
      <>
        <NumberRow
          label="Overlap priority"
          help={isGravity ? 'Where gravity fields overlap, the higher number wins; ties keep the field a kart is already in.' : 'Where two areas overlap, the higher number wins.'}
          value={area.priority}
          min={0}
          max={255}
          integer
          defaultValue={0}
          onChange={(next) => onChangeAreaField('priority', Math.max(0, Math.min(0xff, Math.trunc(next))))}
        />
        {!isGravity && (
          <>
            {!config.setting1Label && <NumberRow label="Setting 1 (raw)" value={area.setting1} min={0} max={0xffff} integer onChange={(next) => onChangeAreaField('setting1', clamp16(next))} />}
            {!config.setting2Label && <NumberRow label="Setting 2 (raw)" value={area.setting2} min={0} max={0xffff} integer onChange={(next) => onChangeAreaField('setting2', clamp16(next))} />}
            <NumberRow label="Type (raw)" value={area.type} min={0} max={255} integer onChange={(next) => changeType(Math.max(0, Math.min(0xff, Math.trunc(next))))} />
          </>
        )}
      </>
    );
  }

  const showGravity = rrFeatures && isGravity && !!gravityRecord && !!gravityRecords && !!onApplyAreaPatches;
  return (
    <>
      <DetailsCategory name="Area">
        <ChoiceRow label="Type" help={getAreaTypeInfo(area.type).summary} value={area.type} options={rrFeatures || isGravity ? areaTypePickerOptions : standardAreaTypes} mixed={mixed((candidate) => candidate.area?.type)} onChange={changeType} />
        {isGravity && !rrFeatures && <p className="detailsNote">Turn on Retro Rewind in the top bar to edit this field.</p>}
        {!isGravity && (
          <>
            <SegmentRow
              label="Shape"
              value={area.shape === 1 ? 'cylinder' : 'box'}
              mixed={mixed((candidate) => candidate.area?.shape)}
              options={[
                { value: 'box', label: 'Box' },
                { value: 'cylinder', label: 'Cylinder' },
              ]}
              onChange={(next) => onChangeAreaField('shape', next === 'cylinder' ? 1 : 0)}
            />
            {(config.cameraLabel || area.cameraIndex !== NONE) && (
              <ReferenceRow
                label={config.cameraLabel ?? 'Camera'}
                value={area.cameraIndex}
                count={referenceCounts.cameras}
                itemLabel="Camera"
                firstNumber={0}
                onChange={(next) => onChangeAreaField('cameraIndex', next)}
                onOpen={tools ? (index) => tools.onSelectEntity(`CAME-${index}`) : undefined}
              />
            )}
            {(config.routeLabel || area.routeIndex !== NONE) && (
              <ReferenceRow
                label={config.routeLabel ?? 'Route'}
                value={area.routeIndex}
                count={referenceCounts.routes}
                itemLabel="Route"
                onChange={(next) => onChangeAreaField('routeIndex', next)}
                onOpen={tools ? (index) => tools.onSelectEntity(`POTI-${index}-0`) : undefined}
              />
            )}
            {(config.enemyLabel || area.enemyIndex !== NONE) && (
              <ReferenceRow
                label={config.enemyLabel ?? 'Driver route point'}
                value={area.enemyIndex}
                count={referenceCounts.enemyPoints}
                itemLabel="Driver route point"
                onChange={(next) => onChangeAreaField('enemyIndex', next)}
                onOpen={tools ? (index) => tools.onSelectEntity(`ENPT-${index}`) : undefined}
              />
            )}
            {config.setting1Label &&
              (config.setting1Options?.length ? (
                <ChoiceRow
                  label={config.setting1Label}
                  value={area.setting1}
                  options={config.setting1Options}
                  mixed={mixed((candidate) => candidate.area?.setting1)}
                  onChange={(next) => onChangeAreaField('setting1', next)}
                />
              ) : (
                <NumberRow label={config.setting1Label} value={area.setting1} min={0} max={0xffff} integer mixed={mixed((candidate) => candidate.area?.setting1)} onChange={(next) => onChangeAreaField('setting1', clamp16(next))} />
              ))}
            {config.setting2Label && (
              <NumberRow
                label={config.setting2Label}
                unit={config.setting2Unit}
                value={area.setting2}
                min={0}
                max={0xffff}
                integer
                mixed={mixed((candidate) => candidate.area?.setting2)}
                onChange={(next) => onChangeAreaField('setting2', clamp16(next))}
              />
            )}
          </>
        )}
      </DetailsCategory>
      {showGravity && gravityRecord && gravityRecords && onApplyAreaPatches && (
        <GravityFieldSection record={gravityRecord} records={gravityRecords} onApplyPatches={onApplyAreaPatches} onExtendChain={onExtendGravityChain} onSelectArea={onSelectArea} />
      )}
    </>
  );
}

/** Picks another record by index, shown 1-based like the Outliner, with a link that selects it. */
function ReferenceRow({
  label,
  value,
  count,
  itemLabel,
  firstNumber = 1,
  onChange,
  onOpen,
}: {
  label: string;
  value: number;
  count: number;
  itemLabel: string;
  /** Cameras count from 0 everywhere else in the editor; the rest from 1. */
  firstNumber?: number;
  onChange: (value: number) => void;
  onOpen?: (index: number) => void;
}) {
  const missing = value !== NONE && value >= count;
  return (
    <PropertyRow label={label}>
      <span className="propLink">
        <Select label={label} value={value} onChange={(next) => onChange(Number(next))}>
          <option value={NONE}>None</option>
          {missing && (
            <option value={value}>
              {itemLabel} {value + firstNumber} (missing)
            </option>
          )}
          {Array.from({ length: count }, (_, index) => (
            <option key={index} value={index}>
              {itemLabel} {index + firstNumber}
            </option>
          ))}
        </Select>
        {onOpen && value !== NONE && !missing && (
          <IconButton size="sm" variant="ghost" icon={<ArrowUpRight size={13} />} tooltip={`Select ${itemLabel.toLowerCase()} ${value + firstNumber}`} onClick={() => onOpen(value)} />
        )}
      </span>
    </PropertyRow>
  );
}
