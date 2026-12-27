// Course-mesh edit actions.
//
// Geometry edits are part of the track document, so they go through the same history stack as
// everything else and get baked into `course_model.brres` on export. Which meshes and placed
// models are selected lives in the editor's one selection (`useSelection`), next to track data.

import { useCallback, useMemo, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { SelectionState } from '../state/selectionModel';
import {
  addImportedMesh,
  createIdentityMeshTransform,
  findMeshEdit,
  meshTargetKey,
  narrowMeshGranularity,
  removeImportedMesh,
  retargetMeshGranularity,
  updateImportedMesh,
  upsertMeshEdit,
  widenMeshGranularity,
  type EditorMeshTarget,
  type ImportedMesh,
  type MeshSelectionGranularity,
  type MeshTransform,
} from '../../lib/brresEditor';
import {
  courseMeshCenter,
  listCourseMeshes,
  type CourseMeshInfo,
  type CourseMeshList,
} from '../../lib/brres/courseMeshes';
import { COURSE_MODEL_PATH, type TrackDocument } from '../../lib/track';
import type { useEditorHistory } from '../state/useEditorHistory';
import type { EditorSelection } from '../state/useSelection';
import { meshDisplayName } from '../outliner/outlinerModel';

function placedId() {
  return `placed-${Date.now().toString(36)}-${Math.floor(Math.random() * 0x10000).toString(36)}`;
}

export interface ModelEditingContext {
  track: TrackDocument | null;
  trackRef: MutableRefObject<TrackDocument | null>;
  history: ReturnType<typeof useEditorHistory>;
  /** The editor's selection; the mesh and placed-model parts are read and written here. */
  selection: EditorSelection;
  setStatus: Dispatch<SetStateAction<string>>;
}

export interface ModelEditing {
  /** Every draw call in the course model, or null when the track has no course model. */
  meshList: CourseMeshList | null;
  courseModel: Uint8Array | null;
  selection: EditorMeshTarget[];
  selectionKeys: string[];
  granularity: MeshSelectionGranularity;
  /** The mesh the inspector edits: the last one selected. */
  active: EditorMeshTarget | null;
  activeLabel: string;
  activeTransform: MeshTransform;
  activeHidden: boolean;
  activeDeleted: boolean;
  placedObjects: ImportedMesh[];
  /** The placed object the inspector edits, when one is selected instead of a mesh. */
  activePlaced: ImportedMesh | null;

  selectMeshes: (targets: EditorMeshTarget[], additive?: boolean) => void;
  selectPlaced: (id: string | null, additive?: boolean) => void;
  /** Every selected placed model. */
  selectedPlaced: ImportedMesh[];
  setGranularity: (granularity: MeshSelectionGranularity) => void;
  widen: () => void;
  narrow: () => void;

  setActiveTransform: (transform: MeshTransform) => void;
  setMeshTransform: (target: EditorMeshTarget, transform: MeshTransform) => void;
  setHidden: (hidden: boolean) => void;
  /** Hides or shows course meshes (by draw call) and placed models (by id) in one step. */
  setHiddenFor: (drawOpIndices: number[], placedIds: string[], hidden: boolean) => void;
  /** The whole-shape target for a draw call of the course model, as the Outliner selects it. */
  targetForDrawOp: (drawOpIndex: number) => EditorMeshTarget | null;
  deleteSelection: () => void;
  duplicateSelection: () => void;
  resetSelection: () => void;

  /** Merges a model into the course geometry at `position`, or near the selection / start line. */
  placeObject: (asset: { sourcePath: string; label: string; data: Uint8Array }, position?: { x: number; y: number; z: number }) => void;
  updatePlaced: (id: string, patch: Partial<Omit<ImportedMesh, 'id'>>, copy?: boolean) => void;
  removePlaced: (id: string) => void;

  resolveImportSource: (sourcePath: string) => Uint8Array | null;
  describeTarget: (target: EditorMeshTarget) => string;
  meshByDrawOp: Map<number, CourseMeshInfo>;
  /** What the outliner needs to badge a row: whether that draw call has been touched. */
  editStateByDrawOp: Map<number, MeshEditState>;
}

export interface MeshEditState {
  hidden: boolean;
  deleted: boolean;
  moved: boolean;
}

function findCourseModel(track: TrackDocument | null): Uint8Array | null {
  const entry = track?.archiveEntries.find(
    (candidate) => candidate.type === 'file' && candidate.path.toLowerCase().endsWith('course_model.brres') && candidate.data,
  );
  return entry?.data ?? null;
}

export function useModelEditing(ctx: ModelEditingContext): ModelEditing {
  const { track, history, setStatus } = ctx;
  const editorSelection = ctx.selection;
  const selection = editorSelection.meshes;
  const placedIds = editorSelection.placedIds;
  const [granularity, setGranularityState] = useState<MeshSelectionGranularity>('component');

  const courseModel = useMemo(() => findCourseModel(track), [track]);
  // Keyed on the byte array, so a KMP edit does not force a re-read of the model.
  const meshList = useMemo(() => (courseModel ? listCourseMeshes(courseModel) : null), [courseModel]);
  const meshByDrawOp = useMemo(
    () => new Map((meshList?.meshes ?? []).map((mesh) => [mesh.drawOpIndex, mesh])),
    [meshList],
  );

  const edits = useMemo(() => track?.meshEdits ?? [], [track]);
  const editStateByDrawOp = useMemo(() => {
    const map = new Map<number, MeshEditState>();
    for (const edit of edits) {
      const previous = map.get(edit.target.drawOpIndex);
      const { translation, rotation, scale } = edit.transform;
      const moved =
        translation.x !== 0 || translation.y !== 0 || translation.z !== 0 ||
        rotation.x !== 0 || rotation.y !== 0 || rotation.z !== 0 ||
        scale.x !== 1 || scale.y !== 1 || scale.z !== 1;
      map.set(edit.target.drawOpIndex, {
        hidden: (previous?.hidden ?? false) || !edit.visible,
        deleted: (previous?.deleted ?? false) || edit.deleted,
        moved: (previous?.moved ?? false) || moved,
      });
    }
    return map;
  }, [edits]);
  const placedObjects = useMemo(() => track?.importedMeshes ?? [], [track]);
  const activeTarget = selection.length > 0 ? selection[selection.length - 1] : null;
  const activeEdit = activeTarget ? findMeshEdit(edits, activeTarget) : null;
  const selectedPlaced = useMemo(() => placedObjects.filter((mesh) => placedIds.includes(mesh.id)), [placedIds, placedObjects]);
  const activePlaced = placedObjects.find((mesh) => mesh.id === placedIds.at(-1)) ?? null;

  const describeTarget = useCallback(
    (target: EditorMeshTarget) => {
      if (target.granularity === 'node') return meshList?.nodeNames.get(target.nodeId) ?? `Bone ${target.nodeId}`;
      const mesh = meshByDrawOp.get(target.drawOpIndex);
      const base = mesh ? meshDisplayName(mesh) : `Mesh ${target.drawOpIndex + 1}`;
      return target.granularity === 'component' && target.componentIndex !== null
        ? `${base} · piece ${target.componentIndex + 1}`
        : base;
    },
    [meshByDrawOp, meshList],
  );

  /** Every geometry change lands here, so history and the status line stay consistent. */
  const commit = useCallback(
    (patch: Partial<Pick<TrackDocument, 'meshEdits' | 'importedMeshes' | 'meshImportSources'>>, message: string, nextSelection?: SelectionState) => {
      const current = ctx.trackRef.current ?? track;
      if (!current) return;
      const { selectedIdRef, selectedIdsRef } = editorSelection;
      if (nextSelection) {
        history.applyEditorChange({ ...current, ...patch }, nextSelection.primary, true, nextSelection.ids, { meshes: nextSelection.meshes, placedIds: nextSelection.placedIds });
      } else {
        history.applyEditorChange({ ...current, ...patch }, selectedIdRef.current, true, selectedIdsRef.current);
      }
      setStatus(message);
    },
    [ctx.trackRef, editorSelection, history, setStatus, track],
  );

  const selectMeshes = useCallback(
    (targets: EditorMeshTarget[], additive = false) => {
      editorSelection.setMeshes(targets, additive);
    },
    [editorSelection],
  );

  const selectPlaced = useCallback((id: string | null, additive = false) => editorSelection.selectPlaced(id, additive), [editorSelection]);

  const setGranularity = useCallback(
    (next: MeshSelectionGranularity) => {
      setGranularityState(next);
      const current = editorSelection.stateRef.current.meshes;
      if (current.length > 0) editorSelection.setMeshes(current.map((target) => retargetMeshGranularity(target, next)), true);
    },
    [editorSelection],
  );

  const setMeshTransform = useCallback(
    (target: EditorMeshTarget, transform: MeshTransform) => {
      const current = ctx.trackRef.current ?? track;
      if (!current) return;
      commit({ meshEdits: upsertMeshEdit(current.meshEdits ?? [], target, { transform }) }, `Moved ${describeTarget(target)}.`);
    },
    [commit, ctx.trackRef, describeTarget, track],
  );

  const setActiveTransform = useCallback(
    (transform: MeshTransform) => {
      if (activePlaced) {
        const current = ctx.trackRef.current ?? track;
        if (!current) return;
        commit(
          { importedMeshes: updateImportedMesh(current.importedMeshes ?? [], activePlaced.id, { transform }) },
          `Moved ${activePlaced.label ?? activePlaced.sourcePath}.`,
        );
        return;
      }
      if (activeTarget) setMeshTransform(activeTarget, transform);
    },
    [activePlaced, activeTarget, commit, ctx.trackRef, setMeshTransform, track],
  );

  const setHidden = useCallback(
    (hidden: boolean) => {
      const current = ctx.trackRef.current ?? track;
      if (!current) return;
      if (selection.length === 0 && selectedPlaced.length === 0) return;
      let meshEdits = current.meshEdits ?? [];
      for (const target of selection) meshEdits = upsertMeshEdit(meshEdits, target, { visible: !hidden });
      let importedMeshes = current.importedMeshes ?? [];
      for (const placed of selectedPlaced) importedMeshes = updateImportedMesh(importedMeshes, placed.id, { visible: !hidden });
      const count = selection.length + selectedPlaced.length;
      const what = count === 1 && activePlaced && selection.length === 0 ? activePlaced.label ?? activePlaced.sourcePath : `${count} piece${count === 1 ? '' : 's'} of the track model`;
      commit({ meshEdits, importedMeshes }, `${hidden ? 'Hid' : 'Showed'} ${what}.`);
    },
    [activePlaced, commit, ctx.trackRef, selectedPlaced, selection, track],
  );

  const targetForDrawOp = useCallback(
    (drawOpIndex: number): EditorMeshTarget | null => {
      const mesh = meshByDrawOp.get(drawOpIndex);
      if (!mesh) return null;
      return {
        archivePath: COURSE_MODEL_PATH,
        modelName: mesh.modelName,
        shapeIndex: mesh.shapeIndex,
        drawOpIndex,
        componentIndex: null,
        nodeId: mesh.nodeId,
        granularity: 'shape',
      };
    },
    [meshByDrawOp],
  );

  const setHiddenFor = useCallback(
    (drawOpIndices: number[], placedIds: string[], hidden: boolean) => {
      const current = ctx.trackRef.current ?? track;
      if (!current) return;
      let meshEdits = current.meshEdits ?? [];
      let importedMeshes = current.importedMeshes ?? [];
      for (const drawOpIndex of drawOpIndices) {
        const target = targetForDrawOp(drawOpIndex);
        if (target) meshEdits = upsertMeshEdit(meshEdits, target, { visible: !hidden });
      }
      for (const id of placedIds) importedMeshes = updateImportedMesh(importedMeshes, id, { visible: !hidden });
      const count = drawOpIndices.length + placedIds.length;
      if (count === 0) return;
      commit({ meshEdits, importedMeshes }, `${hidden ? 'Hid' : 'Showed'} ${count} piece${count === 1 ? '' : 's'} of the track model.`);
    },
    [commit, ctx.trackRef, targetForDrawOp, track],
  );

  const deleteSelection = useCallback(() => {
    const current = ctx.trackRef.current ?? track;
    if (!current || (selection.length === 0 && selectedPlaced.length === 0)) return;
    let meshEdits = current.meshEdits ?? [];
    for (const target of selection) meshEdits = upsertMeshEdit(meshEdits, target, { deleted: true });
    let importedMeshes = current.importedMeshes ?? [];
    for (const placed of selectedPlaced) importedMeshes = removeImportedMesh(importedMeshes, placed.id);
    const count = selection.length + selectedPlaced.length;
    const what = count === 1 && activePlaced && selection.length === 0 ? activePlaced.label ?? activePlaced.sourcePath : `${count} piece${count === 1 ? '' : 's'} of the track model`;
    const { ids, primary } = editorSelection.stateRef.current;
    commit({ meshEdits, importedMeshes }, `Deleted ${what}.`, { ids, primary, meshes: [], placedIds: [] });
  }, [activePlaced, commit, ctx.trackRef, editorSelection, selectedPlaced, selection, track]);

  const resetSelection = useCallback(() => {
    const current = ctx.trackRef.current ?? track;
    if (!current || selection.length === 0) return;
    let next = current.meshEdits ?? [];
    for (const target of selection) {
      next = upsertMeshEdit(next, target, { transform: createIdentityMeshTransform(), visible: true, deleted: false });
    }
    commit({ meshEdits: next }, `Restored ${selection.length} mesh${selection.length === 1 ? '' : 'es'}.`);
  }, [commit, ctx.trackRef, selection, track]);

  /** Copies every selected mesh and placed model, a little above the original, and selects the copies. */
  const duplicateSelection = useCallback(() => {
    const current = ctx.trackRef.current ?? track;
    if (!current || (selection.length === 0 && selectedPlaced.length === 0)) return;
    const stamp = Date.now().toString(36);
    const newId = (prefix: string, index: number) => `${prefix}-${stamp}-${index}-${Math.floor(Math.random() * 0x10000).toString(36)}`;
    const lift = { x: 0, y: 500, z: 0 };
    let importedMeshes = current.importedMeshes ?? [];
    const copies: string[] = [];
    selection.forEach((target, index) => {
      const copy: ImportedMesh = {
        id: newId('mesh-copy', index),
        sourcePath: COURSE_MODEL_PATH,
        modelName: target.modelName,
        label: `${describeTarget(target)} copy`,
        // Offset so the copy is not hidden inside the original.
        transform: { ...createIdentityMeshTransform(), translation: lift },
        visible: true,
        sourceShape: target,
      };
      importedMeshes = addImportedMesh(importedMeshes, copy);
      copies.push(copy.id);
    });
    selectedPlaced.forEach((placed, index) => {
      const { translation } = placed.transform;
      const copy: ImportedMesh = {
        ...placed,
        id: newId('placed', index),
        label: `${placed.label ?? placed.sourcePath} copy`,
        transform: { ...placed.transform, translation: { x: translation.x + lift.x, y: translation.y + lift.y, z: translation.z + lift.z } },
      };
      importedMeshes = addImportedMesh(importedMeshes, copy);
      copies.push(copy.id);
    });
    const what = copies.length === 1 && selection.length === 1 ? describeTarget(selection[0]) : copies.length === 1 && activePlaced ? activePlaced.label ?? activePlaced.sourcePath : `${copies.length} pieces`;
    const { ids, primary } = editorSelection.stateRef.current;
    commit({ importedMeshes }, `Duplicated ${what}.`, { ids, primary, meshes: [], placedIds: copies });
  }, [activePlaced, commit, ctx.trackRef, describeTarget, editorSelection, selectedPlaced, selection, track]);

  const placeObject = useCallback(
    (asset: { sourcePath: string; label: string; data: Uint8Array }, position?: { x: number; y: number; z: number }) => {
      const current = ctx.trackRef.current ?? track;
      if (!current) return;
      if (!findCourseModel(current)) {
        setStatus('Import a track model before placing scenery so it can be exported.');
        return;
      }
      // A viewport drop says exactly where; otherwise drop it on whatever is selected, so it
      // lands somewhere the user is looking.
      const anchor =
        position ??
        (activeTarget && courseModel ? courseMeshCenter(courseModel, activeTarget.drawOpIndex) : null) ??
        firstStartPosition(current) ?? { x: 0, y: 0, z: 0 };
      const mesh: ImportedMesh = {
        id: placedId(),
        sourcePath: asset.sourcePath,
        modelName: '',
        label: asset.label,
        transform: { ...createIdentityMeshTransform(), translation: anchor },
        visible: true,
      };
      commit(
        {
          importedMeshes: addImportedMesh(current.importedMeshes ?? [], mesh),
          meshImportSources: { ...(current.meshImportSources ?? {}), [asset.sourcePath]: asset.data },
        },
        `Placed ${asset.label} as course geometry.`,
        { ids: [], primary: null, meshes: [], placedIds: [mesh.id] },
      );
    },
    [activeTarget, commit, courseModel, ctx.trackRef, setStatus, track],
  );

  const updatePlaced = useCallback(
    (id: string, patch: Partial<Omit<ImportedMesh, 'id'>>, copy = false) => {
      const current = ctx.trackRef.current ?? track;
      if (!current) return;
      const meshes = current.importedMeshes ?? [];
      if (copy) {
        const original = meshes.find(mesh => mesh.id === id);
        if (!original) return;
        const duplicate = { ...original, ...patch, id: placedId(), label: (original.label ?? original.sourcePath) + ' copy' };
        commit({ importedMeshes: addImportedMesh(meshes, duplicate) }, 'Copied placed object.', {
          ids: [], primary: null, meshes: [], placedIds: [duplicate.id],
        });
      } else commit({ importedMeshes: updateImportedMesh(meshes, id, patch) }, 'Updated placed object.');
    },
    [commit, ctx.trackRef, track],
  );

  const removePlaced = useCallback(
    (id: string) => {
      const current = ctx.trackRef.current ?? track;
      if (!current) return;
      const state = editorSelection.stateRef.current;
      commit({ importedMeshes: removeImportedMesh(current.importedMeshes ?? [], id) }, 'Removed placed object.', { ...state, placedIds: state.placedIds.filter((value) => value !== id) });
    },
    [commit, ctx.trackRef, editorSelection, track],
  );

  const resolveImportSource = useCallback(
    (sourcePath: string) => (ctx.trackRef.current ?? track)?.meshImportSources?.[sourcePath] ?? null,
    [ctx.trackRef, track],
  );

  return {
    meshList,
    courseModel,
    selection,
    selectionKeys: selection.map((target) => meshTargetKey(target)),
    granularity,
    active: activeTarget,
    activeLabel: activeTarget ? describeTarget(activeTarget) : '',
    activeTransform: activePlaced?.transform ?? activeEdit?.transform ?? createIdentityMeshTransform(),
    activeHidden: activePlaced ? !activePlaced.visible : activeEdit ? !activeEdit.visible : false,
    activeDeleted: activeEdit?.deleted ?? false,
    placedObjects,
    activePlaced,
    selectedPlaced,

    selectMeshes,
    selectPlaced,
    setGranularity,
    widen: () => setGranularity(widenMeshGranularity(granularity)),
    narrow: () => setGranularity(narrowMeshGranularity(granularity)),

    setActiveTransform,
    setMeshTransform,
    setHidden,
    setHiddenFor,
    targetForDrawOp,
    deleteSelection,
    duplicateSelection,
    resetSelection,

    placeObject,
    updatePlaced,
    removePlaced,

    resolveImportSource,
    describeTarget,
    meshByDrawOp,
    editStateByDrawOp,
  };
}

/** The first start position, used as a fallback anchor for a placed object. */
function firstStartPosition(track: TrackDocument): { x: number; y: number; z: number } | null {
  const start = track.kmp?.entities.find((entity) => entity.section === 'KTPT');
  return start?.position ? { ...start.position } : null;
}
