import { TRACK_RECOVERY_STORE, withEditorStore } from './editorDb';
import type { TrackDocument } from './track';

export type DraftKey = [id: string, time: number, fileName: string];
export type TrackDraft = Pick<TrackDocument,
  'fileName' | 'compressed' | 'archiveEntries' | 'archiveLayout' | 'meshEdits' |
  'importedMeshes' | 'meshImportSources' | 'checkpointLayoutBefore3D'>;

// keep the editable layers separate from the archive until export
export function trackDraft(track: TrackDocument): TrackDraft {
  const { fileName, compressed, archiveEntries, archiveLayout, meshEdits, importedMeshes, meshImportSources, checkpointLayoutBefore3D } = track;
  return { fileName, compressed, archiveEntries, archiveLayout, meshEdits, importedMeshes, meshImportSources, checkpointLayoutBefore3D };
}

export function newestDrafts(keys: IDBValidKey[]): DraftKey[] {
  return keys.filter((key): key is DraftKey => Array.isArray(key) && key.length === 3 &&
    typeof key[0] === 'string' && typeof key[1] === 'number' && Number.isFinite(key[1]) &&
    typeof key[2] === 'string').sort((a, b) => b[1] - a[1]);
}

export async function listDrafts() {
  return newestDrafts(await withEditorStore(TRACK_RECOVERY_STORE, 'readonly', store => store.getAllKeys()));
}

export async function readDraft(key: DraftKey): Promise<TrackDraft> {
  const draft = await withEditorStore<TrackDraft | undefined>(TRACK_RECOVERY_STORE, 'readonly', store => store.get(key));
  if (!draft || draft.fileName !== key[2] || !Array.isArray(draft.archiveEntries)) {
    throw new Error('This autosave changed or is no longer available. Reopen the list to refresh it.');
  }
  return draft;
}

export function discardDraft(key: DraftKey) {
  return withEditorStore(TRACK_RECOVERY_STORE, 'readwrite', store => store.delete(key));
}

export async function writeDraft(id: string, track: TrackDocument | null) {
  // replace a session's snapshot atomically, even when two tabs edit the same file
  const range = IDBKeyRange.bound([id], [id, []]);
  if (!track) return withEditorStore(TRACK_RECOVERY_STORE, 'readwrite', store => store.delete(range));
  await withEditorStore(TRACK_RECOVERY_STORE, 'readwrite', store => {
    store.delete(range);
    return store.put(trackDraft(track), [id, Date.now(), track.fileName]);
  });
}
