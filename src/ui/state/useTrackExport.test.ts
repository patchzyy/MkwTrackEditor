import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseKmp } from '../../lib/kmp';
import { createEmptyKmpFile, writeKmpFile } from '../../lib/kmpFile';
import { replaceCourseKmp, type TrackDocument } from '../../lib/track';
import { downloadBytes } from '../downloadFile';
import { useEditorHistory, type EditorHistory } from './useEditorHistory';
import { useSelection } from './useSelection';
import { hasTrackChanges, useTrackExport } from './useTrackExport';

vi.mock('../downloadFile', () => ({ downloadBytes: vi.fn() }));

function makeTrack(): TrackDocument {
  return {
    fileName: 'track.szs', compressed: true, archiveEntries: [], brresFiles: [], brresSummaries: {}, warnings: [],
    kmp: parseKmp(writeKmpFile(createEmptyKmpFile())),
  };
}

describe('export state', () => {
  beforeEach(() => {
    vi.mocked(downloadBytes).mockClear();
  });

  it('downloads just the latest course.kmp even when the track is incomplete', () => {
    const saved = makeTrack();
    const file = createEmptyKmpFile();
    file.stage[0].lapCount = 5;
    const bytes = writeKmpFile(file);
    const edited = replaceCourseKmp(saved, bytes);
    const setStatus = vi.fn();
    const { downloadKmp } = useTrackExport({ track: saved, commonArchive: null, setStatus });
    downloadKmp(edited);
    expect(downloadBytes).toHaveBeenCalledExactlyOnceWith('course.kmp', bytes);
    expect(hasTrackChanges(edited, saved)).toBe(true);
  });

  it('does not download an earlier KMP if the active track has none', () => {
    const setStatus = vi.fn();
    const { downloadKmp } = useTrackExport({ track: makeTrack(), commonArchive: null, setStatus });
    downloadKmp({ ...makeTrack(), kmp: undefined });
    downloadKmp(null);
    expect(downloadBytes).not.toHaveBeenCalled();
    expect(setStatus).toHaveBeenCalledWith(expect.stringContaining('course.kmp'));
  });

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

  it('restores the corresponding selected draw call across blend changes and undo', () => {
    const original = makeTrack();
    const trackRef = { current: original };
    let history!: EditorHistory;
    let selection!: ReturnType<typeof useSelection>;
    function Harness() {
      selection = useSelection();
      history = useEditorHistory({ selection, trackDocument: { trackRef, setTrack: vi.fn() }, setStatus: vi.fn() });
      return null;
    }
    renderToStaticMarkup(createElement(Harness));
    const road = { archivePath: 'course_model.brres', modelName: 'course', shapeIndex: 8, drawOpIndex: 8,
      nodeId: 0, granularity: 'shape' as const, componentIndex: null };
    const moved = { ...road, drawOpIndex: 21 };
    selection.setMeshes([road]);
    history.applyArchiveChange({ ...original }, vi.fn(), [moved]);
    expect(selection.stateRef.current.meshes).toEqual([moved]);
    history.undoEdit();
    expect(selection.stateRef.current.meshes).toEqual([road]);
    history.redoEdit();
    expect(selection.stateRef.current.meshes).toEqual([moved]);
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
