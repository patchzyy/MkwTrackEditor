import type { KmpEntity, KmpStageField } from '../../../lib/kmp';
import { ColorField } from '../../components/ColorField';
import { NumberRow, SegmentRow, ToggleRow } from '../fields/rows';
import { clampByte } from '../postEffectResources';
import { DetailsCategory, PropertyRow } from '../PropertySheet';
import type { InspectorScope } from './scope';

/**
 * Track-wide settings: how many laps, which side the leader starts on, how close the grid is,
 * the race speed and the sun flare. The two reserved bytes are Advanced.
 */
export function StageSection({
  entity,
  scope,
  onChangeStageField,
  onChangeStageFlareColor,
  withSunFlare = true,
  title = 'Race',
}: {
  entity: KmpEntity;
  /** The category name; the World tab calls it "Track settings". */
  title?: string;
  scope: InspectorScope;
  /** Leave the sun flare out where another panel already shows it. */
  withSunFlare?: boolean;
  onChangeStageField: (field: KmpStageField, value: number) => void;
  onChangeStageFlareColor: (channelIndex: number, value: number) => void;
}) {
  const stage = entity.stage;
  if (!stage) return null;

  if (scope === 'advanced') {
    return (
      <>
        <NumberRow label="Speed (raw)" help="Stored speed multiplier. 0 means normal speed; the game keeps only the top two bytes of this number." value={stage.speedMod} step={0.1} precision={3} onChange={(value) => onChangeStageField('speedMod', value)} />
        <NumberRow label="Reserved byte 1" help="Unused by the game. Kept so an export matches the original file." value={stage.unknown1} min={0} max={255} integer onChange={(value) => onChangeStageField('unknown1', clampByte(value))} />
        <NumberRow label="Reserved byte 2" help="Unused by the game. Kept so an export matches the original file." value={stage.unknown2} min={0} max={255} integer onChange={(value) => onChangeStageField('unknown2', clampByte(value))} />
      </>
    );
  }

  const speed = stage.speedMod === 0 ? 1 : stage.speedMod;
  const flare = [0, 1, 2, 3].map((channel) => stage.flareColor[channel] ?? 0);
  const setFlare = (next: number[]) => {
    for (let channel = 0; channel < 4; channel++) if (next[channel] !== flare[channel]) onChangeStageFlareColor(channel, next[channel]);
  };
  return (
    <>
      <DetailsCategory name={title} help="How the race is set up on this track: laps, the starting grid and the speed.">
        <NumberRow label="Laps" help="Every retail track uses three." value={stage.lapCount} min={1} max={9} integer defaultValue={3} onChange={(value) => onChangeStageField('lapCount', Math.max(1, Math.min(9, Math.round(value))))} />
        <SegmentRow
          label="Leader starts on"
          help="The side of the starting grid the driver in first place lines up on."
          value={stage.polePosition === 1 ? 'right' : 'left'}
          options={[
            { value: 'left', label: 'Left' },
            { value: 'right', label: 'Right' },
          ]}
          onChange={(side) => onChangeStageField('polePosition', side === 'right' ? 1 : 0)}
        />
        <SegmentRow
          label="Grid"
          help="How far apart the drivers line up."
          value={stage.driverDistance === 1 ? 'close' : 'normal'}
          options={[
            { value: 'normal', label: 'Normal' },
            { value: 'close', label: 'Close together' },
          ]}
          onChange={(grid) => onChangeStageField('driverDistance', grid === 'close' ? 1 : 0)}
        />
        <NumberRow
          label="Speed"
          unit="×"
          help="Makes everything drive faster or slower. Some distributions ignore it."
          value={speed}
          min={0.1}
          max={10}
          step={0.05}
          precision={2}
          defaultValue={1}
          onChange={(value) => onChangeStageField('speedMod', value === 1 ? 0 : value)}
        />
      </DetailsCategory>
      {withSunFlare && <DetailsCategory name="Sun flare">
        <PropertyRow
          label="Colour"
          help="The colour of the flare drawn over the screen when the camera faces the sun, and how strong it is (0 to 255)."
        >
          <ColorField
            label="Sun flare"
            value={[flare[0], flare[1], flare[2]]}
            alpha={flare[3]}
            onChange={([r, g, b]) => setFlare([r, g, b, flare[3]])}
            onChangeAlpha={(alpha) => setFlare([flare[0], flare[1], flare[2], clampByte(alpha)])}
          />
        </PropertyRow>
        <ToggleRow label="Flash" help="The white flash the flare makes as the sun passes the camera." checked={stage.lensFlareFlash === 1} onChange={(on) => onChangeStageField('lensFlareFlash', on ? 1 : 0)} />
      </DetailsCategory>}
    </>
  );
}
