import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createIdentityMeshTransform } from '../../lib/brresEditor';
import { parseU8 } from '../../lib/u8';
import { exportTrack, findTrackArchiveEntry, loadTrackBytes, replaceArchiveFile, type TrackDocument } from '../../lib/track';
import * as graphStore from './graphStore';
import { carryArchiveMetadata } from '../../lib/archiveMetadata';
import * as library from '../../lib/gxMaterial';
import { listMaterialsIn, listObjectArchives } from '../../lib/gxMaterial/materialFixtures.testdata';
import { assignModelSlots, duplicateModelMaterial, findMaterialIndex, listModelSlots } from '../../lib/materialSlots';
import { instanceGraph, materialInstances, rememberInstances, resolveInstance, restoreInstances, usableLinks, writeInstances, type InstanceLink } from './instances';
import { setBlendMode } from './materialSimple';
import { applyLook, flatParameters, type MaterialContext } from './looks';
import { samplePreviewFrame } from './MaterialPreview';

function parent(id: string): MaterialContext {
  const doc = library.createDefaultMaterialDoc('Paint');
  const animations = library.createEmptyMaterialAnimDoc();
  const result = applyLook(library, { doc, graph: null, animations, textures: [] }, library.SHADER_GRAPH_PRESETS.find(p => p.id === id)!);
  if (!result.ok) throw new Error(result.reason);
  return { doc: result.edit.doc, graph: result.edit.graph!, animations: result.edit.animations ?? animations, textures: [] };
}

function linkFor(ctx: MaterialContext): InstanceLink {
  return { model: 'model', parent: ctx.doc.name, child: 'Variant', graph: ctx.graph!, overrides: {} };
}

describe('linked material instances', () => {
  const box = parseU8(new Uint8Array(readFileSync('public/data/MarioKartWii/Race/Course/ExtractedAssets.u8')))
    .find(file => file.path.toLowerCase().endsWith('/itembox.brres'))!.data!;
  const modelName = 'itembox', archivePath = './course_model.brres';
  const [first, second] = listModelSlots(box, modelName);

  it('carries links through bulk edits and a geometry export before any inspector opens', async () => {
    const records = new Map<string, unknown>();
    const store = {
      get: (key: string) => records.get(key),
      put: (value: unknown, key: string) => { records.set(key, structuredClone(value)); return key; },
    } as unknown as IDBObjectStore;
    vi.stubGlobal('crypto', webcrypto);
    vi.stubGlobal('indexedDB', {});
    const spy = vi.spyOn(graphStore, 'withStore').mockImplementation(async (_mode, action) => action(store) as never);
    try {
      const copy = duplicateModelMaterial(box, modelName, second.materialName);
      const link = { ...linkFor(parent('grass')), model: modelName, parent: second.materialName, child: copy.materialName };
      await rememberInstances(copy.bytes, [link]);
      const original: TrackDocument = {
        fileName: 'linked.szs', compressed: false, warnings: [], brresSummaries: {}, brresFiles: [archivePath],
        archiveEntries: [{ type: 'directory', path: '.' }, { type: 'file', path: archivePath, data: copy.bytes }],
      };
      const reopened = await loadTrackBytes(exportTrack(original), 'linked.szs', { brresSummaryLimit: 0 });
      const loaded = findTrackArchiveEntry(reopened, archivePath)!.data!;
      expect(materialInstances(loaded)).toEqual([]);
      const bulk = assignModelSlots(loaded, modelName, [first.drawOpIndex], findMaterialIndex(loaded, modelName, copy.materialName));
      const changed = replaceArchiveFile(reopened, archivePath, bulk.bytes);
      const transform = createIdentityMeshTransform();
      transform.translation.y = 5;
      changed.meshEdits = [{
        target: { ...second, archivePath, modelName, granularity: 'shape', componentIndex: null },
        transform, visible: true, deleted: false,
      }];
      const saved = await loadTrackBytes(exportTrack(changed), 'edited.szs', { brresSummaryLimit: 0 });
      const baked = findTrackArchiveEntry(saved, archivePath)!.data!;
      expect(baked).not.toEqual(bulk.bytes);
      await restoreInstances(baked);
      expect(materialInstances(baked)).toEqual([link]);
      expect(materialInstances(bulk.bytes)).toEqual([link]);
      expect(materialInstances(loaded)).toEqual([link]);
    } finally {
      spy.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('combines the parent and child pass changes before publishing the archive', () => {
    const copy = duplicateModelMaterial(box, modelName, first.materialName);
    const bytes = assignModelSlots(copy.bytes, modelName, [second.drawOpIndex], findMaterialIndex(copy.bytes, modelName, copy.materialName)).bytes;
    const link = { ...linkFor(parent('glass')), model: modelName, parent: first.materialName, child: copy.materialName };
    rememberInstances(bytes, [link]);
    const ref = { archivePath, modelName, materialName: first.materialName };
    const doc = setBlendMode(library.decodeMaterial(bytes, modelName, first.materialName), 'translucent');
    const base = library.applyMaterial(bytes, modelName, first.materialName, doc);
    expect(base.indexMap).toEqual([2, 0, 1]);
    const family = writeInstances(library, bytes, base.brres, ref, doc, null, undefined, undefined, base.indexMap);
    expect(family.indexMap).toEqual([1, 2, 0]);
    const after = listModelSlots(family.brres, modelName);
    expect(after[1].materialName).toBe(first.materialName);
    expect(after[2].materialName).toBe(copy.materialName);
    expect(after.every(slot => slot.pass === 'translucent')).toBe(true);
  });

  it('retains overridden tint and inherits parent texture and opacity without changing the source', () => {
    const ctx = parent('glass');
    const link = linkFor(ctx);
    const tint = { r: .1, g: .8, b: .5, a: 1 };
    link.overrides.Tint = { kind: 'colour', color: tint };
    const first = resolveInstance(library, ctx, link);
    expect(first.doc.name).toBe(link.child);
    expect(first.doc.konstColors[0].g).toBeCloseTo(.8);
    expect(ctx.doc.konstColors[0].g).not.toEqual(.8);
    const next = parent('glass');
    next.doc.samplers[0].texture = 'changed';
    const second = resolveInstance(library, next, first.link);
    expect(second.doc.samplers[0].texture).toBe('changed');
    expect(second.doc.konstColors[0].g).toBeCloseTo(.8);
    expect(second.doc.konstColors[0].a).toBe(next.doc.konstColors[0].a);
    const reset = resolveInstance(library, next, { ...second.link, overrides: {} });
    expect(reset.doc.konstColors).toEqual(next.doc.konstColors);
  });

  it('bakes graph parameters separately and removes overrides for parameters that disappeared', () => {
    const ctx = parent('sign');
    const link = linkFor(ctx);
    link.overrides.Speed = { kind: 'vector2', x: .25, y: 0 };
    const child = resolveInstance(library, ctx, link);
    expect(child.animations?.texSrt[0]).not.toEqual(ctx.animations?.texSrt[0]);
    expect(flatParameters(child).find(param => param.name === 'Speed')?.value).toEqual(link.overrides.Speed);
    expect(resolveInstance(library, parent('grass'), child.link).link.overrides).toEqual({});
    const frame = samplePreviewFrame(library, child.doc, child.animations, 60);
    expect(Math.abs(frame.texSrts[0].translateS)).toBeCloseTo(.25);
  });

  it('exposes texture parameters on unnamed retail graphs', () => {
    const ctx = parent('glass');
    const graph = instanceGraph({ ...ctx.graph!, nodes: ctx.graph!.nodes.map(node => ({ ...node, parameter: undefined, extraParameters: undefined })) });
    expect(flatParameters({ graph, doc: ctx.doc }).some(param => param.kind === 'texture')).toBe(true);
  });

  it('keeps link revisions separate on undo and unrelated archive edits', () => {
    const bytes = new Uint8Array([5]);
    const other = new Uint8Array([6]);
    const modified = new Uint8Array([7]);
    const link = linkFor(parent('grass'));
    rememberInstances(bytes, [link]);
    carryArchiveMetadata(bytes, other);
    rememberInstances(modified, [{ ...link, child: 'Renamed' }]);
    carryArchiveMetadata(other, modified);
    expect(materialInstances(other)[0].child).toBe('Variant');
    expect(materialInstances(modified)[0].child).toBe('Renamed');
    expect(materialInstances(bytes)[0].child).toBe('Variant');
  });

  it('ignores malformed browser records, duplicate parents and cycles on reload', () => {
    const link = linkFor(parent('grass'));
    expect(usableLinks({})).toEqual([]);
    expect(usableLinks([null, { ...link, graph: { version: 1 } }, { ...link, parent: link.child }, link])).toEqual([link]);
    expect(usableLinks([link, { ...link, parent: 'other' }])).toEqual([]);
    expect(usableLinks([link, { ...link, child: link.parent, parent: link.child }])).toEqual([]);
    expect(usableLinks([link, { ...link, model: 'alternative model' }])).toHaveLength(2);
  });

  const fixture = listObjectArchives(3).flatMap(listMaterialsIn).find(item => {
    try { return library.decodeMaterial(item.data, item.modelName, item.materialName).samplers.length > 0; }
    catch { return false; }
  });
  it.skipIf(!fixture)('writes the parent and its instance to a real Wii archive as independently readable materials', () => {
    const { data, modelName, materialName, label: archivePath } = fixture!;
    const copy = duplicateModelMaterial(data, modelName, materialName);
    const ref = { modelName, materialName, archivePath };
    const ctx = parent('glass');
    const original = library.decodeMaterial(data, modelName, materialName);
    const doc = { ...ctx.doc, name: materialName, samplers: [original.samplers[0]] };
    const link = { ...linkFor(ctx), model: modelName, parent: materialName, child: copy.materialName };
    link.overrides.Tint = { kind: 'colour', color: { r: .1, g: .4, b: .9, a: 1 } };
    rememberInstances(copy.bytes, [link]);
    const base = library.applyMaterial(copy.bytes, modelName, materialName, doc);
    const result = writeInstances(library, copy.bytes, base.brres, ref, doc, ctx.animations, ctx.graph!);
    expect(library.decodeMaterial(result.brres, modelName, copy.materialName).konstColors[0].b).toBeCloseTo(.9);
    expect(library.decodeMaterial(result.brres, modelName, materialName).konstColors[0].b).toBeCloseTo(doc.konstColors[0].b);
    expect(result.writes).toHaveLength(1);
  });
});
