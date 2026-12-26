import type { KmpEntity } from '../../../lib/kmp';
import { ChoiceRow } from '../fields/rows';
import { DetailsCategory } from '../PropertySheet';

const PLAYER_OPTIONS = [{ value: -1, label: 'Everyone' }, ...Array.from({ length: 12 }, (_, index) => ({ value: index, label: `Player ${index + 1} only` }))];

/**
 * Start positions. Races leave "Who starts here" on Everyone and let the grid spread the drivers
 * out; battle arenas pin one start position to each player.
 */
export function StartPointSection({ entity, onChangePlayerIndex }: { entity: KmpEntity; onChangePlayerIndex: (playerIndex: number) => void }) {
  if (entity.section !== 'KTPT' || entity.ktptPlayerIndex === undefined) return null;
  const playerIndex = entity.ktptPlayerIndex < 0 ? -1 : entity.ktptPlayerIndex;
  return (
    <DetailsCategory name="Start position">
      <ChoiceRow
        label="Who starts here"
        help="Everyone: the starting grid spreads all drivers out from here, which is what a race track wants. Battle arenas give each player their own start."
        value={playerIndex}
        options={PLAYER_OPTIONS}
        defaultValue={-1}
        onChange={onChangePlayerIndex}
      />
    </DetailsCategory>
  );
}
