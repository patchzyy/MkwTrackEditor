import type { KmpBattleFinishField, KmpCannonField, KmpEntity, KmpRespawnField } from '../../../lib/kmp';
import { ChoiceRow, NumberRow } from '../fields/rows';
import { cannonEffectOptions } from '../optionTables';
import { DetailsCategory } from '../PropertySheet';
import { useMixed } from '../selectionContext';
import type { InspectorScope } from './scope';

const clamp16 = (value: number) => Math.max(0, Math.min(0xffff, Math.trunc(value)));

/**
 * Respawn points, cannon targets and battle finish points. A respawn point is defined by where
 * it is and which way it faces, so its two raw words are Advanced; a cannon target's number and
 * flight are the whole point of it and stay up front.
 */
export function RespawnCannonSection({
  entity,
  scope,
  onChangeRespawnField,
  onChangeCannonField,
  onChangeBattleFinishField,
}: {
  entity: KmpEntity;
  scope: InspectorScope;
  onChangeRespawnField: (field: KmpRespawnField, value: number) => void;
  onChangeCannonField: (field: KmpCannonField, value: number) => void;
  onChangeBattleFinishField: (field: KmpBattleFinishField, value: number) => void;
}) {
  const mixed = useMixed(entity);
  if (scope === 'advanced') {
    return (
      <>
        {entity.respawn && (
          <>
            <NumberRow label="Respawn id" value={entity.respawn.id} min={0} max={0xffff} integer onChange={(value) => onChangeRespawnField('id', clamp16(value))} />
            <NumberRow label="Sound data" value={entity.respawn.soundData} min={0} max={0xffff} integer onChange={(value) => onChangeRespawnField('soundData', clamp16(value))} />
          </>
        )}
        {entity.battleFinish && (
          <NumberRow label="Finish id" value={entity.battleFinish.id} min={0} max={0xffff} integer onChange={(value) => onChangeBattleFinishField('id', clamp16(value))} />
        )}
      </>
    );
  }

  if (!entity.cannon) return null;
  return (
    <DetailsCategory name="Cannon target">
      <NumberRow
        label="Cannon number"
        help="Cannons whose number matches fire drivers to this point."
        value={entity.cannon.id}
        min={0}
        max={0xffff}
        integer
        mixed={mixed((candidate) => candidate.cannon?.id)}
        onChange={(value) => onChangeCannonField('id', clamp16(value))}
      />
      <ChoiceRow
        label="Flight"
        help="How the driver flies to this point."
        value={entity.cannon.effect}
        options={cannonEffectOptions}
        defaultValue={0}
        mixed={mixed((candidate) => candidate.cannon?.effect)}
        onChange={(value) => onChangeCannonField('effect', value)}
      />
    </DetailsCategory>
  );
}
