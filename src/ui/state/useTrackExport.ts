import type { Dispatch, SetStateAction } from 'react';
import type { CommonResourceArchive } from '../../lib/objflow';
import { bakeMeshEdits, exportTrack, validateExportBytes, validateTrack, type TrackDocument, type TrackIssue } from '../../lib/track';
import { presentValidationIssue } from '../labels';
import { downloadBytes } from '../downloadFile';

/** Preview images may arrive after an export without changing anything that goes into the file. */
export function hasTrackChanges(track: TrackDocument | null, saved: TrackDocument | null): boolean {
  return !!track && (
    track.archiveEntries !== saved?.archiveEntries ||
    track.kmp?.original !== saved?.kmp?.original ||
    track.meshEdits !== saved?.meshEdits ||
    track.importedMeshes !== saved?.importedMeshes ||
    track.meshImportSources !== saved?.meshImportSources
  );
}

/**
 * Runs validation, then packs and downloads the edited `.szs`.
 *
 * `downloadExport` reports whether a file was actually written, so the shell can clear its
 * "edited, not exported yet" marker only when the user really has the bytes.
 */
export function useTrackExport({
  track: currentTrack,
  commonArchive,
  setStatus,
}: {
  track: TrackDocument | null;
  commonArchive: CommonResourceArchive | null;
  setStatus: Dispatch<SetStateAction<string>>;
}) {
  /** Include edits made since the last render. */
  function downloadExport(trackOverride?: TrackDocument | null): boolean {
    const track = trackOverride ?? currentTrack;
    if (!track) {
      setStatus('Open a track before exporting.');
      return false;
    }
    try {
      return writeTrack(track);
    } catch (error) {
      setStatus(`Export failed: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  function downloadKmp(track: TrackDocument | null = currentTrack) {
    if (!track?.kmp) {
      setStatus('Open a track with a course.kmp file before exporting.');
      return;
    }
    const bytes = track.kmp.original;
    try {
      downloadBytes('course.kmp', bytes);
      setStatus(`Exported course.kmp (${bytes.length.toLocaleString()} bytes).`);
    } catch (error) {
      setStatus(`KMP export failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  function writeTrack(track: TrackDocument): boolean {
    const options = { common: commonArchive };
    const issues = validateTrack(track, options);
    const baked = bakeMeshEdits(track.archiveEntries, track);
    const omitted = new Set(['model.no-course-model', 'model.no-models', 'model.edit-other-archive', 'model.edit-unmatched', 'model.edit-empty', 'model.import-missing', 'model.duplicate-missing']);
    for (const warning of baked.warnings) {
      issues.push({ code: warning.code, message: warning.message, level: omitted.has(warning.code) ? 'error' : 'warning' });
    }
    // Pack the geometry that was checked above, without applying the edits a second time.
    const bytes = exportTrack({ ...track, archiveEntries: baked.entries, meshEdits: undefined, importedMeshes: undefined }, options);
    const unique = new Map<string, TrackIssue>();
    for (const issue of [...issues, ...validateExportBytes(track, bytes, options)]) {
      unique.set(JSON.stringify([issue.level, issue.code, issue.entityId, issue.message]), issue);
    }
    const all = [...unique.values()];
    const errors = all.filter((issue) => issue.level === 'error');
    if (errors.length > 0) {
      window.alert(`Export blocked. Fix the following before exporting.\n\n${issueSummary(errors)}`);
      setStatus(`Export blocked: ${presentValidationIssue(errors[0].message).summary}`);
      return false;
    }
    if (all.length && !window.confirm(`Export with ${all.length} warning${all.length === 1 ? '' : 's'}?\n\n${issueSummary(all)}`)) {
      setStatus('Export cancelled after validation review.');
      return false;
    }
    const fileName = track.fileName.replace(/\.szs$/i, '') + '.edited.szs';
    downloadBytes(fileName, bytes);
    setStatus(`Exported ${fileName} (${bytes.length.toLocaleString()} bytes).`);
    return true;
  }

  return { downloadExport, downloadKmp };
}

function issueSummary(issues: TrackIssue[]): string {
  const lines = issues.slice(0, 8).map((issue) => {
    const { summary, detail } = presentValidationIssue(issue.message);
    return detail ? `${summary} (${detail})` : summary;
  });
  if (issues.length > lines.length) lines.push(`…and ${issues.length - lines.length} more.`);
  return lines.join('\n');
}
