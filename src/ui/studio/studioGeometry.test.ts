import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseWithNoclip } from '../../lib/brres/brresFixtures.testdata';
import { readBrresRaw } from '../../lib/brres/brresRaw';
import { createIdentityMeshTransform } from '../../lib/brresEditor';
import { applyMaterial, decodeMaterial } from '../../lib/gxMaterial/archive';
import { applyMaterialAnimations, createEmptyMaterialAnimDoc, decodeMaterialAnimations } from '../../lib/gxMaterial/materialAnim';
import { listModelSlots, openModel, writeModel } from '../../lib/materialSlots';
import {
  bakeMeshEdits, COURSE_MODEL_PATH, exportTrack, findTrackArchiveEntry, loadTrackBytes,
  remapDrawOpIndices, replaceArchiveFile, type TrackDocument,
} from '../../lib/track';
import { parseU8 } from '../../lib/u8';
import type { SceneMeshEntry } from '../material/materialScene';
import { openStudioDocument } from './studioDocument';
import { assignStudioMaterial, combineStudioRemaps, importSources, prepareStudioImport, reverseRemap, type StudioRemap } from './studioGeometry';
import { changeStudioKey, readKey, studioClip } from './studioKeys';
import { fitStudioUv, identityUv, readStudioUv, transformStudioUv, writeStudioUv } from './studioUv';

const files = parseU8(new Uint8Array(readFileSync('public/data/MarioKartWii/Race/Course/ExtractedAssets.u8')));
const bytes = files.find(file => file.path.toLowerCase().endsWith('/itembox.brres'))!.data!;
const archivePath = 'itembox.brres';
const modelName = 'itembox';
const doc = openStudioDocument(archivePath, bytes);
const library = { applyMaterial, decodeMaterial };
const meshes = listModelSlots(bytes, modelName).map((slot): SceneMeshEntry => ({
  ...slot, archivePath, modelName, triangleCount: 0, granularity: 'shape', componentIndex: null, nodeName: '',
}));

describe('studio geometry', () => {
  it('combines multiple pass changes per model and reverses the complete batch on undo', () => {
    const changes = combineStudioRemaps([
      { modelName, indexMap: [2, 0, 1] },
      { modelName: 'other', indexMap: [1, 0] },
      { modelName, indexMap: [2, 0, 1] },
    ])!;
    expect(changes.indexMap).toEqual([1, 2, 0]);
    expect(reverseRemap(changes)!.indexMap).toEqual([2, 0, 1]);
    expect(reverseRemap(changes)!.additional![0].indexMap).toEqual([1, 0]);
  });

  it('copies the source material motion and clears motion inherited from the target', () => {
    const motion = (index: number, degrees: number) => {
      const material = decodeMaterial(bytes, modelName, meshes[index].materialName);
      const clip = studioClip(material, 0, { duration: 60, loop: true });
      const animations = changeStudioKey(material, createEmptyMaterialAnimDoc(), 0, clip, 'rotation', 30, degrees);
      return applyMaterialAnimations(bytes, modelName, material.name, animations, { archivePath: 'course_model.brres' }).brres;
    };
    const target = { ...doc.brresFiles[0], bytes: motion(1, 15) };
    for (const animated of [true, false]) {
      const source = { ...doc.brresFiles[0], path: 'other.brres', bytes: animated ? motion(1, 75) : bytes };
      const edit = assignStudioMaterial({ ...doc, brresFiles: [target, source] }, library, meshes[1],
        { archivePath: source.path, modelName, materialName: meshes[1].materialName })!;
      const expected = decodeMaterialAnimations(source.bytes, modelName, meshes[1].materialName);
      const actual = decodeMaterialAnimations(edit.bytes, modelName, edit.mesh!.materialName);
      expect(actual.texSrt[0]?.rotation).toEqual(expected.texSrt[0]?.rotation);
      expect(decodeMaterialAnimations(edit.bytes, modelName, meshes[1].materialName).texSrt[0]?.rotation)
        .toEqual(decodeMaterialAnimations(target.bytes, modelName, meshes[1].materialName).texSrt[0]?.rotation);
    }
  });
  it('moves only the selected surface between draw passes and maps undo back to the original slot', async () => {
    const edit = assignStudioMaterial(doc, library, meshes[0], meshes[2])!;
    expect(edit.mesh!.drawOpIndex).not.toBe(0);
    expect(reverseRemap(edit.remap)!.indexMap[edit.mesh!.drawOpIndex]).toBe(0);
    expect(listModelSlots(edit.bytes, modelName)[edit.mesh!.drawOpIndex].materialName).toBe(meshes[2].materialName);
    expect(assignStudioMaterial(doc, library, meshes[0], meshes[0])).toBeNull();
    expect(() => assignStudioMaterial(doc, library, { ...meshes[0], shapeIndex: -1 }, meshes[2])).toThrow();
    await parseWithNoclip(edit.bytes);
  });

  it('uses a private material when dragging from a second archive', async () => {
    const second = { ...doc.brresFiles[0], path: 'other.brres', bytes: bytes.slice() };
    const edit = assignStudioMaterial({ ...doc, brresFiles: [...doc.brresFiles, second] }, library, meshes[0],
      { archivePath: second.path, modelName, materialName: meshes[1].materialName })!;
    expect(edit.mesh!.materialName).not.toBe(meshes[0].materialName);
    expect(decodeMaterial(edit.bytes, modelName, meshes[0].materialName)).toEqual(decodeMaterial(bytes, modelName, meshes[0].materialName));
    await parseWithNoclip(edit.bytes);
  });

  it('previews static geometry on the requested model and keeps the open file unchanged', async () => {
    const source = importSources(doc).find(model => model.modelName === modelName)!;
    const original = bytes.slice();
    const result = prepareStudioImport(source, source);
    expect(result.added).toBeGreaterThan(0);
    const updated = listModelSlots(result.edit.bytes, modelName);
    expect(updated).toHaveLength(meshes.length + result.added);
    expect(updated[result.edit.remap!.indexMap[2]].materialName).toEqual(meshes[2].materialName);
    expect(bytes).toEqual(original);
    await parseWithNoclip(result.edit.bytes);
  });

  it('previews UV placement, then persists just that mesh through a BRRES reparse', async () => {
    const uv = readStudioUv(bytes, meshes[1]);
    const original = bytes.slice();
    expect(transformStudioUv(uv, identityUv)).toEqual(uv.values);
    const fit = transformStudioUv(uv, fitStudioUv(uv));
    for (const i of uv.used) {
      expect(fit[i * 2]).toBeGreaterThanOrEqual(-1e-5);
      expect(fit[i * 2 + 1]).toBeLessThanOrEqual(1.00001);
    }
    const mirrored = transformStudioUv(uv, { ...identityUv, scaleU: -1 });
    const edit = writeStudioUv(uv, mirrored);
    const saved = readStudioUv(edit.bytes, edit.mesh!);
    expect(saved.triangles).toEqual(uv.triangles);
    for (const i of uv.used) expect(saved.values[i * 2]).toBeCloseTo(mirrored[i * 2], 3);
    expect(bytes).toEqual(original);
    await parseWithNoclip(edit.bytes);
  });

  it('keeps transforms and duplicates attached through UV detachment, undo, redo and export', async () => {
    const raw = readBrresRaw(bytes);
    const { editor, subFile } = openModel(raw, modelName);
    const opaque = editor.readDrawOps('opaque')!;
    opaque[0].shapeId = opaque[1].shapeId;
    editor.writeDrawOps('opaque', opaque);
    const shared = writeModel(raw, subFile, editor);
    const path = COURSE_MODEL_PATH;
    const target = { ...meshes[1], archivePath: path };
    const uv = readStudioUv(shared, target);
    const mirrored = transformStudioUv(uv, { ...identityUv, scaleU: -1 });
    const edit = writeStudioUv(uv, mirrored);
    expect(edit.mesh!.shapeIndex).not.toBe(target.shapeIndex);
    const transform = createIdentityMeshTransform();
    transform.translation.y = 5;
    const start: TrackDocument = {
      fileName: 'shared.szs', compressed: false, warnings: [], brresSummaries: {}, brresFiles: [path],
      archiveEntries: [{ type: 'directory', path: '.' }, { type: 'file', path, data: shared }],
      meshEdits: [
        { target, transform, visible: true, deleted: false },
        { target: { ...target, drawOpIndex: 0 }, transform: createIdentityMeshTransform(), visible: true, deleted: false },
      ],
      importedMeshes: [{ id: 'copy', sourcePath: path, modelName, sourceShape: target, visible: true, transform: createIdentityMeshTransform() }],
    };
    const commit = (track: TrackDocument, data: Uint8Array, change: StudioRemap) =>
      remapDrawOpIndices(replaceArchiveFile(track, path, data), path, change.modelName, change.indexMap, change.shapeChanges);
    const applied = commit(start, edit.bytes, edit.remap!);
    const inverse = reverseRemap(edit.remap)!;
    const undone = commit(applied, edit.before, inverse);
    const redone = commit(undone, edit.bytes, reverseRemap(inverse)!);
    for (const track of [applied, undone, redone]) {
      const shapeIndex = track === undone ? target.shapeIndex : edit.mesh!.shapeIndex;
      expect(track.meshEdits![0].target.shapeIndex).toBe(shapeIndex);
      expect(track.meshEdits![1].target.shapeIndex).toBe(target.shapeIndex);
      expect(track.importedMeshes![0].sourceShape!.shapeIndex).toBe(shapeIndex);
      expect(bakeMeshEdits(track.archiveEntries, track).warnings).toEqual([]);
      const reopened = await loadTrackBytes(exportTrack(track), 'edited.szs', { brresSummaryLimit: 0 });
      const saved = findTrackArchiveEntry(reopened, path)!.data!;
      const slots = listModelSlots(saved, modelName);
      expect(slots.map(slot => slot.materialName)).toEqual([0, 1, 1, 2].map(i => meshes[i].materialName));
      const { editor: result } = openModel(readBrresRaw(saved), modelName);
      const positions = (index: number) => {
        const shape = result.getShape(slots[index].shapeIndex)!;
        return result.readVertexArrayValues(result.getVertexArray('vtxPos', shape.positionArrayId)!);
      };
      expect(positions(1)).not.toEqual(positions(0));
      for (const slot of slots.slice(0, 3)) {
        const values = readStudioUv(saved, { ...target, ...slot }).values;
        const expected = track === undone || slot.drawOpIndex === 0 ? uv.values : mirrored;
        for (const i of uv.used) expect(values[i * 2]).toBeCloseTo(expected[i * 2], 3);
      }
      await parseWithNoclip(saved);
    }
    for (const deleted of [false, true]) {
      const hidden = commit({
        ...start, importedMeshes: [], meshEdits: [{ target, transform, visible: deleted, deleted }],
      }, edit.bytes, edit.remap!);
      const baked = bakeMeshEdits(hidden.archiveEntries, hidden);
      expect(baked.warnings).toEqual([]);
      expect(listModelSlots(baked.entries[1].data!, modelName).map(slot => slot.materialName))
        .toEqual([meshes[0].materialName, meshes[2].materialName]);
    }
  });

  it('composes shape changes in the original draw order and reverses them in the final order', () => {
    const combined = combineStudioRemaps([
      { modelName, indexMap: [2, 0, 1] },
      { modelName, indexMap: [0, 1, 2], shapeChanges: [{ drawOpIndex: 0, fromShapeIndex: 1, toShapeIndex: 3 }] },
      { modelName, indexMap: [2, 0, 1], shapeChanges: [{ drawOpIndex: 0, fromShapeIndex: 3, toShapeIndex: 4 }] },
    ])!;
    expect(combined.shapeChanges).toEqual([{ drawOpIndex: 1, fromShapeIndex: 1, toShapeIndex: 4 }]);
    expect(reverseRemap(combined)!.shapeChanges).toEqual([{ drawOpIndex: 2, fromShapeIndex: 4, toShapeIndex: 1 }]);
  });

  it('preserves independent texture keys and slopes through export', () => {
    const material = decodeMaterial(bytes, modelName, meshes[1].materialName);
    const clip = studioClip(material, 0, { duration: 60, loop: true });
    const animations = changeStudioKey(material, createEmptyMaterialAnimDoc(), 0, clip, 'rotation', 30, 45, 0.25);
    expect(readKey(animations.texSrt[0]!, 'rotation', 30)).toBe(45);
    const result = applyMaterialAnimations(bytes, modelName, material.name, animations, { archivePath: 'course_model.brres' });
    const saved = decodeMaterialAnimations(result.brres, modelName, material.name);
    expect(saved.texSrt[0]?.rotation).toEqual(animations.texSrt[0]?.rotation);
    const removed = changeStudioKey(material, saved, 0, saved.texSrt[0]!, 'rotation', 30, null);
    expect(readKey(removed.texSrt[0]!, 'rotation', 30)).toBe(material.texSrts[0].rotation);
    expect(() => changeStudioKey(material, saved, 0, clip, 'rotation', 99, 0)).toThrow();
  });
});
