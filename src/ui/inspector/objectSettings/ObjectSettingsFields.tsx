import type { KmpEntity } from '../../../lib/kmp';
import { decodeWrappedSpin, encodeWrappedSpin, toSigned16, toUnsigned16 } from '../../../lib/kmpEdit';
import { spinDirectionOptions } from '../../objects/objectOptionTables';
import type { ObjectInspectorProfile } from '../../objects/objectProfiles';
import { ChoiceRow, NumberRow, ToggleRow } from '../fields/rows';
import { useMixed } from '../selectionContext';
import { objectSettingFields, type ObjectSettingField } from './objectSettingSchemas';

/**
 * An object's own settings, each a named row with a friendly control (see
 * `objectSettingSchemas`). `scope` picks the everyday fields or the technical ones (ids,
 * overrides) that belong under Advanced.
 */
export function ObjectSettingsFields({
  entity,
  objectProfile,
  onChangeObjectSetting,
  scope = 'essentials',
}: {
  entity: KmpEntity;
  objectProfile: ObjectInspectorProfile;
  onChangeObjectSetting: (settingIndex: number, value: number) => void;
  scope?: 'essentials' | 'advanced';
}) {
  const mixed = useMixed(entity);
  const settings = entity.objectSettings;
  if (!settings) return null;
  const fields = objectSettingFields(objectProfile.title, entity.objectId).filter((field) => (scope === 'advanced') === Boolean(field.advanced));
  if (fields.length === 0) return null;
  return (
    <>
      {fields.map((field, position) => (
        <SettingRow
          key={`${field.index}-${field.kind}-${position}`}
          field={field}
          value={settings[field.index] ?? 0}
          mixed={mixed((candidate) => candidate.objectSettings?.[field.index])}
          onChange={(value) => onChangeObjectSetting(field.index, value)}
        />
      ))}
    </>
  );
}

function SettingRow({ field, value, mixed, onChange }: { field: ObjectSettingField; value: number; mixed: boolean; onChange: (value: number) => void }) {
  const common = { label: field.label, help: field.help, mixed };
  switch (field.kind) {
    case 'number':
      return field.signed ? (
        <NumberRow {...common} unit={field.unit} value={toSigned16(value)} min={-32768} max={32767} integer onChange={(next) => onChange(toUnsigned16(next))} />
      ) : (
        <NumberRow {...common} unit={field.unit} value={value} min={field.min ?? 0} max={0xffff} integer onChange={onChange} />
      );
    case 'choice':
      return <ChoiceRow {...common} unit={field.unit} value={value} options={field.options} onChange={onChange} />;
    case 'toggle': {
      const on = field.on ?? 1;
      const off = field.off ?? 0;
      return <ToggleRow {...common} checked={value === on} onChange={(checked) => onChange(checked ? on : off)} />;
    }
    case 'spinDirection': {
      const spin = decodeWrappedSpin(value);
      return <ChoiceRow {...common} value={spin.direction} options={spinDirectionOptions} onChange={(direction) => onChange(encodeWrappedSpin(spin.speed, direction))} />;
    }
    case 'spinSpeed': {
      const spin = decodeWrappedSpin(value);
      return <NumberRow {...common} value={spin.speed} min={0} max={0xffff} integer onChange={(speed) => onChange(encodeWrappedSpin(speed, spin.direction))} />;
    }
  }
}
