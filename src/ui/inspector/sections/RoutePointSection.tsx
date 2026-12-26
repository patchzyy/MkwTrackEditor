import type { KmpEntity } from '../../../lib/kmp';
import { ChoiceRow, NumberRow, SegmentRow } from '../fields/rows';
import {
  enemyRouteSetting1Options,
  enemyRouteSetting2Options,
  itemRouteSetting1Options,
  itemRouteSetting2Options,
} from '../optionTables';
import { DetailsCategory } from '../PropertySheet';
import { useMixed } from '../selectionContext';
import { RouteToolsRows } from './PathSection';
import type { InspectorScope } from './scope';

/**
 * Enemy and item route points, and the points of object/camera movement routes.
 *
 * Up front: how wide the driving corridor is and what CPUs or items do at the point; for a
 * movement route, whether it curves and loops and how its owner uses each point. The
 * spare byte and raw slots are Advanced.
 */
export function RoutePointSection({
  entity,
  scope,
  onChangePointDeviation,
  onChangePointSetting,
  onChangePotiRouteSetting,
  onChangePotiPointSetting,
}: {
  entity: KmpEntity;
  scope: InspectorScope;
  onChangePointDeviation: (value: number) => void;
  onChangePointSetting: (settingIndex: number, value: number) => void;
  onChangePotiRouteSetting: (settingIndex: number, value: number) => void;
  onChangePotiPointSetting: (settingIndex: number, value: number) => void;
}) {
  const mixed = useMixed(entity);
  const pointSettings = entity.pointSettings;
  const poti = entity.poti;
  if (!pointSettings && !poti) return null;

  const owner = poti && !mixed((candidate) => candidate.poti?.owner) ? poti.owner : 'generic';
  function pointField(index: 0 | 1) {
    const key = index === 0 ? 'pointSetting1' : 'pointSetting2';
    return {
      value: poti?.[key] ?? 0,
      mixed: mixed((candidate) => candidate.poti?.[key]),
      onChange: (value: number) => onChangePotiPointSetting(index, Math.max(0, Math.min(0xffff, Math.trunc(value)))),
    };
  }

  if (scope === 'advanced') {
    if (owner === 'goomba') return <NumberRow label="Raw slot 2" {...pointField(1)} min={0} max={0xffff} integer />;
    if (owner === 'traffic') {
      return (
        <>
          <NumberRow label="Raw slot 1" {...pointField(0)} min={0} max={0xffff} integer />
          <NumberRow label="Raw slot 2" {...pointField(1)} min={0} max={0xffff} integer />
        </>
      );
    }
    if (!pointSettings) return null;
    if (entity.section === 'ENPT') {
      return (
        <NumberRow
          label="Spare byte"
          help="Unused by the game. Kept so an export matches the original file."
          value={pointSettings[2]}
          min={0}
          max={255}
          integer
          onChange={(value) => onChangePointSetting(2, Math.max(0, Math.min(0xff, Math.trunc(value))))}
        />
      );
    }
    if (entity.section === 'ITPT') return null;
    return (
      <>
        {pointSettings.map((setting, index) => (
          <NumberRow key={index} label={`Raw slot ${index + 1}`} value={setting} min={0} max={0xffff} integer onChange={(value) => onChangePointSetting(index, Math.max(0, Math.min(0xffff, Math.trunc(value))))} />
        ))}
      </>
    );
  }

  if (poti) {
    return (
      <>
        <DetailsCategory name="Route" help="Settings shared by every point of this route.">
          <SegmentRow
            label="Shape"
            help="Whether the route bends smoothly through its points or goes straight from one to the next."
            value={poti.routeSetting1 === 1 ? 'curved' : 'straight'}
            mixed={mixed((candidate) => candidate.poti?.routeSetting1)}
            options={[
              { value: 'straight', label: 'Straight' },
              { value: 'curved', label: 'Smooth' },
            ]}
            onChange={(next) => onChangePotiRouteSetting(0, next === 'curved' ? 1 : 0)}
          />
          <SegmentRow
            label="At the end"
            help="What a follower does when it reaches the last point."
            value={poti.routeSetting2 === 1 ? 'pingpong' : 'loop'}
            mixed={mixed((candidate) => candidate.poti?.routeSetting2)}
            options={[
              { value: 'loop', label: 'Loop' },
              { value: 'pingpong', label: 'Turn back' },
            ]}
            onChange={(next) => onChangePotiRouteSetting(1, next === 'pingpong' ? 1 : 0)}
          />
          <RouteToolsRows />
        </DetailsCategory>
        <DetailsCategory name="Route point">
          {owner === 'goomba' ? (
            <NumberRow label="Turnaround delay" help="How long the Goomba pauses when it turns back at this point." unit="frames" {...pointField(0)} min={0} max={0xffff} integer />
          ) : owner === 'traffic' ? (
            <>
              <ChoiceRow label="Blinker" {...pointField(0)} options={[
                { value: 0, label: 'Off' },
                { value: 1, label: 'Left' },
                { value: 2, label: 'Right' },
              ]} />
              <ChoiceRow label="Speed selection" {...pointField(1)} options={[
                { value: 0, label: 'Local speed' },
                { value: 1, label: 'Highway speed' },
              ]} />
            </>
          ) : (
            <>
              <NumberRow label="Point setting 1" {...pointField(0)} min={0} max={0xffff} integer />
              <NumberRow label="Point setting 2" {...pointField(1)} min={0} max={0xffff} integer />
            </>
          )}
        </DetailsCategory>
      </>
    );
  }

  const isEnemy = entity.section === 'ENPT';
  const isItem = entity.section === 'ITPT';
  return (
    <DetailsCategory name="Route point">
      {entity.pointDeviation !== undefined && (
        <NumberRow
          label="Width"
          help={isEnemy ? 'How far computer drivers may stray from this point.' : 'How far items may stray from this point.'}
          value={entity.pointDeviation}
          min={0}
          step={1}
          precision={2}
          mixed={mixed((candidate) => candidate.pointDeviation)}
          onChange={onChangePointDeviation}
        />
      )}
      {pointSettings && isEnemy && (
        <>
          <ChoiceRow
            label="Mushroom and wheelie"
            help="What computer drivers do with mushrooms and wheelies here."
            value={pointSettings[0]}
            options={enemyRouteSetting1Options}
            defaultValue={0}
            mixed={mixed((candidate) => candidate.pointSettings?.[0])}
            onChange={(value) => onChangePointSetting(0, value)}
          />
          <ChoiceRow
            label="Drifting"
            help="Whether computer drivers drift here."
            value={pointSettings[1]}
            options={enemyRouteSetting2Options}
            defaultValue={0}
            mixed={mixed((candidate) => candidate.pointSettings?.[1])}
            onChange={(value) => onChangePointSetting(1, value)}
          />
        </>
      )}
      {pointSettings && isItem && (
        <>
          <ChoiceRow
            label="Bullet Bill gravity"
            help="Whether a Bullet Bill follows the ground or flies straight here."
            value={pointSettings[0]}
            options={itemRouteSetting1Options}
            defaultValue={0}
            mixed={mixed((candidate) => candidate.pointSettings?.[0])}
            onChange={(value) => onChangePointSetting(0, value)}
          />
          <ChoiceRow
            label="Shells and Bullet Bills"
            help="Special rules for items passing this point."
            value={pointSettings[1]}
            options={itemRouteSetting2Options}
            defaultValue={0}
            mixed={mixed((candidate) => candidate.pointSettings?.[1])}
            onChange={(value) => onChangePointSetting(1, value)}
          />
        </>
      )}
    </DetailsCategory>
  );
}
