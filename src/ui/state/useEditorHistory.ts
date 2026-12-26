import { startTransition, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { materializeViewportInteractionTrack } from '../../lib/kmpEdit';
import type { TrackDocument } from '../../lib/track';
import { sameSelection, type SelectionState } from './selectionModel';
import type { EditorSnapshot } from './types';
import type { EditorSelection } from './useSelection';
import type { TrackDocumentState } from './useTrackDocument';

export const HISTORY_LIMIT = 128;
type HistoryEntry = EditorSnapshot & { onRestore?: () => void };

export interface EditorHistory {
  historyState: { undo: number; redo: number };
  /** Non-null while a viewport drag/gizmo interaction is in progress. */
  editSessionRef: MutableRefObject<EditorSnapshot | null>;
  transientViewportEditRef: MutableRefObject<boolean>;
  captureSnapshot: (
    trackValue?: TrackDocument | null,
    selectedValue?: string | null,
    selectedValues?: string[],
  ) => EditorSnapshot;
  resetHistory: () => void;
  applyArchiveChange: (track: TrackDocument, refreshScene: () => void, meshes?: EditorSnapshot['meshes']) => void;
  applyEditorSnapshot: (snapshot: EditorSnapshot, transient?: boolean) => void;
  /**
   * Applies an edit as one undo step. The track-data selection defaults to the current one; when
   * it is left as it is, the selected meshes and placed models stay too, otherwise they are
   * dropped unless `nextOthers` says what they become.
   */
  applyEditorChange: (
    nextTrack: TrackDocument | null,
    nextSelectedId?: string | null,
    recordHistory?: boolean,
    nextSelectedIds?: string[],
    nextOthers?: Pick<SelectionState, 'meshes' | 'placedIds'>,
  ) => void;
  applyTransientEditorChange: (nextTrack: TrackDocument | null, nextSelectedId?: string | null, nextSelectedIds?: string[]) => void;
  beginEditSession: () => void;
  endEditSession: () => void;
  undoEdit: () => void;
  redoEdit: () => void;
}

/**
 * Undo/redo stack for the whole editor. A history entry is a full `EditorSnapshot`, so undoing an
 * edit also restores the selection that produced it and can never leave partially patched KMP
 * bytes behind.
 */
export function useEditorHistory({
  selection,
  trackDocument,
  setStatus,
}: {
  selection: EditorSelection;
  trackDocument: Pick<TrackDocumentState, 'trackRef' | 'setTrack'>;
  setStatus: Dispatch<SetStateAction<string>>;
}): EditorHistory {
  const [historyState, setHistoryState] = useState({ undo: 0, redo: 0 });
  const undoStackRef = useRef<HistoryEntry[]>([]);
  const redoStackRef = useRef<HistoryEntry[]>([]);
  const editSessionRef = useRef<EditorSnapshot | null>(null);
  const transientViewportEditRef = useRef(false);

  const { trackRef, setTrack } = trackDocument;

  function syncHistoryState() {
    setHistoryState({
      undo: undoStackRef.current.length,
      redo: redoStackRef.current.length,
    });
  }

  function captureSnapshot(
    trackValue = trackRef.current,
    selectedValue = selection.selectedIdRef.current,
    selectedValues = selection.selectedIdsRef.current,
  ): EditorSnapshot {
    const { meshes, placedIds } = selection.stateRef.current;
    return {
      track: trackValue,
      selectedId: selectedValue,
      selectedIds: [...selectedValues],
      meshes,
      placedIds,
    };
  }

  function resetHistory() {
    undoStackRef.current = [];
    redoStackRef.current = [];
    editSessionRef.current = null;
    transientViewportEditRef.current = false;
    syncHistoryState();
  }

  function pushUndoSnapshot(snapshot: HistoryEntry) {
    undoStackRef.current = [...undoStackRef.current.slice(-(HISTORY_LIMIT - 1)), snapshot];
    redoStackRef.current = [];
    syncHistoryState();
  }

  function applyEditorSnapshot(snapshot: EditorSnapshot, transient = false) {
    trackRef.current = snapshot.track;
    const next = snapshotSelection(snapshot);
    if (!sameSelection(selection.stateRef.current, next)) selection.setSelection(next);
    const updateState = () => setTrack(snapshot.track);
    if (transient) startTransition(updateState);
    else updateState();
  }

  function applyEditorChange(
    nextTrack: TrackDocument | null,
    nextSelectedId: string | null = selection.selectedIdRef.current,
    recordHistory = true,
    nextSelectedIds: string[] = selection.selectedIdsRef.current,
    nextOthers?: Pick<SelectionState, 'meshes' | 'placedIds'>,
  ) {
    const current = captureSnapshot();
    const entitiesKept =
      nextSelectedId === current.selectedId &&
      nextSelectedIds.length === current.selectedIds.length &&
      nextSelectedIds.every((value, index) => value === current.selectedIds[index]);
    const others = nextOthers ?? (entitiesKept ? { meshes: current.meshes ?? [], placedIds: current.placedIds ?? [] } : { meshes: [], placedIds: [] });
    const next: EditorSnapshot = { track: nextTrack, selectedId: nextSelectedId, selectedIds: nextSelectedIds, ...others };
    if (editSessionRef.current) {
      applyEditorSnapshot(next);
      return;
    }
    const selectionChanged = !sameSelection(snapshotSelection(current), snapshotSelection(next));
    if (recordHistory && (nextTrack !== current.track || selectionChanged)) pushUndoSnapshot(current);
    applyEditorSnapshot(next);
  }

  function applyTransientEditorChange(
    nextTrack: TrackDocument | null,
    nextSelectedId: string | null = selection.selectedIdRef.current,
    nextSelectedIds: string[] = selection.selectedIdsRef.current,
  ) {
    transientViewportEditRef.current = true;
    const { meshes, placedIds } = selection.stateRef.current;
    applyEditorSnapshot({ track: nextTrack, selectedId: nextSelectedId, selectedIds: nextSelectedIds, meshes, placedIds }, true);
  }

  function beginEditSession() {
    if (editSessionRef.current) return;
    editSessionRef.current = captureSnapshot();
  }

  function endEditSession() {
    const before = editSessionRef.current;
    if (!before) return;
    const hadTransientViewportEdit = transientViewportEditRef.current;
    let after = captureSnapshot();
    editSessionRef.current = null;
    if (hadTransientViewportEdit) {
      transientViewportEditRef.current = false;
      after = {
        ...after,
        track: materializeViewportInteractionTrack(before.track, after.track),
      };
      applyEditorSnapshot(after);
    }
    const selectionChanged = !sameSelection(snapshotSelection(before), snapshotSelection(after));
    if (after.track !== before.track || selectionChanged) pushUndoSnapshot(before);
  }

  // Texture, model and material drops can change the scene's resources and draw order.
  function applyArchiveChange(track: TrackDocument, refreshScene: () => void, meshes?: EditorSnapshot['meshes']) {
    endEditSession();
    const before = captureSnapshot();
    if (before.track === track) return;
    pushUndoSnapshot({ ...before, onRestore: refreshScene });
    applyEditorSnapshot({ ...before, track, meshes: meshes ?? before.meshes });
  }

  function undoEdit() {
    endEditSession();
    const snapshot = undoStackRef.current.at(-1);
    if (!snapshot) return;
    undoStackRef.current = undoStackRef.current.slice(0, -1);
    redoStackRef.current = [...redoStackRef.current.slice(-(HISTORY_LIMIT - 1)), { ...captureSnapshot(), onRestore: snapshot.onRestore }];
    applyEditorSnapshot(snapshot);
    snapshot.onRestore?.();
    syncHistoryState();
    setStatus('Undid last edit.');
  }

  function redoEdit() {
    endEditSession();
    const snapshot = redoStackRef.current.at(-1);
    if (!snapshot) return;
    redoStackRef.current = redoStackRef.current.slice(0, -1);
    undoStackRef.current = [...undoStackRef.current.slice(-(HISTORY_LIMIT - 1)), { ...captureSnapshot(), onRestore: snapshot.onRestore }];
    applyEditorSnapshot(snapshot);
    snapshot.onRestore?.();
    syncHistoryState();
    setStatus('Redid last edit.');
  }

  return {
    historyState,
    editSessionRef,
    transientViewportEditRef,
    captureSnapshot,
    resetHistory,
    applyArchiveChange,
    applyEditorSnapshot,
    applyEditorChange,
    applyTransientEditorChange,
    beginEditSession,
    endEditSession,
    undoEdit,
    redoEdit,
  };
}

/** The selection a history step restores. */
export function snapshotSelection(snapshot: EditorSnapshot): SelectionState {
  const ids = snapshot.selectedIds;
  const primary = snapshot.selectedId !== null && ids.includes(snapshot.selectedId) ? snapshot.selectedId : ids.at(-1) ?? null;
  return { ids, primary, meshes: snapshot.meshes ?? [], placedIds: snapshot.placedIds ?? [] };
}
