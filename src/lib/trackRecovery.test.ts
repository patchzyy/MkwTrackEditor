import { describe, expect, it } from 'vitest';
import { createIdentityMeshTransform } from './brresEditor';
import { newestDrafts, trackDraft } from './trackRecovery';
import { buildU8, parseU8WithLayout } from './u8';
import type { TrackDocument } from './track';

describe('track recovery', () => {
  it('lists separate sessions newest first and ignores malformed keys', () => {
    expect(newestDrafts([
      ['a', 2, 'same.szs'], 'unrelated', ['b', 8, 'same.szs'], ['b', '4', 'old.szs'],
      ['c', 10, 'extra.szs', 0], ['d', NaN, 'nan.szs'], [[], 12, 'odd.szs'],
    ])).toEqual([['b', 8, 'same.szs'], ['a', 2, 'same.szs']]);
  });

  it('retains the original archive and editable placements through structured cloning', () => {
    const bytes = buildU8([{ type: 'file', path: './course_model.brres', data: Uint8Array.of(1, 2, 3) }]);
    const { entries, layout } = parseU8WithLayout(bytes);
    const track: TrackDocument = {
      fileName: 'course.szs', compressed: true, archiveEntries: entries, archiveLayout: layout,
      brresFiles: ['./course_model.brres'], brresSummaries: {}, warnings: ['ignored'],
      importedMeshes: [{ id: 'm', sourcePath: 'lamp', modelName: 'Lamp', transform: createIdentityMeshTransform(), visible: true }],
      meshImportSources: { lamp: Uint8Array.of(4, 5, 6) },
    };
    const saved = structuredClone(trackDraft(track));
    expect(buildU8(saved.archiveEntries, saved.archiveLayout)).toEqual(bytes);
    expect(saved.importedMeshes).toEqual(track.importedMeshes);
    expect(saved.meshImportSources).toEqual(track.meshImportSources);
    expect(saved.compressed).toBe(true);
    expect(saved).not.toHaveProperty('brresSummaries');
    expect(saved).not.toHaveProperty('warnings');
  });
});
