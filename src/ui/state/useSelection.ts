import { useCallback, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { EditorMeshTarget } from '../../lib/brresEditor';
import {
  EMPTY_SELECTION,
  selectEntitiesIn,
  selectEntityIn,
  selectPlacedIn,
  withEntities,
  withMeshes,
  type SelectionState,
} from './selectionModel';

export interface EditorSelection {
  /** The primary track-data item: what Details shows when only track data is selected. */
  selectedId: string | null;
  /** Every selected track-data item (KMP entity ids). */
  selectedIds: string[];
  /** Selected pieces of the track model. */
  meshes: EditorMeshTarget[];
  /** Selected placed models. */
  placedIds: string[];
  state: SelectionState;
  /** Mirrors of the state so callbacks read the newest value synchronously. */
  selectedIdRef: MutableRefObject<string | null>;
  selectedIdsRef: MutableRefObject<string[]>;
  stateRef: MutableRefObject<SelectionState>;
  /** Replaces the whole selection. */
  setSelection: (next: SelectionState) => void;
  /**
   * Replaces the track-data selection. Meshes and placed models are dropped unless `keepOthers`
   * (a plain "select this" replaces everything, as a click does).
   */
  applySelection: (nextSelectedIds: string[], nextSelectedId?: string | null, keepOthers?: boolean) => void;
  selectEntity: (id: string | null, additive?: boolean) => void;
  selectEntities: (ids: string[], additive?: boolean) => void;
  /** Replaces the selection with a single track-data id. */
  selectOnly: (id: string | null) => void;
  /** The viewport's whole mesh selection; additive keeps the rest of the selection. */
  setMeshes: (targets: EditorMeshTarget[], additive?: boolean) => void;
  selectPlaced: (id: string | null, additive?: boolean) => void;
  clear: () => void;
}

/** Owns the one selection (track data, meshes, placed models) and its synchronous mirror. */
export function useSelection(): EditorSelection {
  const [state, setState] = useState<SelectionState>(EMPTY_SELECTION);
  const stateRef = useRef<SelectionState>(state);
  const selectedIdRef = useRef<string | null>(state.primary);
  const selectedIdsRef = useRef<string[]>(state.ids);

  stateRef.current = state;
  selectedIdRef.current = state.primary;
  selectedIdsRef.current = state.ids;

  const setSelection = useCallback((next: SelectionState) => {
    stateRef.current = next;
    selectedIdRef.current = next.primary;
    selectedIdsRef.current = next.ids;
    setState(next);
  }, []);

  const update = useCallback((change: (current: SelectionState) => SelectionState) => setSelection(change(stateRef.current)), [setSelection]);

  return useMemo<EditorSelection>(
    () => ({
      selectedId: state.primary,
      selectedIds: state.ids,
      meshes: state.meshes,
      placedIds: state.placedIds,
      state,
      selectedIdRef,
      selectedIdsRef,
      stateRef,
      setSelection,
      applySelection: (ids, primary, keepOthers = false) => update((current) => withEntities(current, ids, primary ?? ids.at(-1) ?? null, keepOthers)),
      selectEntity: (id, additive = false) => update((current) => selectEntityIn(current, id, additive)),
      selectEntities: (ids, additive = false) => update((current) => selectEntitiesIn(current, ids, additive)),
      selectOnly: (id) => update((current) => selectEntityIn(current, id, false)),
      setMeshes: (targets, additive = false) => update((current) => withMeshes(current, targets, additive)),
      selectPlaced: (id, additive = false) => update((current) => selectPlacedIn(current, id, additive)),
      clear: () => setSelection(EMPTY_SELECTION),
    }),
    [setSelection, state, update],
  );
}
