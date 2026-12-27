import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appendKmpArea,
  appendKmpCheckpoint,
  appendKmpGobj,
  appendKmpPoint,
  appendKmpPotiRoute,
  parseKmp,
  patchKmpEntityRotation,
  patchKmpEntityScale,
  patchKmpGobjPresenceFlags,
  patchKmpGobjSetting,
} from '../../lib/kmp';
import { createEmptyKmpFile, readKmpFile, writeKmpFile } from '../../lib/kmpFile';
import { patchObjectCondition, patchRouteCondition } from '../../lib/rrConditions';
import { exportTrack, hasRrConditionFile, replaceCourseKmp, setRrConditionFile, type TrackDocument } from '../../lib/track';
import { parseU8 } from '../../lib/u8';
import { useEditorHistory, type EditorHistory } from './useEditorHistory';
import { useKmpEditActions, type KmpEditActions, type KmpEditActionsContext } from './useKmpEditActions';
import { useSelection, type EditorSelection } from './useSelection';

let selection: EditorSelection;
let history: EditorHistory;
let actions: KmpEditActions;
let context: KmpEditActionsContext;
let trackRef: { current: TrackDocument | null };
const setStatus = vi.fn();

beforeEach(() => {
  vi.restoreAllMocks();
  let kmp = parseKmp(writeKmpFile(createEmptyKmpFile()));
  for (const [index, objectId] of [0x65, 0x65, 0xcb].entries()) {
    kmp = parseKmp(appendKmpGobj(kmp, objectId, { x: index * 100, y: 20, z: -index * 50 }));
    const object = kmp.entities.find((entity) => entity.id === `GOBJ-${index}`)!;
    kmp = parseKmp(patchKmpEntityRotation(kmp, object, { x: 0, y: index * 30, z: 0 }));
    kmp = parseKmp(patchKmpEntityScale(kmp, object, { x: index + 1, y: 1, z: 1 }));
  }
  kmp = parseKmp(appendKmpCheckpoint(kmp, { x: 300, y: 0, z: 500 }));
  kmp = parseKmp(appendKmpPotiRoute(kmp, { x: 600, y: 0, z: 900 }));
  kmp = parseKmp(appendKmpPoint(kmp, 'ENPT', { x: 1000, y: 200, z: 300 }));
  kmp = parseKmp(appendKmpArea(kmp, { x: 1500, y: 100, z: 600 }));
  const track: TrackDocument = {
    fileName: 'bulk-edit.szs', compressed: false,
    archiveEntries: [{ type: 'file', path: './course.kmp', data: kmp.original }],
    kmp, kmpFile: readKmpFile(kmp.original), brresFiles: [], brresSummaries: {}, warnings: [],
  };
  trackRef = { current: track };
  function Harness() {
    selection = useSelection();
    history = useEditorHistory({ selection, trackDocument: { trackRef, setTrack: vi.fn() }, setStatus });
    return null;
  }
  renderToStaticMarkup(createElement(Harness));
  const ids = ['GOBJ-0', 'GOBJ-1', 'CKPT-0', 'POTI-0-0', 'ENPT-0', 'AREA-0'];
  selection.applySelection(ids, 'GOBJ-0');
  context = {
    track, trackRef, selection, history, setStatus,
    projectState: null, objFlow: null,
    selected: kmp.entities.find((entity) => entity.id === 'GOBJ-0')!,
    selectedEntities: kmp.entities.filter((entity) => ids.includes(entity.id)),
    selectedPathInfo: null, canBatchReplaceObjects: false,
    batchOffset: { x: 0, y: 0, z: 0 }, fillBetweenSelection: null, fillBetweenCount: 1,
    entityLabel: (entity) => entity.id,
  };
  actions = useKmpEditActions(context);
});

describe('Retro Rewind track edits', () => {
  it('exports the condition marker with the edit and undoes both together', () => {
    const before = trackRef.current!;
    actions.patchSelectedEntity((doc, entity) => patchObjectCondition(doc, entity, 'mode', 1), 'GOBJ-0', 'enable.cobj');
    const edited = trackRef.current!;
    expect(edited.kmp!.entities.find((e) => e.id === 'GOBJ-0')!.presenceFlags! & 0x38).toBe(8);
    expect(parseU8(exportTrack(edited)).map((file) => file.path)).toContain('./enable.cobj');
    expect(hasRrConditionFile(edited, 'enable.rgrp')).toBe(false);
    history.undoEdit();
    expect(trackRef.current!.kmp!.original).toEqual(before.kmp!.original);
    expect(hasRrConditionFile(trackRef.current!, 'enable.cobj')).toBe(false);
    history.redoEdit();
    expect(hasRrConditionFile(trackRef.current!, 'enable.cobj')).toBe(true);
  });

  it('keeps existing file contents and ignores unrelated nested files', () => {
    const track = trackRef.current!;
    const nested = { type: 'file' as const, path: './files/enable.rgrp', data: new Uint8Array([9]) };
    const existing = { type: 'file' as const, path: './enable.rgrp', data: new Uint8Array([42]) };
    const loaded = { ...track, archiveEntries: [...track.archiveEntries, nested, existing] };
    expect(setRrConditionFile(loaded, 'enable.rgrp', true)).toBe(loaded);
    const disabled = setRrConditionFile(loaded, 'enable.rgrp', false);
    expect(disabled.archiveEntries).toEqual([...track.archiveEntries, nested]);
    expect(hasRrConditionFile(disabled, 'enable.rgrp')).toBe(false);
    expect(disabled.kmp).toBe(loaded.kmp);
  });

  it('applies checkpoint music to the selected gates in one undo step', () => {
    const loaded = trackRef.current!;
    history.applyEditorChange(replaceCourseKmp(loaded, appendKmpCheckpoint(loaded.kmp!, { x: 900, y: 0, z: 500 })));
    selection.applySelection(['CKPT-0', 'CKPT-1'], 'CKPT-1');
    const before = trackRef.current!.kmp!.original;
    actions.patchCheckpointMusic('jingle', 1);
    expect(trackRef.current!.kmpFile!.checkpoints.map((c) => c.musicAction)).toEqual([4, 4]);
    history.undoEdit();
    expect(trackRef.current!.kmp!.original).toEqual(before);
  });
});

describe('surface placement', () => {
  it('copies scale, rotation, settings and conditions in one undo step', () => {
    const loaded = trackRef.current!;
    const file = readKmpFile(loaded.kmp!.original);
    Object.assign(file.objects[1], { routeIndex: 0, settings: Array(8).fill(17), presenceFlags: 0x9756, extendedPresence: 0x4b1e });
    const updated = replaceCourseKmp(loaded, writeKmpFile(file));
    history.applyEditorChange(updated);
    selection.applySelection(['GOBJ-1'], 'GOBJ-1');
    const source = updated.kmp!.entities.find(entity => entity.id === 'GOBJ-1')!;
    const position = { x: 5, y: 42, z: 1 };
    actions.addObject(source.objectId!, position, false, undefined, source);
    expect(trackRef.current!.kmpFile!.objects[3]).toEqual({ ...file.objects[1], position });
    history.undoEdit();
    expect(trackRef.current!.kmpFile!.objects).toHaveLength(3);
  });

  it('persists movement and slope rotation together', () => {
    const source = trackRef.current!.kmp!.entities.find(entity => entity.id === 'GOBJ-1')!;
    const position = { x: 100, y: 12, z: 40 }, rotation = { x: 15, y: 30, z: 12 };
    actions.moveEntity(source, position, rotation);
    expect(trackRef.current!.kmpFile!.objects[1]).toMatchObject({ position, rotation });
    history.undoEdit();
    expect(trackRef.current!.kmpFile!.objects[1]).toMatchObject({ position: source.position, rotation: source.rotation });
  });
});

describe('routed objects', () => {
  it('moves a tangent neighbour without also moving the selected anchor', () => {
    const before = trackRef.current!;
    const route = before.kmpFile!.routes[0];
    const points = [...route.points, { position: { x: 0, y: 1, z: 2 }, setting1: 0, setting2: 0 }];
    const track = replaceCourseKmp(before, writeKmpFile({ ...before.kmpFile!, routes: [{ ...route, smooth: 1, points }] }));
    history.applyEditorChange(track, 'POTI-0-0', false, ['POTI-0-0']);
    const neighbour = track.kmp!.entities.find(entity => entity.id === 'POTI-0-1')!;
    const target = { x: 500, y: 300, z: 200 };
    history.beginEditSession();
    actions.moveEntity(neighbour, target);
    history.endEditSession();
    const saved = trackRef.current!.kmpFile!.routes[0].points;
    expect(saved[0]).toEqual(points[0]);
    expect(saved[1].position).toEqual(target);
    expect(selection.selectedIdRef.current).toBe('POTI-0-0');
    history.undoEdit();
    expect(trackRef.current!.kmpFile!.routes[0].points).toEqual(points);
  });

  it('snaps and aligns a selection in one undo step', () => {
    const track: TrackDocument = { ...trackRef.current!, kcl: {
      triangles: [{
        a: { x: -1000, y: 0, z: -1000 }, b: { x: 0, y: 0, z: 1000 }, c: { x: 1000, y: 0, z: -1000 },
        flag: 0, typeName: 'Road', normal: { x: 0, y: 0.8, z: 0.6 },
      }], warnings: [],
    } };
    history.applyEditorChange(track, 'GOBJ-0', false, ['GOBJ-0', 'GOBJ-1']);
    useKmpEditActions({ ...context, track }).snapAndAlign();
    const objects = trackRef.current!.kmpFile!.objects;
    expect(objects[0].position.y).toBeCloseTo(0);
    expect(objects[1].position.y).toBeCloseTo(0);
    expect(objects[2].position.y).toBe(20);
    expect(objects[0].rotation.x).toBeCloseTo(36.87);
    expect(objects[1].scale).toEqual(track.kmpFile!.objects[1].scale);
    history.undoEdit();
    expect(trackRef.current!.kmp!.original).toEqual(track.kmp!.original);
  });

  it.each([
    { objectId: 0x191, defaults: [600, 40, 120, 0, 0, 0, 0, 0] },
    { objectId: 0xd1, defaults: [0, 30, 70, 0, 0, 0, 0, 0] },
    { objectId: 0x65, defaults: [0, 0, 0, 0, 0, 0, 0, 0] },
  ])('uses the same settings for placement and reset of $objectId and preserves custom values until reset', ({ objectId, defaults }) => {
    const position = { x: 25, y: 30, z: 70 };
    actions.addObject(objectId, position);
    const file = readKmpFile(trackRef.current!.kmp!.original);
    const object = file.objects[3];
    expect(object.settings).toEqual(defaults);
    const custom = [17, 0, 0, 2, 0, 0, 0, 65535];
    object.settings = custom;
    object.routeIndex = 0;
    object.presenceFlags = 1;
    const loaded = replaceCourseKmp(trackRef.current!, writeKmpFile(file));
    trackRef.current = loaded;
    const entity = loaded.kmp!.entities.find((candidate) => candidate.id === 'GOBJ-3')!;
    expect(entity.objectSettings).toEqual(custom);
    useKmpEditActions({ ...context, track: loaded }).resetObjectBehavior(entity);
    expect(trackRef.current!.kmpFile!.objects[3]).toMatchObject({ position, settings: defaults, routeIndex: 0xffff, presenceFlags: 0x3f });
    history.undoEdit();
    expect(trackRef.current!.kmpFile!.objects[3].settings).toEqual(custom);
  });

  it('numbers paths from one in status messages while selecting the underlying route id', () => {
    actions.createObjectRoute(context.selected!);
    expect(setStatus).toHaveBeenLastCalledWith('Created movement path 2 for GOBJ-0.');
    const track = trackRef.current!;
    const routed = track.kmp!.entities.find((candidate) => candidate.id === 'GOBJ-0')!;
    const next = useKmpEditActions({ ...context, track });
    next.selectObjectRoute(routed);
    expect(selection.selectedIdRef.current).toBe('POTI-1-0');
    expect(setStatus).toHaveBeenLastCalledWith('Selected movement path 2 for GOBJ-0.');
    next.addPotiNode(track.kmp!.entities.find((candidate) => candidate.id === 'POTI-1-0')!);
    expect(setStatus).toHaveBeenLastCalledWith('Added node to object route 2');
  });
});

describe('bulk KMP edits', () => {
  it('edits RR conditions per selected object and undoes the entire selection at once', () => {
    const file = readKmpFile(trackRef.current!.kmp!.original);
    file.objects[0].presenceFlags = 0x8035;
    file.objects[1].presenceFlags = 0x1002;
    file.objects[0].extendedPresence = 0x052a;
    file.objects[1].extendedPresence = 0x1631;
    const before = replaceCourseKmp(trackRef.current!, writeKmpFile(file));
    trackRef.current = before;
    actions.patchSelectedEntity((kmp, entity) => patchObjectCondition(kmp, entity, 'startPercent', 50));
    const changed = trackRef.current!;
    expect(changed.kmpFile!.objects.map((obj) => [obj.presenceFlags, obj.extendedPresence])).toEqual([[0x8035, 0x322a], [0x102a, 0x3231], [0x3f, 0]]);
    actions.patchSelectedEntity((kmp, entity) => patchKmpGobjPresenceFlags(kmp, entity, 0x8037, 2));
    expect(trackRef.current!.kmpFile!.objects.map((obj) => obj.presenceFlags)).toEqual([0x8037, 0x102a, 0x3f]);
    history.undoEdit();
    expect(trackRef.current).toBe(changed);
    history.undoEdit();
    expect(trackRef.current).toBe(before);
  });

  it('edits each selected driver group once and restores the original masks on undo', () => {
    const file = readKmpFile(trackRef.current!.kmp!.original);
    file.enemyPoints.push(file.enemyPoints[0], file.enemyPoints[0]);
    file.enemyGroups[0].length = 2;
    file.enemyGroups[0].linkFlags = 0x4021;
    file.enemyGroups.push({ start: 2, length: 1, prev: [], next: [], linkFlags: 0x8200 });
    const before = replaceCourseKmp(trackRef.current!, writeKmpFile(file));
    trackRef.current = before;
    selection.applySelection(['ENPT-0', 'ENPT-1', 'ENPT-2', 'GOBJ-0'], 'ENPT-0');
    actions.patchSelectedEntity((kmp, entity) => patchRouteCondition(kmp, entity, 1 << 1, true));
    expect(trackRef.current!.kmpFile!.enemyGroups.map((group) => group.linkFlags)).toEqual([0x4023, 0x8202]);
    expect(trackRef.current!.kmpFile!.objects).toEqual(file.objects);
    history.undoEdit();
    expect(trackRef.current).toBe(before);
  });

  it('generates all three intro shots as one undoable edit', () => {
    const before = trackRef.current;
    actions.generateIntroCameraSet([220, 257, 294].map((time, index) => ({
      time,
      points: [0, 1, 2].map((point) => ({
        position: { x: index * 1000 + point * 220, y: 500, z: 0 },
        target: { x: index * 1000, y: 0, z: 2000 },
        rotation: { x: 0, y: 0, z: 0 }, fovDegrees: 60,
      })),
    })));
    const generated = trackRef.current;
    expect(generated!.kmpFile!.cameras).toHaveLength(3);
    expect(generated!.kmpFile!.routes).toHaveLength(4);
    expect(selection.selectedIdRef.current).toBe('CAME-0');
    history.undoEdit();
    expect(trackRef.current).toBe(before);
    history.redoEdit();
    expect(trackRef.current).toBe(generated);
  });

  it('selects all matching object IDs and keeps the primary object', () => {
    actions.selectMatchingObjects();
    expect(selection.selectedIdsRef.current).toEqual(['GOBJ-0', 'GOBJ-1']);
    expect(selection.selectedIdRef.current).toBe('GOBJ-0');
    expect(trackRef.current).toBe(context.track);
  });

  it('matches every selected object type', () => {
    context.selectedEntities.push(context.track!.kmp!.entities.find((entity) => entity.id === 'GOBJ-2')!);
    actions.selectMatchingObjects();
    expect(selection.selectedIdsRef.current).toEqual(['GOBJ-0', 'GOBJ-1', 'GOBJ-2']);
  });

  it('moves mixed records by the same difference and preserves checkpoint width', () => {
    const before = context.track!.kmp!;
    actions.moveEntity(context.selected!, { x: 80, y: 30, z: -40 });
    const after = parseKmp(trackRef.current!.kmp!.original);
    for (const entity of context.selectedEntities) {
      expect(after.entities.find((candidate) => candidate.id === entity.id)!.position).toEqual({
        x: entity.position.x + 80,
        y: entity.section === 'CKPT' ? 0 : entity.position.y + 10,
        z: entity.position.z - 40,
      });
    }
    const checkpoint = after.entities.find((entity) => entity.id === 'CKPT-0')!.checkpoint!;
    const original = before.entities.find((entity) => entity.id === 'CKPT-0')!.checkpoint!;
    expect(checkpoint.left.x).toBe(original.left.x + 80);
    expect(checkpoint.right.x).toBe(original.right.x + 80);
    expect(after.entities.find((entity) => entity.id === 'GOBJ-2')).toEqual(before.entities.find((entity) => entity.id === 'GOBJ-2'));
    expect(trackRef.current!.kmpFile!.objects[1].position.x).toBe(180);
    expect(trackRef.current!.archiveEntries[0]).toMatchObject({ data: after.original });
    history.undoEdit();
    expect(trackRef.current).toBe(context.track);
    expect(selection.selectedIdsRef.current).toHaveLength(6);
    history.redoEdit();
    expect(trackRef.current!.kmp!.original).toEqual(after.original);
  });

  it('rotates each supported selection in place and reads the latest values on repeated edits', () => {
    actions.rotateEntity(context.selected!, { x: 0, y: 80, z: 0 });
    actions.rotateEntity(context.selected!, { x: 0, y: 90, z: 0 });
    const after = trackRef.current!.kmpFile!;
    expect(after.objects.map((object) => object.rotation.y)).toEqual([90, 120, 60]);
    expect(after.areas[0].rotation.y).toBe(90);
    expect(after.objects[1].position).toEqual(context.track!.kmpFile!.objects[1].position);
    history.undoEdit();
    expect(trackRef.current!.kmpFile!.objects[1].rotation.y).toBe(110);
    history.undoEdit();
    expect(trackRef.current).toBe(context.track);
  });

  it('keeps single selection edits absolute', () => {
    selection.applySelection(['GOBJ-1'], 'GOBJ-1');
    const object = context.track!.kmp!.entities.find((entity) => entity.id === 'GOBJ-1')!;
    actions.rotateEntity(object, { x: 0, y: 80, z: 0 });
    expect(trackRef.current!.kmpFile!.objects.map((entry) => entry.rotation.y)).toEqual([0, 80, 60]);
  });

  it('moves the selection when dragging an object other than the primary selection', () => {
    const object = context.track!.kmp!.entities.find((entity) => entity.id === 'GOBJ-1')!;
    const ids = [...selection.selectedIdsRef.current];
    history.beginEditSession();
    actions.moveEntity(object, { ...object.position, x: object.position.x + 80 });
    actions.moveEntity(object, { ...object.position, x: object.position.x + 100 });
    history.endEditSession();
    expect(trackRef.current!.kmpFile!.objects.map((entry) => entry.position.x)).toEqual([100, 200, 200]);
    expect(selection.selectedIdsRef.current).toEqual(ids);
    expect(selection.selectedIdRef.current).toBe('GOBJ-0');
    history.undoEdit();
    expect(trackRef.current).toBe(context.track);
    expect(selection.selectedIdsRef.current).toEqual(ids);
  });

  it('offsets the same checkpoint endpoint across a selection without changing the opposite end', () => {
    const kmp = parseKmp(appendKmpCheckpoint(context.track!.kmp!, { x: 900, y: 0, z: 1200 }));
    trackRef.current = { ...context.track!, kmp, kmpFile: readKmpFile(kmp.original) };
    selection.applySelection(['CKPT-0', 'CKPT-1'], 'CKPT-0');
    const first = kmp.entities.find((entity) => entity.id === 'CKPT-0')!;
    const second = kmp.entities.find((entity) => entity.id === 'CKPT-1')!;
    const left = first.checkpoint!.left;
    actions.moveCheckpointEndpoint(first, 'left', { ...left, x: left.x + 80 });
    const after = trackRef.current!.kmp!.entities.find((entity) => entity.id === 'CKPT-1')!.checkpoint!;
    expect(after.left.x).toBe(second.checkpoint!.left.x + 80);
    expect(after.right).toEqual(second.checkpoint!.right);
  });

  it('adds the size difference while preserving other axes and unsupported records', () => {
    actions.scaleEntity(context.selected!, { x: 2, y: 1, z: 1 });
    const after = trackRef.current!.kmpFile!;
    expect(after.objects.map((object) => object.scale.x)).toEqual([2, 3, 3]);
    expect(after.objects[1].scale.y).toBe(1);
    expect(after.enemyPoints).toEqual(context.track!.kmpFile!.enemyPoints);
  });

  it('previews repeated gizmo edits and commits the selection as one undo step', () => {
    history.beginEditSession();
    actions.rotateEntity(context.selected!, { x: 0, y: 40, z: 0 });
    actions.rotateEntity(context.selected!, { x: 0, y: 80, z: 0 });
    expect(trackRef.current!.kmp!.entities.find((entity) => entity.id === 'GOBJ-1')!.rotation!.y).toBe(110);
    expect(trackRef.current!.kmp!.original).toBe(context.track!.kmp!.original);
    history.endEditSession();
    expect(readKmpFile(trackRef.current!.kmp!.original).objects[1].rotation.y).toBe(110);
    history.undoEdit();
    expect(trackRef.current).toBe(context.track);
    history.redoEdit();
    expect(trackRef.current!.kmpFile!.objects[1].rotation.y).toBe(110);
  });

  it('applies settings only to selected records in the primary section', () => {
    actions.patchSelectedEntity((kmp, entity) => patchKmpGobjSetting(kmp, entity, 2, 123));
    actions.patchSelectedEntity((kmp, entity) => patchKmpGobjPresenceFlags(kmp, entity, 5));
    const after = trackRef.current!.kmpFile!;
    expect(after.objects.map((object) => object.settings[2])).toEqual([123, 123, 0]);
    expect(after.objects.map((object) => object.presenceFlags)).toEqual([5, 5, 0x3f]);
    expect(after.areas).toEqual(context.track!.kmpFile!.areas);
    expect(after.routes).toEqual(context.track!.kmpFile!.routes);
  });

  it('deletes a mixed selection in one undo step, without asking, and restores it', () => {
    actions.deleteSelectedEntity();
    const after = trackRef.current!.kmpFile!;
    expect(after.objects.map((object) => object.objectId)).toEqual([0xcb]);
    expect(after.checkpoints).toHaveLength(0);
    expect(after.enemyPoints).toHaveLength(0);
    expect(after.areas).toHaveLength(0);
    expect(selection.selectedIdsRef.current).toEqual([]);
    history.undoEdit();
    expect(trackRef.current).toBe(context.track);
    expect(selection.selectedIdsRef.current).toHaveLength(6);
  });

  it('turns 3D checkpoints on and off again without changing the CKPT section', () => {
    const kmp = trackRef.current!.kmp!;
    const section = kmp.sections.find((candidate) => candidate.name === 'CKPT')!;
    const bytes = kmp.original.slice();
    // A flag only the layout remembered when 3D was turned on can bring back.
    new DataView(bytes.buffer).setUint16(section.offset + 6, 7, false);
    trackRef.current = { ...trackRef.current!, kmp: parseKmp(bytes), kmpFile: readKmpFile(bytes), archiveEntries: [{ type: 'file', path: './course.kmp', data: bytes }] };
    actions.setCheckpoints3D(true);
    expect(trackRef.current!.kmp!.checkpoints3D).toBe(true);
    actions.setCheckpoints3D(false);
    expect(trackRef.current!.kmp!.checkpoints3D).toBe(false);
    expect(trackRef.current!.kmp!.original).toEqual(bytes);
  });

  it('keeps the layout from before 3D with the undo history, not the last time 3D was turned on', () => {
    const kmp = trackRef.current!.kmp!;
    const section = kmp.sections.find((candidate) => candidate.name === 'CKPT')!;
    const bytes = kmp.original.slice();
    new DataView(bytes.buffer).setUint16(section.offset + 6, 7, false);
    trackRef.current = { ...trackRef.current!, kmp: parseKmp(bytes), kmpFile: readKmpFile(bytes), archiveEntries: [{ type: 'file', path: './course.kmp', data: bytes }] };
    actions.setCheckpoints3D(true);
    const enabled = trackRef.current!.kmp!.original;
    // Add a checkpoint, turn 3D off and on again: that layout has two checkpoints.
    history.applyEditorChange(replaceCourseKmp(trackRef.current!, appendKmpCheckpoint(trackRef.current!.kmp!, { x: 900, y: 0, z: 500 })));
    actions.setCheckpoints3D(false);
    actions.setCheckpoints3D(true);
    for (let i = 0; i < 3; i++) history.undoEdit();
    expect(trackRef.current!.kmp!.original).toEqual(enabled);
    actions.setCheckpoints3D(false);
    expect(trackRef.current!.kmp!.original).toEqual(bytes);
  });
});
