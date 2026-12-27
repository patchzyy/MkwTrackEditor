import { expect, it } from 'vitest';
import { createEmptyKmpFile, writeKmpFile } from '../../lib/kmpFile';
import { buildU8 } from '../../lib/u8';
import { kclOctreeLookup } from '../../lib/kcl';
import { buildImportedModel, importModelFiles } from '../../lib/modelImport';
import { importCollision } from '../../lib/importCollision/fromModel';
import { listCourseMeshes } from '../../lib/brres/courseMeshes';
import { COURSE_MODEL_PATH, exportTrack, findTrackArchiveEntry, loadTrackBytes } from '../../lib/track';
import { applyCoursePort } from './modelPort';

it('protects unreadable collision when adding a model', async () => {
  const obj = 'o Road\nv 0 0 0\nv 0 0 100\nv 100 0 0\nf 1 2 3';
  const model = await importModelFiles([new File([obj], 'Road.obj')]);
  const bytes = buildImportedModel(model, 1, 'course');
  const data = new Uint8Array([9, 8, 7]);
  const file = buildU8([{ type: 'file', path: COURSE_MODEL_PATH, data: bytes }, { type: 'file', path: './course.kcl', data }]);
  const track = await loadTrackBytes(file, 'Damaged.arc', { modelPreviews: false });
  const merge = { mode: 'merge' as const, name: 'Road.brres', bytes: buildImportedModel(model, 1, 'extra') };
  await expect(applyCoursePort(track, { ...merge, collision: importCollision(model, 1, [0]) })).rejects.toThrow(/existing collision/);
  const added = await applyCoursePort(track, merge);
  expect(findTrackArchiveEntry(added, 'course.kcl')?.data).toEqual(data);
});

it('ports a course into a layout without KCL and merges another mesh through SZS export and reopen', async () => {
  const layout = writeKmpFile(createEmptyKmpFile());
  const file = buildU8([{ type: 'file', path: './course.kmp', data: layout }]);
  const start = await loadTrackBytes(file, 'Layout.arc');
  const obj = 'o Road\nv 0 0 0\nv 0 0 100\nv 100 0 0\nf 1 2 3';
  const model = await importModelFiles([new File([obj], 'Road.obj')]);
  const course = await applyCoursePort(start, {
    mode: 'replace', name: 'Road.brres', bytes: buildImportedModel(model, 100, 'course'),
    collision: importCollision(model, 100, [0]),
  });
  expect(start.warnings.some(w => w.includes('course.kcl'))).toBe(true);
  expect(course.warnings).toEqual([]);
  expect(course.kcl?.triangles).toHaveLength(1);
  expect(course.brresFiles).toContain(COURSE_MODEL_PATH);
  const added = await applyCoursePort(course, {
    mode: 'merge', name: 'Road.brres', bytes: buildImportedModel(model, 10, 'extra'),
    collision: importCollision(model, 10, [6], course.kcl),
  });
  const result = await loadTrackBytes(exportTrack(added, { compress: true }), 'Merged.szs', { modelPreviews: false });
  expect(result.kmp?.original).toEqual(layout);
  expect(result.kcl?.triangles.map(t => t.flag)).toEqual([0, 6]);
  expect(kclOctreeLookup(result.kcl!, { x: 200, y: 20, z: 300 })).toEqual([0, 1]);
  const bytes = findTrackArchiveEntry(result, COURSE_MODEL_PATH)!.data!;
  expect(listCourseMeshes(bytes)?.meshes).toHaveLength(2);
  expect(result.warnings).toEqual([]);
});
