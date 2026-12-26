import { describe, expect, it } from 'vitest';
import { deleteKmpEntity, parseKmp, patchKmpGobjPresenceFlags, splitKmpPathGroup, type KmpDocument } from './kmp';
import { appendCopiedEntity } from './kmpEdit';
import { createEmptyKmpFile, createPathGroup, readKmpFile, writeKmpFile } from './kmpFile';
import { createCheckpoint, createEnemyPoint, createItemPoint } from './kmpGraph';
import { GROUP_INVERT, GROUP_LAPS, conditionIssues, lapPreview, patchObjectCondition, patchRouteCondition, readObjectCondition } from './rrConditions';

const origin = { x: 0, y: 0, z: 0 };

function fixture() {
  const file = createEmptyKmpFile();
  file.objects.push({
    objectId: 0x65, routeIndex: 0xffff, position: origin, rotation: origin, scale: { x: 1, y: 1, z: 1 },
    settings: Array(8).fill(17), presenceFlags: 0xa000 | (2 << 9) | (6 << 6) | (6 << 3) | 5, extendedPresence: 0x4b1e,
  });
  for (let point = 0; point < 3; point++) {
    file.enemyPoints.push(createEnemyPoint(origin));
    file.itemPoints.push(createItemPoint(origin));
  }
  for (const groups of [file.enemyGroups, file.itemGroups]) {
    groups.push({ ...createPathGroup(0, 2), next: [1], linkFlags: 0xb401 }, { ...createPathGroup(2, 1), prev: [0], linkFlags: 0x8204 });
  }
  return parseKmp(writeKmpFile(file));
}

function entity(document: KmpDocument, id: string) {
  return document.entities.find((candidate) => candidate.id === id)!;
}

describe('conditional object lap preview', () => {
  function track(laps: number, flags: number[], checkpoints = false) {
    const file = readKmpFile(fixture().original);
    file.stage[0].lapCount = laps;
    file.objects = flags.map(presenceFlags => ({ ...file.objects[0], presenceFlags }));
    if (checkpoints) {
      file.checkpoints = Array.from({ length: 4 }, (_, i) => createCheckpoint(origin, origin, { type: i === 1 ? 0 : 255 }));
    }
    return parseKmp(writeKmpFile(file));
  }
  const flag = (mode: number, start: number, end: number) => 7 | (mode << 3) | (start << 6) | (end << 9);

  it('previews route masks independently of objects and warns on blocked exits', () => {
    const doc = track(3, [flag(1, 1, 1)]);
    const rules = { objects: false, routes: true };
    expect(lapPreview(doc, 1, rules)?.hidden).toEqual(new Set(['ENPT-2', 'ITPT-2']));
    expect(lapPreview(doc, 2, rules)?.hidden.size).toBe(0);
    expect(conditionIssues(doc, rules).map(i => i.code)).toEqual(['rr.route-blocked', 'rr.route-blocked']);
  });

  it('evaluates progress and checkpoint regions independently', () => {
    const doc = track(3, [flag(5, 0, 1), flag(2, 4, 4)], true);
    const rules = { objects: true, routes: false };
    expect(lapPreview(doc, 1, rules, 74, 2)?.hidden.size).toBe(2);
    expect(lapPreview(doc, 1, rules, 75, 4)?.hidden.size).toBe(0);
    expect(lapPreview(doc, 2, rules, 30, 4)?.hidden.size).toBe(0);
    expect(lapPreview(doc, 2, rules, 31, 4)?.hidden).toEqual(new Set(['GOBJ-0']));
  });

  it('flags only coexisting copies and unreachable objects', () => {
    const doc = track(3, [flag(1, 0, 0), flag(1, 1, 1), flag(1, 1, 2), flag(1, 4, 4)]);
    expect(conditionIssues(doc, { objects: true, routes: false }).map(i => [i.entityId, i.code])).toEqual([
      ['GOBJ-2', 'rr.object-overlap'], ['GOBJ-3', 'rr.object-unreachable'],
    ]);
  });

  it('ignores retail flags and keeps All laps unfiltered', () => {
    expect(lapPreview(track(3, [0x3f, 7, 0]), 1)).toBeNull();
    expect(lapPreview(track(5, [flag(1, 0, 0)]), 0)).toEqual({ lap: 0, lapCount: 5, hidden: new Set() });
  });

  it('shows inclusive, inverted and wrapping ranges without editing the layout', () => {
    const document = track(5, [flag(1, 1, 2), flag(3, 1, 2), flag(1, 4, 0), 0x3f]);
    const before = document.original.slice();
    expect(lapPreview(document, 1)?.hidden).toEqual(new Set(['GOBJ-0']));
    for (const lap of [2, 3]) expect(lapPreview(document, lap)?.hidden).toEqual(new Set(['GOBJ-1', 'GOBJ-2']));
    expect(lapPreview(document, 4)?.hidden).toEqual(new Set(['GOBJ-0', 'GOBJ-2']));
    expect(lapPreview(document, 6)).toEqual({ lap: 5, lapCount: 5, hidden: new Set(['GOBJ-0']) });
    expect(document.original).toEqual(before);
  });

  it('uses the finish region and zero percent progress, and repeats lap one on lap nine', () => {
    const flags = [flag(2, 2, 2), flag(4, 2, 2), flag(5, 0, 1), flag(6, 0, 1), flag(1, 0, 0)];
    const document = track(9, flags, true);
    for (const lap of [1, 9]) expect(lapPreview(document, lap)?.hidden).toEqual(new Set(['GOBJ-1', 'GOBJ-2']));
    expect(lapPreview(document, 2)?.hidden).toEqual(new Set(['GOBJ-1', 'GOBJ-3', 'GOBJ-4']));
    expect(lapPreview(track(1, flags.slice(0, 2)), 1)?.hidden.size).toBe(0);
  });
});

describe('Retro Rewind object conditions', () => {
  it('uses lap numbers, checkpoint regions and the two separate progress bytes', () => {
    const doc = fixture();
    const object = entity(doc, 'GOBJ-0');
    expect(readObjectCondition(object)).toMatchObject({ mode: 6, start: 7, end: 3, startPercent: 75, endPercent: 30, inverted: true });
    const expected = doc.original.slice();
    expected[object.rawOffset + 2] = 100;
    const changed = patchObjectCondition(doc, object, 'startPercent', 120);
    expect(changed).toEqual(expected);
    const region = patchObjectCondition({ ...doc, original: changed }, object, 'mode', 4);
    const start = patchObjectCondition({ ...doc, original: region }, object, 'start', 0);
    const end = patchObjectCondition({ ...doc, original: start }, object, 'end', 8);
    expect(readKmpFile(end).objects[0]).toMatchObject({ extendedPresence: 0x641e, presenceFlags: 0xae25 });
    expect(readObjectCondition(entity(parseKmp(end), 'GOBJ-0'))).toMatchObject({ start: 0, end: 7, checkpoint: true, inverted: true });
    expect(readKmpFile(doc.original).objects[0].extendedPresence).toBe(0x4b1e);
  });

  it('recognises retail defaults and enables the matching condition when an endpoint changes', () => {
    const doc = fixture();
    const object = entity(doc, 'GOBJ-0');
    const retail = patchKmpGobjPresenceFlags(doc, object, 0x3f);
    expect(readObjectCondition(entity(parseKmp(retail), 'GOBJ-0')).mode).toBe(0);
    const lap = patchObjectCondition({ ...doc, original: retail }, object, 'start', 8);
    expect(readKmpFile(lap).objects[0].presenceFlags).toBe(0x1cf);
    const progress = patchObjectCondition({ ...doc, original: lap }, object, 'endPercent', -1);
    expect(readKmpFile(progress).objects[0]).toMatchObject({ presenceFlags: 0x1ef, extendedPresence: 0x4b00 });
    const disabled = patchObjectCondition({ ...doc, original: progress }, object, 'mode', 0);
    expect(readKmpFile(disabled).objects[0]).toMatchObject({ presenceFlags: 0x1c7, extendedPresence: 0x4b00 });
  });

  it('duplicates both progress endpoints along with the presence flags', () => {
    const doc = fixture();
    const copy = appendCopiedEntity(doc, entity(doc, 'GOBJ-0'), origin);
    const { objects } = readKmpFile(copy.bytes);
    expect(objects[1]).toEqual(objects[0]);
  });
});

describe.each(['ENPT', 'ITPT'] as const)('%s Retro Rewind route conditions', (section) => {
  const groups = (bytes: Uint8Array) => {
    const file = readKmpFile(bytes);
    return (section === 'ENPT' ? file.enemyGroups : file.itemGroups).map((group) => group.linkFlags);
  };

  it('edits one group word once, preserving link flags, the other route type and every other byte', () => {
    const doc = fixture();
    const point = entity(doc, section + '-1');
    const expected = doc.original.slice();
    const offset = doc.sections.find((candidate) => candidate.name === point.routeGroup!.section)!.offset + 8 + 14;
    expected[offset] = 0xb5;
    const lap8 = patchRouteCondition(doc, point, 1 << 8, true);
    expect(lap8).toEqual(expected);
    expect(patchRouteCondition({ ...doc, original: lap8 }, entity(doc, section + '-0'), 1 << 8, true)).toBe(lap8);
    const inverted = patchRouteCondition({ ...doc, original: lap8 }, point, GROUP_INVERT, true);
    expect(groups(inverted)).toEqual([0xb701, 0x8204]);
    const cleared = patchRouteCondition({ ...doc, original: inverted }, point, GROUP_LAPS, false);
    expect(groups(cleared)).toEqual([0xb601, 0x8204]);
    expect(groups(doc.original)).toEqual([0xb401, 0x8204]);
  });

  it('keeps the rule on both halves of a split and the correct remaining groups after deletion', () => {
    const split = splitKmpPathGroup(fixture(), section, 0, 0);
    expect(groups(split)).toEqual([0xb401, 0xb401, 0x8204]);
    const doc = parseKmp(split);
    expect(groups(deleteKmpEntity(doc, entity(doc, section + '-0')))).toEqual([0xb401, 0x8204]);
  });
});
