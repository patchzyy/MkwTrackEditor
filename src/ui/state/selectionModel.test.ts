import { describe, expect, it } from 'vitest';
import type { EditorMeshTarget } from '../../lib/brresEditor';
import { setKeysHidden } from './hiddenItems';
import {
  EMPTY_SELECTION,
  describeSelection,
  entityKindOf,
  isMixedSelection,
  sameSelection,
  selectEntitiesIn,
  selectEntityIn,
  selectPlacedIn,
  withEntities,
  withMeshes,
} from './selectionModel';

const mesh = (drawOpIndex: number): EditorMeshTarget => ({
  archivePath: './course_model.brres',
  modelName: 'course',
  shapeIndex: drawOpIndex,
  drawOpIndex,
  componentIndex: null,
  nodeId: 0,
  granularity: 'shape',
});

describe('selectionModel', () => {
  it('a plain click on anything replaces the whole selection', () => {
    const mixed = { ids: ['GOBJ-1'], primary: 'GOBJ-1', meshes: [mesh(2)], placedIds: ['p1'] };
    expect(selectEntityIn(mixed, 'CKPT-0', false)).toEqual({ ids: ['CKPT-0'], primary: 'CKPT-0', meshes: [], placedIds: [] });
    expect(withMeshes(mixed, [mesh(5)], false)).toEqual({ ids: [], primary: null, meshes: [mesh(5)], placedIds: [] });
    expect(selectPlacedIn(mixed, 'p2', false)).toEqual({ ids: [], primary: null, meshes: [], placedIds: ['p2'] });
  });

  it('Ctrl/Shift mixes kinds freely and toggles what is already selected', () => {
    let state = selectEntityIn(EMPTY_SELECTION, 'GOBJ-1', false);
    state = withMeshes(state, [mesh(3)], true);
    state = selectPlacedIn(state, 'p1', true);
    state = selectEntityIn(state, 'GOBJ-4', true);
    expect(state.ids).toEqual(['GOBJ-1', 'GOBJ-4']);
    expect(state.primary).toBe('GOBJ-4');
    expect(state.meshes).toEqual([mesh(3)]);
    expect(state.placedIds).toEqual(['p1']);
    expect(isMixedSelection(state)).toBe(true);
    state = selectEntityIn(state, 'GOBJ-4', true);
    expect(state.ids).toEqual(['GOBJ-1']);
    expect(state.primary).toBe('GOBJ-1');
    state = selectPlacedIn(state, 'p1', true);
    expect(state.placedIds).toEqual([]);
  });

  it('an empty mesh report clears only the meshes', () => {
    const state = { ids: ['GOBJ-1'], primary: 'GOBJ-1', meshes: [mesh(1)], placedIds: [] };
    expect(withMeshes(state, [], false)).toEqual({ ...state, meshes: [] });
  });

  it('keeps meshes when asked, drops duplicates and repairs the primary', () => {
    const state = { ids: [], primary: null, meshes: [mesh(1)], placedIds: ['p'] };
    expect(withEntities(state, ['A', 'A', 'B'], 'Z', true)).toEqual({ ids: ['A', 'B'], primary: 'B', meshes: [mesh(1)], placedIds: ['p'] });
    expect(selectEntitiesIn(state, ['A'], false).meshes).toEqual([]);
    expect(selectEntitiesIn(state, ['A'], true).meshes).toEqual([mesh(1)]);
  });

  it('compares selections including meshes', () => {
    const a = { ids: ['A'], primary: 'A', meshes: [mesh(1)], placedIds: [] };
    expect(sameSelection(a, { ...a, meshes: [mesh(1)] })).toBe(true);
    expect(sameSelection(a, { ...a, meshes: [mesh(2)] })).toBe(false);
    expect(sameSelection(a, { ...a, placedIds: ['x'] })).toBe(false);
  });

  it('describes a mixed selection by kind', () => {
    const state = { ids: ['GOBJ-1', 'GOBJ-2', 'GOBJ-3', 'CKPT-0'], primary: 'GOBJ-3', meshes: [mesh(1), mesh(2)], placedIds: ['p'] };
    expect(describeSelection(state, entityKindOf)).toBe('3 objects, 1 checkpoint, 2 meshes, 1 placed model');
  });
});

describe('hiddenItems', () => {
  it('hides and shows keys, returning the same set when nothing changes', () => {
    const empty = new Set<string>();
    const hidden = setKeysHidden(empty, ['GOBJ-1', 'mesh:3'], true);
    expect([...hidden]).toEqual(['GOBJ-1', 'mesh:3']);
    expect(setKeysHidden(hidden, ['GOBJ-1'], true)).toBe(hidden);
    expect([...setKeysHidden(hidden, ['GOBJ-1'], false)]).toEqual(['mesh:3']);
  });
});
