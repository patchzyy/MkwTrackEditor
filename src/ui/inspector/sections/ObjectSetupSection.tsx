import { TriangleAlert } from 'lucide-react';
import type { KmpEntity } from '../../../lib/kmp';
import { setMaskedBits } from '../../../lib/kmpEdit';
import type { ObjectOption } from '../../objects/objectCatalog';
import type { ObjectInspectorProfile } from '../../objects/objectProfiles';
import { ChoiceRow, ToggleRow } from '../fields/rows';
import { objectFamilyOptions } from '../objectIdentity';
import { ObjectSettingsFields } from '../objectSettings/ObjectSettingsFields';
import { useMixed } from '../selectionContext';

/** The game modes an object can be switched on for, in plain words. */
export const PRESENCE_MODES = [
  { mask: 0x01, label: 'Single player', help: 'Grand Prix, VS and time trials with one player on screen.' },
  { mask: 0x02, label: 'Two players', help: 'Two-player split screen.' },
  { mask: 0x04, label: 'Three or four players', help: 'Three and four-player split screen.' },
] as const;

/**
 * What an object needs up front: which variant it is and its own settings by meaning
 * (`part="settings"`), or the game modes it appears in (`part="presence"`). The raw object id,
 * the eight raw slots and the presence bit mask are under Advanced.
 */
export function ObjectSetupSection({
  entity,
  objectProfile,
  objectVariantOptions,
  onChangeObjectId,
  onChangePresenceFlags,
  onChangeObjectSetting,
  part = 'settings',
}: {
  entity: KmpEntity;
  objectProfile: ObjectInspectorProfile | null;
  objectVariantOptions: ObjectOption[];
  onChangeObjectId: (objectId: number) => void;
  onChangePresenceFlags: (value: number, mask?: number) => void;
  onChangeObjectSetting: (settingIndex: number, value: number) => void;
  part?: 'settings' | 'presence';
}) {
  const mixed = useMixed(entity);
  if (entity.objectId === undefined || !objectProfile) return null;
  const presenceFlags = entity.presenceFlags;
  if (part === 'presence') {
    if (presenceFlags === undefined) return null;
    return (
      <>
        {PRESENCE_MODES.map((mode) => (
          <ToggleRow
            key={mode.mask}
            label={mode.label}
            help={mode.help}
            checked={(presenceFlags & mode.mask) !== 0}
            mixed={mixed((candidate) => ((candidate.presenceFlags ?? 0) & mode.mask) !== 0)}
            onChange={(checked) => onChangePresenceFlags(setMaskedBits(presenceFlags, mode.mask, checked), mode.mask)}
          />
        ))}
      </>
    );
  }
  const warning = objectBehaviourWarning(objectProfile, entity);
  const family = objectFamilyOptions(entity.objectId);
  const variants = family.length > 1 ? family : objectVariantOptions.map((option) => ({ value: option.id, label: option.label }));
  return (
    <>
      {variants.length > 1 && (
        <ChoiceRow
          label={family.length > 1 ? 'Variant' : sentenceCase(objectProfile.variantLabel ?? 'Variant')}
          value={entity.objectId}
          options={variants}
          mixed={mixed((candidate) => candidate.objectId)}
          onChange={onChangeObjectId}
        />
      )}
      <ObjectSettingsFields entity={entity} objectProfile={objectProfile} onChangeObjectSetting={onChangeObjectSetting} />
      {warning && (
        <p className="detailsWarning">
          <TriangleAlert size={12} aria-hidden="true" />
          <span>{warning}</span>
        </p>
      )}
    </>
  );
}

function sentenceCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
}

/** The one-line warning a few objects need, when their setup will misbehave in the game. */
export function objectBehaviourWarning(profile: ObjectInspectorProfile, entity: Pick<KmpEntity, 'objectSettings'>): string | null {
  if (profile.title === 'Falling Rock' && entity.objectSettings && entity.objectSettings[2] === 0) {
    return 'This setup crashes the original game. Use "Apply safe defaults" in the ⋯ menu.';
  }
  if (profile.title === 'Roulette Platform') {
    return 'Must sit at the world centre, unrotated, at scale 1. "Apply required defaults" in the ⋯ menu does that.';
  }
  return null;
}
