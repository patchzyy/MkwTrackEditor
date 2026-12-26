import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { parseKmp } from '../../lib/kmp';
import { createEmptyKmpFile, writeKmpFile } from '../../lib/kmpFile';
import type { TrackDocument } from '../../lib/track';
import { useEditorHistory, type EditorHistory } from './useEditorHistory';
import { useSelection } from './useSelection';
import { hasTrackChanges, useTrackExport } from './useTrackExport';

function makeTrack(): TrackDocument {
  return {
    fileName: 'track.szs', compressed: true, archiveEntries: [], brresFiles: [], brresSummaries: {}, warnings: [],
    kmp: parseKmp(writeKmpFile(createEmptyKmpFile())),
  };
}

describe('export state', () => {
  it('ignores background previews and tracks each part of the export', () => {
    const saved = makeTrack();
    expect(hasTrackChanges(null, null)).toBe(false);
    expect(hasTrackChanges({ ...saved, brresSummaries: {} }, saved)).toBe(false);
    expect(hasTrackChanges({ ...saved, archiveEntries: [] }, saved)).toBe(true);
    expect(hasTrackChanges({ ...saved, kmp: makeTrack().kmp }, saved)).toBe(true);
    expect(hasTrackChanges({ ...saved, meshEdits: [] }, saved)).toBe(true);
    expect(hasTrackChanges({ ...saved, importedMeshes: [] }, saved)).toBe(true);
    expect(hasTrackChanges({ ...saved, meshImportSources: {} }, saved)).toBe(true);
  });

  it('blocks an incomplete track before offering a download', () => {
    const track = makeTrack();
    track.archiveEntries = [{ type: 'file', path: './course.kmp', data: track.kmp!.original }];
    const setStatus = vi.fn();
    let download!: () => boolean;
    function Harness() {
      download = useTrackExport({ track, commonArchive: null, setStatus }).downloadExport;
      return null;
    }
    renderToStaticMarkup(createElement(Harness));
    const alert = vi.fn();
    const confirm = vi.fn();
    vi.stubGlobal('window', { alert, confirm });
    try {
      expect(download()).toBe(false);
      expect(alert).toHaveBeenCalledWith(expect.stringContaining('Export blocked'));
      expect(confirm).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('marks undo past export as unsaved and refreshes the scene only for archive edits', () => {
    const original = makeTrack();
    const trackRef = { current: original };
    const refresh = vi.fn();
    let history!: EditorHistory;
    function Harness() {
      history = useEditorHistory({ selection: useSelection(), trackDocument: { trackRef, setTrack: vi.fn() }, setStatus: vi.fn() });
      return null;
    }
    renderToStaticMarkup(createElement(Harness));
    const saved = { ...original, archiveEntries: [{ type: 'file' as const, path: './model.brres', data: new Uint8Array(4) }] };
    history.applyArchiveChange(saved, refresh);
    history.applyEditorChange({ ...saved, meshEdits: [] });
    history.undoEdit();
    expect(refresh).not.toHaveBeenCalled();
    expect(hasTrackChanges(trackRef.current, saved)).toBe(false);
    history.undoEdit();
    expect(trackRef.current).toBe(original);
    expect(hasTrackChanges(trackRef.current, saved)).toBe(true);
    history.redoEdit();
    expect(hasTrackChanges(trackRef.current, saved)).toBe(false);
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
