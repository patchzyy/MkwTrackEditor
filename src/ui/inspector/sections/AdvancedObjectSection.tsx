import type { KmpEntity } from '../../../lib/kmp';
import type { ObjectOption } from '../../objects/objectCatalog';
import { formatPresenceFlagsHex, type ObjectInspectorProfile } from '../../objects/objectProfiles';
import { NumberRow } from '../fields/rows';
import { ObjectIdSelect } from '../fields/ObjectIdSelect';
import { objectSettingFields } from '../objectSettings/objectSettingSchemas';
import { ObjectSettingsFields } from '../objectSettings/ObjectSettingsFields';
import { PropertyRow } from '../PropertySheet';

/**
 * The raw object record, for the Advanced category: the type picker over every object in the
 * game, the technical settings (ids, overrides), the eight raw setting slots and the presence
 * bit mask. Slots that no named setting explains are labelled as such.
 */
export function AdvancedObjectSection({
  entity,
  objectProfile,
  objectOptions,
  onChangeObjectId,
  onChangeObjectSetting,
  onChangePresenceFlags,
}: {
  entity: KmpEntity;
  objectProfile?: ObjectInspectorProfile | null;
  objectOptions: ObjectOption[];
  onChangeObjectId: (objectId: number) => void;
  onChangeObjectSetting: (settingIndex: number, value: number) => void;
  onChangePresenceFlags: (value: number) => void;
}) {
  if (entity.objectId === undefined && !entity.objectSettings && entity.presenceFlags === undefined) return null;
  const named = objectSettingFields(objectProfile?.title, entity.objectId);
  return (
    <>
      {entity.objectId !== undefined && (
        <PropertyRow label="Object type" help={`Object id ${entity.objectId} (0x${entity.objectId.toString(16).toUpperCase()}). Changing it turns this into a different object.`} wide>
          <ObjectIdSelect value={entity.objectId} options={objectOptions} onChange={onChangeObjectId} />
        </PropertyRow>
      )}
      {objectProfile && <ObjectSettingsFields scope="advanced" entity={entity} objectProfile={objectProfile} onChangeObjectSetting={onChangeObjectSetting} />}
      {entity.objectSettings?.map((setting, index) => {
        const meaning = named.find((field) => field.index === index);
        return (
          <NumberRow
            key={index}
            label={`Raw slot ${index + 1}`}
            help={meaning ? `Stored value behind "${meaning.label}".` : 'Not used by this object as far as the editor knows.'}
            value={setting}
            min={0}
            max={0xffff}
            integer
            onChange={(value) => onChangeObjectSetting(index, Math.max(0, Math.min(0xffff, Math.trunc(value))))}
          />
        );
      })}
      {entity.presenceFlags !== undefined && (
        <NumberRow
          label="Presence flags"
          help={`${formatPresenceFlagsHex(entity.presenceFlags)}. Only the bottom three bits matter in the original game.`}
          value={entity.presenceFlags}
          min={0}
          max={0xffff}
          integer
          onChange={(value) => onChangePresenceFlags(Math.max(0, Math.min(0xffff, Math.trunc(value))))}
        />
      )}
    </>
  );
}
