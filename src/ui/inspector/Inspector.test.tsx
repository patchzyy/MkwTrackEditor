import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createEmptyKmpFile, parseKmp, writeKmpFile, type KmpEntity, type Vec3 } from '../../lib/kmp';
import type { PathInfo, ReferenceCounts } from '../../lib/kmpEdit';
import { Inspector } from './Inspector';
import { AreaSection } from './sections/AreaSection';
import { RrFeaturesContext } from '../rrFeatures';
import { GRAVITY_AREA_TYPE, gravityRecordsFromEntities } from '../../lib/gravityField';

const referenceCounts: ReferenceCounts = { routes: 2, cameras: 1, enemyPoints: 4, checkpoints: 3, respawns: 2 };
const origin: Vec3 = { x: 0, y: 0, z: 0 };
const noop = () => {};

function entityOf(extra: Partial<KmpEntity> & Pick<KmpEntity, 'section'>): KmpEntity {
  return {
    id: `${extra.section}-0`,
    index: 0,
    position: origin,
    rawOffset: 0,
    recordSize: 0x20,
    ...extra,
  } as unknown as KmpEntity;
}

function renderInspector(entity: KmpEntity, pathInfo: PathInfo | null = null): string {
  return renderToStaticMarkup(
    <Inspector
      entity={entity}
      pathInfo={pathInfo}
      cameraHeader={null}
      referenceCounts={referenceCounts}
      areaInspectorResources={{ fogPresets: [], bloomPresets: [] }}
      objectProfile={null}
      objectOptions={[{ id: 0x65, label: 'Item Box', detail: 'itembox' }]}
      objectVariantOptions={[]}
      onChangePosition={noop}
      onChangeCheckpointEndpoint={noop}
      onChangeCheckpointField={noop}
      onChangePointDeviation={noop}
      onChangePathGroupLinks={noop}
      onChangePointSetting={noop}
      onChangePotiRouteSetting={noop}
      onChangePotiPointSetting={noop}
      onAddPotiNode={noop}
      onChangeAreaField={noop}
      onChangeCameraField={noop}
      onChangeCameraHeaderField={noop}
      onChangeCameraViewPosition={noop}
      onChangeRespawnField={noop}
      onChangeCannonField={noop}
      onChangeBattleFinishField={noop}
      onChangeStageField={noop}
      onChangeStageFlareColor={noop}
      onChangeStartPlayerIndex={noop}
      onChangeRotation={noop}
      onChangeScale={noop}
      onChangeObjectId={noop}
      onChangeRouteIndex={noop}
      onChangeObjectSetting={noop}
      onChangePresenceFlags={noop}
    />,
  );
}

/** The open part of the sheet: everything before the collapsed Advanced category. */
function essentials(markup: string): string {
  const at = markup.indexOf('data-category="Advanced"');
  return at < 0 ? markup : markup.slice(0, at);
}

function advanced(markup: string): string {
  const at = markup.indexOf('data-category="Advanced"');
  return at < 0 ? '' : markup.slice(at);
}

describe('Inspector', () => {
  function routePoint(objectIds: number[], setting1: number, setting2: number) {
    const file = createEmptyKmpFile();
    file.routes.push({ smooth: 0, forwardBackward: 1, points: [{ position: origin, setting1, setting2 }] });
    for (const objectId of objectIds) {
      file.objects.push({
        objectId, routeIndex: 0, position: origin, rotation: origin, scale: { x: 1, y: 1, z: 1 },
        extendedPresence: 0, presenceFlags: 63, settings: Array(8).fill(0),
      });
    }
    return parseKmp(writeKmpFile(file)).entities.find((entity) => entity.id === 'POTI-0-0')!;
  }

  it('shows Goomba turnaround frames and preserves the second slot in Advanced', () => {
    const markup = renderInspector(routePoint([0x191], 15, 123));
    expect(essentials(markup)).toContain('Turnaround delay');
    expect(essentials(markup)).not.toMatch(/>Speed<|>Wait</);
    expect(advanced(markup)).toContain('Raw slot 2');
    expect(advanced(markup)).toContain('123');
  });

  it('shows traffic choices for a route shared by cars and trucks, including unknown loaded values', () => {
    const open = essentials(renderInspector(routePoint([0xd1, 0xd0, 0xde], 2, 1)));
    expect(open).toContain('Blinker');
    expect(open).toContain('Right');
    expect(open).toContain('Speed selection');
    expect(open).toContain('Highway speed');
    expect(essentials(renderInspector(routePoint([0xd1], 77, 42)))).toContain('Other (42)');
  });

  it('keeps both numeric fields for unknown, unassigned and mixed routes', () => {
    for (const ids of [[], [0x65], [0x191, 0xd1], [0xd1, 0x65, 0xd0]]) {
      const open = essentials(renderInspector(routePoint(ids, 3, 5)));
      expect(open).toContain('Point setting 1');
      expect(open).toContain('Point setting 2');
      expect(open).not.toMatch(/Turnaround delay|Blinker|>Speed<|>Wait</);
    }
  });

  it('leads with the transform and keeps raw respawn values in Advanced', () => {
    const markup = renderInspector(entityOf({ section: 'JGPT', rotation: origin, respawn: { id: 0, soundData: 0 } }));
    expect(markup).toContain('Respawn point 1');
    const open = essentials(markup);
    expect(open).toContain('data-category="Transform"');
    expect(open).toContain('Location');
    expect(open).toContain('Rotation');
    expect(open).not.toContain('Respawn id');
    expect(advanced(markup)).toContain('Respawn id');
    // The advanced category starts closed.
    expect(markup).not.toMatch(/class="detailsCategory is-open isAdvanced"/);
  });

  it('shows the checkpoint kind, respawn and ends, with its links in Advanced', () => {
    const markup = renderInspector(
      entityOf({
        section: 'CKPT',
        checkpoint: { left: origin, right: origin, respawnIndex: 0, type: 0xff, prev: 0xff, next: 0xff },
      }),
    );
    const open = essentials(markup);
    expect(open).toContain('Left end');
    expect(open).toContain('Right end');
    expect(open).toContain('>Respawn<');
    expect(open).toContain('Kind');
    expect(open).not.toContain('Previous checkpoint');
    expect(advanced(markup)).toContain('Previous checkpoint');
    expect(advanced(markup)).toContain('Type byte');
  });

  it('shows the driver-route choices in plain language and keeps the spare byte in Advanced', () => {
    const markup = renderInspector(entityOf({ section: 'ENPT', pointSettings: [0, 0, 0], pointDeviation: 25 }));
    const open = essentials(markup);
    expect(open).toContain('Mushroom and wheelie');
    expect(open).toContain('Drifting');
    expect(open).toContain('Width');
    expect(open).not.toContain('Spare byte');
    expect(advanced(markup)).toContain('Spare byte');
  });

  it('picks an area type by meaning and keeps its priority in Advanced', () => {
    const markup = renderInspector(
      entityOf({
        section: 'AREA',
        rotation: origin,
        scale: { x: 1, y: 1, z: 1 },
        area: { shape: 0, type: 0, cameraIndex: 0xff, priority: 0, setting1: 0, setting2: 0, routeIndex: 0xff, enemyIndex: 0xff, flags: 0 },
      }),
    );
    const open = essentials(markup);
    expect(open).toContain('Camera trigger');
    expect(open).toContain('Shape');
    expect(open).toContain('Scale');
    expect(open).not.toContain('Overlap priority');
    expect(advanced(markup)).toContain('Overlap priority');
  });

  it('names an object, offers one route row and keeps every raw value in Advanced', () => {
    const markup = renderInspector(
      entityOf({
        section: 'GOBJ',
        objectId: 0x65,
        routeIndex: 0xffff,
        objectSettings: [0, 0, 0, 0, 0, 0, 0, 0],
        presenceFlags: 0x003f,
        rotation: origin,
        scale: { x: 1, y: 1, z: 1 },
      }),
    );
    expect(markup).toContain('Item Box');
    const open = essentials(markup);
    expect(open).toContain('data-category="Object"');
    expect(open).toContain('Appears in');
    expect(open).toContain('Route');
    expect(open).not.toContain('Raw slot');
    expect(open).not.toContain('Presence flags');
    expect(open).not.toMatch(/Setting \d/);
    expect(advanced(markup)).toContain('Raw slot 1');
    expect(advanced(markup)).toContain('Presence flags');
    expect(advanced(markup)).toContain('Object type');
  });

  it('keeps path group links in Advanced', () => {
    const pathInfo: PathInfo = {
      groupSection: 'ENPH',
      groupIndex: 1,
      groupSize: 4,
      localIndex: 1,
      prevGroups: [0],
      nextGroups: [2, 3],
    };
    const markup = renderInspector(entityOf({ section: 'ENPT', pointSettings: [0, 0, 0] }), pathInfo);
    expect(essentials(markup)).not.toContain('Group');
    expect(advanced(markup)).toContain('Group');
  });

  it('shows the race settings for the track settings record, without a transform', () => {
    const markup = renderInspector(
      entityOf({ section: 'STGI', stage: { lapCount: 3, polePosition: 0, driverDistance: 0, lensFlareFlash: 0, unknown1: 0, flareColor: [255, 255, 255, 0], unknown2: 0, speedMod: 0 } }),
    );
    expect(markup).not.toContain('data-category="Transform"');
    expect(essentials(markup)).toContain('Laps');
  });
});

describe('Gravity field AREAs', () => {
  const gravityArea = (index: number, routeIndex: number, enemyIndex: number, flags = 0) =>
    entityOf({
      section: 'AREA',
      index,
      id: `AREA-${index}`,
      rotation: origin,
      scale: { x: 1, y: 1, z: 1 },
      position: { x: 0, y: 0, z: index * 10000 },
      area: { shape: 0, type: GRAVITY_AREA_TYPE, cameraIndex: 0xff, priority: 0, setting1: 1300, setting2: 10, routeIndex, enemyIndex, flags },
    });

  function renderGravity(entity: KmpEntity, all: KmpEntity[], scope: 'essentials' | 'advanced' = 'essentials', enabled = true): string {
    return renderToStaticMarkup(
      <RrFeaturesContext.Provider value={enabled}>
      <AreaSection
        scope={scope}
        entity={entity}
        referenceCounts={referenceCounts}
        areaInspectorResources={{ fogPresets: [], bloomPresets: [] }}
        onChangeAreaField={noop}
        gravityRecords={gravityRecordsFromEntities(all)}
        onApplyAreaPatches={noop}
        onSelectArea={noop}
      />
      </RrFeaturesContext.Provider>,
    );
  }

  it('identifies existing gravity areas without exposing their links as vanilla routes when RR is off', () => {
    const area = gravityArea(0, 5, 1);
    const markup = renderGravity(area, [area], 'essentials', false);
    expect(markup).toContain('Turn on Retro Rewind');
    expect(markup).not.toContain('Field mode');
    expect(markup).not.toContain('Driver route point');
    expect(markup).not.toContain('aria-label="Route"');
  });

  it('replaces the raw AREA rows with gravity controls', () => {
    const area = gravityArea(0, 3, 1, 1);
    const markup = renderGravity(area, [area]);
    expect(markup).toContain('Field mode');
    expect(markup).toContain('Outside tube');
    expect(markup).toContain('Volume');
    expect(markup).toContain('Strength');
    expect(markup).toContain('Resets');
    expect(markup).toContain('On leaving');
    expect(markup).toContain('Camera');
    expect(markup).not.toContain('route point');
    expect(markup).not.toContain('Gate chain');
  });

  it('shows the chain of a path gate and only the priority in Advanced', () => {
    const gates = [gravityArea(0, 5, 1), gravityArea(1, 5, 0xff, 2)];
    const markup = renderGravity(gates[0], gates);
    expect(markup).toContain('Gate chain');
    expect(markup).toContain('gate 1 of 2');
    expect(markup).toContain('Next gate');
    expect(markup).not.toContain('>Volume<');
    const advanced = renderGravity(gates[0], gates, 'advanced');
    expect(advanced).toContain('Overlap priority');
    expect(advanced).not.toContain('Spare setting');
  });
});
