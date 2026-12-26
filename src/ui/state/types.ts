import type { EditorMeshTarget } from '../../lib/brresEditor';
import type { TrackDocument } from '../../lib/track';

/** One undo/redo step: the whole track document plus the selection that produced it. */
export interface EditorSnapshot {
  track: TrackDocument | null;
  selectedId: string | null;
  selectedIds: string[];
  /** Selected pieces of the track model. Missing means none. */
  meshes?: EditorMeshTarget[];
  /** Selected placed models (`ImportedMesh.id`). Missing means none. */
  placedIds?: string[];
}
