// Material slots on real archives: the item box model that ships with the editor (so CI runs
// these) and, when this machine has track folders, a real course model.
//
// What matters: a swap inside one pass changes exactly two bytes; a swap across passes moves the
// draw op like `applyMaterial` does and leaves an archive the viewport's own parser reads back
// with the new material on the moved draw call; and the track helpers keep Model-mode edits
// pointing at the same draw calls.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseU8 } from './u8';
import { listCourseModels, parseWithNoclip } from './brres/brresFixtures.testdata';
import { bakeCourseModel } from './brres/bakeCourseModel';
import { collectAffectedVertices, computeJointMatrices, readShapeGeometryCache } from './brres/meshBake';
import { BRRES_MODELS_GROUP, findSubFile, makeSubFileNameReader, readBrresRaw, writeBrres, type BrresSubFileRaw } from './brres/brresRaw';
import { readResDic, writeResDic } from './brres/resDic';
import { deriveStringRefs } from './gxMaterial/materialAnimRaw';
import { Mdl0Editor } from './brres/mdl0Raw';
import { applyMaterial, decodeMaterial } from './gxMaterial/archive';
import { createPassThroughStage } from './gxMaterial/defaults';
import { decodeMaterialAnimations } from './gxMaterial/materialAnim';
import { dropMaterialOnSurface } from './surfaceDrop';
import { MATERIAL_FIELDS as MAT, MAT_LAYER_SIZE } from './gxMaterial/materialCodec';
import {
  assignModelSlots,
  duplicateModelMaterial,
  findMaterialIndex,
  listArchiveMaterialsBrief,
  listModelNames,
  listModelSlots,
  setDrawOpMaterial,
  setDrawOpMaterialDetailed,
  writeModel,
  MaterialSlotError,
} from './materialSlots';
import {
  assignDrawOpMaterial,
  bakeMeshEdits,
  ensureTrackLocalArchive,
  exportTrack,
  findTrackArchiveEntry,
  getExportArchiveEntries,
  loadTrackBytes,
  resolveArchiveBytes,
  type TrackDocument,
} from './track';
import { createIdentityMeshTransform, type MeshEdit } from './brresEditor';
import type { CommonResourceArchive } from './objflow';

const EXTRACTED_ASSETS = 'public/data/MarioKartWii/Race/Course/ExtractedAssets.u8';
const extracted = parseU8(new Uint8Array(readFileSync(EXTRACTED_ASSETS)));
const itembox = extracted.find((entry) => entry.path.toLowerCase().endsWith('/itembox.brres'))!.data!;
const courseModels = listCourseModels(2);

function differingBytes(a: Uint8Array, b: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) out.push(i);
  return out;
}

// Fixed binary layout, independent of the user-data reader. Each block occupies 0xa0 bytes.
function writeUserBlock(file: BrresSubFileRaw, start: number) {
  const view = new DataView(file.data.buffer, file.data.byteOffset, file.data.length);
  const table = start + 4;
  const entries = ['count', 'scale', 'label'].map((name, i) => {
    const item = start + 0x4c + 0x1c * i;
    view.setUint32(item, i === 2 ? 0x18 : 0x1c);
    view.setUint32(item + 8, 1);
    view.setUint32(item + 0x0c, i);
    view.setUint32(item + 0x14, i);
    file.stringRefs!.push({ offset: table + 0x20 + i * 0x10, base: table, value: name });
    file.stringRefs!.push({ offset: item + 0x10, base: item, value: name });
    if (i === 2) file.stringRefs!.push({ offset: item + 4, base: item, value: 'blue' });
    else {
      view.setUint32(item + 4, 0x18);
      if (i === 0) view.setInt32(item + 0x18, -42);
      else view.setFloat32(item + 0x18, 0.75);
    }
    return { name, nameOffset: 0, dataOffset: item };
  });
  view.setUint32(start, 0x9c);
  writeResDic(file.data, table, entries);
}

function extendedBox(): Uint8Array {
  const raw = readBrresRaw(itembox);
  for (const file of raw.layout) file.stringRefs = deriveStringRefs(raw, file);
  const file = findSubFile(raw, BRRES_MODELS_GROUP, 'itembox')!;
  const editor = new Mdl0Editor(file.data, makeSubFileNameReader(raw, file));
  const { offset, size } = editor.listMaterials()[0];
  const input = new DataView(file.data.buffer, file.data.byteOffset, file.data.length);
  const dl = input.getUint32(offset + MAT.dlOffset);
  const tev = offset + input.getUint32(offset + MAT.tevOffset);
  const layer = input.getUint32(offset + MAT.layerOffset);
  // Move mat_boxin and its shader, adding fur and user data before its display list.
  const mat = file.data.length + offset % 32;
  const shader = mat + size + 0xc0;
  const palette = shader + 0x200;
  const link = palette + 0x28;
  const user = palette + 0x40;
  const out = new Uint8Array(user + 0xa0);
  out.set(file.data);
  out.set(file.data.subarray(offset, offset + dl), mat);
  out.set(file.data.subarray(offset + dl, offset + size), mat + dl + 0xc0);
  out.set(file.data.subarray(tev, tev + 0x200), shader);
  file.data = out;
  const view = new DataView(out.buffer);
  view.setUint32(mat, size + 0xc0);
  view.setInt32(mat + 4, -mat);
  view.setUint32(mat + MAT.tevOffset, shader - mat);
  view.setInt32(shader + 4, -shader);
  view.setUint32(mat + MAT.dlOffset, dl + 0xc0);
  view.setUint32(mat + MAT.furOffset, dl);
  view.setUint32(mat + dl, 0x14);
  view.setUint32(mat + dl + 4, 6);
  view.setUint32(mat + dl + 8, 1);
  view.setFloat32(mat + dl + 12, 0.5);
  view.setFloat32(mat + dl + 16, 1.25);
  view.setUint32(mat + MAT.userDataOffset, dl + 0x20);
  for (const ref of file.stringRefs!) {
    if (ref.offset < offset || ref.offset >= offset + size) continue;
    ref.offset += mat - offset;
    ref.base = ref.base! + mat - offset;
  }
  for (const [kind, at] of [['material', mat], ['tev', shader]] as const) {
    const table = editor.getDic(kind)!.tableOffset;
    view.setInt32(table + 0x24, at - table);
  }
  const texture = editor.getDic('texture')!.entries.find(({ offset: at }) => at + view.getInt32(at + 4) === offset)!;
  for (const block of [texture.offset, link]) {
    view.setUint32(block, 1);
    view.setInt32(block + 4, mat - block);
    view.setInt32(block + 8, mat + layer - block);
  }
  view.setUint32(0x40, palette);
  writeResDic(out, palette, [{ name: 'boxPalette', nameOffset: 0, dataOffset: link }]);
  file.stringRefs!.push({ offset: palette + 0x20, base: palette, value: 'boxPalette' });
  file.stringRefs!.push({ offset: mat + layer + 4, base: mat + layer, value: 'boxPalette' });
  writeUserBlock(file, mat + dl + 0x20);
  view.setUint32(0x44, user);
  writeUserBlock(file, user);
  const animation = raw.layout.find((entry) => entry.magic === 'SRT0')!;
  const data = new Uint8Array(animation.data.length + 0xa0);
  data.set(animation.data);
  new DataView(data.buffer).setUint32(0x14, animation.data.length);
  animation.data = data;
  writeUserBlock(animation, data.length - 0xa0);
  return writeBrres(raw);
}

function fakeCommon(): CommonResourceArchive {
  const entry = { path: 'Extracted/itembox.brres', type: 'file' as const, data: itembox };
  return {
    objFlow: { entries: [{ objectId: 0x65, name: 'itembox', resources: 'itembox' }], byId: new Map([[0x65, { objectId: 0x65, name: 'itembox', resources: 'itembox' }]]) },
    resourceEntries: [entry],
    byBaseName: new Map([['itembox.brres', entry]]),
  };
}

function fakeTrack(courseModel: Uint8Array): TrackDocument {
  return {
    fileName: 'test.szs',
    compressed: false,
    archiveEntries: [
      { path: '.', type: 'directory' },
      { path: './course_model.brres', type: 'file', data: courseModel },
    ],
    brresFiles: ['./course_model.brres'],
    brresSummaries: {},
    warnings: [],
    kmp: { entities: [{ id: 'GOBJ-0', section: 'GOBJ', index: 0, position: { x: 0, y: 0, z: 0 }, objectId: 0x65 }] } as unknown as TrackDocument['kmp'],
  };
}

describe('listModelSlots', () => {
  it('lists the item box draw calls in [opaque, translucent] order', () => {
    expect(listModelNames(itembox)).toContain('itembox');
    const slots = listModelSlots(itembox, 'itembox');
    expect(slots.map((slot) => [slot.drawOpIndex, slot.materialName, slot.pass])).toEqual([
      [0, 'mat_boxin', 'opaque'],
      [1, 'mat_question', 'opaque'],
      [2, 'mat_boxout', 'translucent'],
    ]);
    expect(slots[2].translucent).toBe(true);
    expect(slots.every((slot) => slot.shapeName.length > 0)).toBe(true);
  });

  it('agrees with the viewport parser on every course model draw call', async () => {
    for (const fixture of courseModels) {
      const [model] = (await parseWithNoclip(fixture.data)).mdl0;
      const ops = [...model.sceneGraph.drawOpaOps, ...model.sceneGraph.drawXluOps];
      const slots = listModelSlots(fixture.data, model.name);
      expect(slots.length).toBe(ops.length);
      slots.forEach((slot, i) => {
        expect(slot.materialIndex).toBe(ops[i].matId);
        expect(slot.shapeIndex).toBe(ops[i].shpId);
        expect(slot.materialName).toBe(model.materials[ops[i].matId].name);
      });
    }
  });
});

describe('listArchiveMaterialsBrief', () => {
  it('lists every material of every model with its textures', () => {
    const brief = listArchiveMaterialsBrief(itembox);
    const models = new Set(brief.map((material) => material.modelName));
    expect(models).toEqual(new Set(listModelNames(itembox)));
    const boxout = brief.find((material) => material.modelName === 'itembox' && material.materialName === 'mat_boxout')!;
    expect(boxout.translucent).toBe(true);
    expect(boxout.textureNames.length).toBeGreaterThan(0);
    expect(boxout.textureNames.every((name) => name.length > 0)).toBe(true);
  });

  it('is cheap enough for a whole course model', () => {
    for (const fixture of courseModels) {
      const started = performance.now();
      const brief = listArchiveMaterialsBrief(fixture.data);
      expect(brief.length).toBeGreaterThan(0);
      expect(performance.now() - started).toBeLessThan(500);
    }
  });
});

describe('duplicateModelMaterial', () => {
  function modelData(bytes: Uint8Array, name = 'itembox') {
    const raw = readBrresRaw(bytes);
    const model = findSubFile(raw, BRRES_MODELS_GROUP, name)!;
    const editor = new Mdl0Editor(model.data, makeSubFileNameReader(raw, model));
    const view = new DataView(bytes.buffer, bytes.byteOffset + model.sourceOffset, model.data.length);
    return { editor, view };
  }

  it.each([8, 9])('duplicates and independently edits a v%i material with local strings', async (version) => {
    const tree = extracted.find((entry) => entry.path.toLowerCase().endsWith('/castle_tree1.brres'))!.data!.slice();
    const model = 'castle_tree1';
    const { editor, view } = modelData(tree, model);
    expect(editor.version).toBe(8);
    view.setUint32(8, version);
    const source = decodeMaterial(tree, model, editor.listMaterials()[0].name);
    const copy = duplicateModelMaterial(tree, model, source.name);
    const doc = decodeMaterial(copy.bytes, model, copy.materialName);
    expect(doc).toEqual({ ...source, name: copy.materialName });
    doc.samplers[0].lodBias += 0.25;
    const edited = applyMaterial(copy.bytes, model, doc.name, doc).brres;
    expect(decodeMaterial(edited, model, source.name)).toEqual(source);
    expect(decodeMaterial(edited, model, doc.name).samplers).toEqual(doc.samplers);
    expect(modelData(edited, model).editor.version).toBe(version);
    expect(listModelSlots(edited, model)).toEqual(listModelSlots(tree, model));
    const before = readBrresRaw(tree), after = readBrresRaw(edited);
    expect(after.layout.map((file) => file.sourceOffset % 32)).toEqual(before.layout.map((file) => file.sourceOffset % 32));
    const parsed = await parseWithNoclip(edited);
    expect(parsed.mdl0[0].materials.map((mat: { name: string }) => mat.name)).toEqual([source.name, copy.materialName]);
  });

  it('handles the v10 model header without a model user-data field', async () => {
    const bytes = itembox.slice();
    const { view } = modelData(bytes);
    const model = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    view.setUint32(8, 10);
    const matrixTable = view.getUint32(0x4c + 0x24);
    model.copyWithin(0x44, 0x48, 0x4c + matrixTable);
    view.setUint32(0x48 + 0x24, matrixTable + 4);
    const copy = duplicateModelMaterial(bytes, 'itembox', 'mat_boxin');
    expect(modelData(copy.bytes).editor.version).toBe(10);
    expect(decodeMaterial(copy.bytes, 'itembox', copy.materialName)).toEqual({
      ...decodeMaterial(itembox, 'itembox', 'mat_boxin'), name: copy.materialName,
    });
    const parsed = (await parseWithNoclip(copy.bytes)).mdl0.find((m) => m.name === 'itembox');
    expect(parsed.materials.at(-1).name).toBe(copy.materialName);
  });

  it('keeps the original and every draw call intact, and links every copied sampler to its existing texture', async () => {
    const original = itembox.slice();
    const source = decodeMaterial(itembox, 'itembox', 'mat_boxout');
    const { bytes, materialName } = duplicateModelMaterial(itembox, 'itembox', source.name);
    expect(differingBytes(itembox, original)).toEqual([]);
    expect(materialName).toBe('mat_boxout Copy');
    expect(decodeMaterial(bytes, 'itembox', materialName)).toEqual({ ...source, name: materialName });
    expect(listArchiveMaterialsBrief(bytes).filter((entry) => entry.materialName !== materialName)).toEqual(listArchiveMaterialsBrief(itembox));
    for (const model of listModelNames(itembox)) expect(listModelSlots(bytes, model)).toEqual(listModelSlots(itembox, model));

    const { editor, view } = modelData(bytes);
    const materials = editor.listMaterials();
    const copy = materials.at(-1)!;
    expect(copy.name).toBe(materialName);
    expect(view.getUint32(copy.offset + MAT.index)).toBe(copy.index);
    expect(source.samplers).toHaveLength(4);
    for (const material of [materials.find((m) => m.name === source.name)!, copy]) {
      source.samplers.forEach((sampler, i) => {
        const block = editor.getDic('texture')!.entries.find((entry) => entry.name === sampler.texture)!.offset;
        const links = Array.from({ length: view.getUint32(block) }, (_, j) => [
          block + view.getInt32(block + 4 + j * 8),
          block + view.getInt32(block + 8 + j * 8),
        ]);
        expect(links).toContainEqual([material.offset, material.offset + view.getUint32(material.offset + MAT.layerOffset) + i * MAT_LAYER_SIZE]);
      });
    }

    const assigned = setDrawOpMaterial(bytes, 'itembox', 2, copy.index);
    const parsed = await parseWithNoclip(assigned);
    const model = parsed.mdl0.find((m) => m.name === 'itembox');
    expect(model.sceneGraph.drawXluOps[0].matId).toBe(copy.index);
    expect(model.materials[copy.index].samplers).toEqual(model.materials[1].samplers);
    expect(parsed.tex0.map((tex) => tex.name)).toEqual((await parseWithNoclip(itembox)).tex0.map((tex) => tex.name));
  });

  it('preserves display-list alignment and animations, and edits the new TEV independently', async () => {
    const source = decodeMaterial(itembox, 'itembox', 'mat_boxin');
    const animations = decodeMaterialAnimations(itembox, 'itembox', source.name);
    expect(animations.texSrt.some(Boolean)).toBe(true);
    const { bytes, materialName } = duplicateModelMaterial(itembox, 'itembox', source.name);
    const { editor, view } = modelData(bytes);
    const copy = editor.listMaterials().at(-1)!;
    expect((copy.offset + view.getUint32(copy.offset + MAT.dlOffset)) % 32).toBe(0);
    const shader = copy.offset + view.getUint32(copy.offset + MAT.tevOffset);
    const shaders = editor.getDic('tev')!.entries;
    expect(shaders.at(-1)).toEqual({ name: materialName, offset: shader });
    expect(shaders.slice(0, -1).some((entry) => entry.offset === shader)).toBe(false);
    expect(view.getInt32(shader + 4)).toBe(-shader);
    expect(view.getUint32(shader + 8)).toBe(shaders.length - 1);
    for (const name of [source.name, materialName]) expect(decodeMaterialAnimations(bytes, 'itembox', name)).toEqual(animations);

    const edited = decodeMaterial(bytes, 'itembox', materialName);
    edited.tevStages.push(createPassThroughStage());
    edited.samplers[0].lodBias += 0.25;
    const result = applyMaterial(bytes, 'itembox', materialName, edited, { sharedShader: 'shared' });
    expect(result.affectedMaterials).toEqual([materialName]);
    expect(decodeMaterial(result.brres, 'itembox', source.name)).toEqual(source);
    const parsed = (await parseWithNoclip(result.brres)).mdl0.find((m) => m.name === 'itembox');
    expect(parsed.materials[copy.index].gxMaterial.tevStages).toHaveLength(source.tevStages.length + 1);
    expect(decodeMaterial(result.brres, 'itembox', materialName).samplers).toEqual(edited.samplers);
  });

  it('makes distinct names on repeated copies of an untextured material', async () => {
    const first = duplicateModelMaterial(itembox, 'itembox-shadow', 'mat_shadow');
    const second = duplicateModelMaterial(first.bytes, 'itembox-shadow', first.materialName);
    expect(second.materialName).toBe('mat_shadow Copy 2');
    const shadow = (await parseWithNoclip(second.bytes)).mdl0.find((m) => m.name === 'itembox-shadow');
    expect(shadow.materials.map((m: { name: string }) => m.name)).toEqual(['mat_shadow', first.materialName, second.materialName]);
  });

  it('uses the material pointer when several materials share a shader', () => {
    const shared = itembox.slice();
    const { editor, view } = modelData(shared);
    const [first, , other] = editor.listMaterials();
    const shader = first.offset + view.getUint32(first.offset + MAT.tevOffset);
    view.setUint32(other.offset + MAT.tevOffset, shader - other.offset);
    const result = duplicateModelMaterial(shared, 'itembox', other.name);
    const after = modelData(result.bytes);
    const offsets = after.editor.listMaterials().map((entry) => entry.offset + after.view.getUint32(entry.offset + MAT.tevOffset));
    expect(offsets[0]).toBe(offsets[2]);
    expect(offsets[3]).not.toBe(offsets[2]);
    expect(decodeMaterial(result.bytes, 'itembox', result.materialName)).toEqual({
      ...decodeMaterial(shared, 'itembox', other.name), name: result.materialName,
    });
  });

  it('keeps fur, palette links and typed user data independent across copies and sampler edits', async () => {
    const original = extendedBox();
    const source = decodeMaterial(original, 'itembox', 'mat_boxin');
    expect(source.samplers[0].palette).toBe('boxPalette');
    const first = duplicateModelMaterial(original, 'itembox', source.name);
    const second = duplicateModelMaterial(first.bytes, 'itembox', first.materialName);
    const doc = decodeMaterial(second.bytes, 'itembox', second.materialName);
    expect(doc).toEqual({ ...source, name: second.materialName });
    doc.samplers.push({ ...doc.samplers[0], lodBias: 0.25 });
    doc.texSrts.push({ ...doc.texSrts[0] });
    const edited = applyMaterial(second.bytes, 'itembox', doc.name, doc).brres;
    expect(decodeMaterial(edited, 'itembox', source.name)).toEqual(source);
    expect(decodeMaterial(edited, 'itembox', first.materialName)).toEqual({ ...source, name: first.materialName });
    expect(decodeMaterial(edited, 'itembox', doc.name).samplers).toEqual(doc.samplers);

    const raw = readBrresRaw(edited);
    function checkUser(file: BrresSubFileRaw, start: number) {
      const read = makeSubFileNameReader(raw, file);
      const view = new DataView(file.data.buffer, file.data.byteOffset, file.data.length);
      const entries = readResDic(file.data, start + 4, read)!.entries;
      expect(entries.map((entry) => entry.name)).toEqual(['count', 'scale', 'label']);
      for (const { name, dataOffset: item } of entries) expect(read(item + view.getInt32(item + 0x10))).toBe(name);
      expect(view.getInt32(entries[0].dataOffset + 0x18)).toBe(-42);
      expect(view.getFloat32(entries[1].dataOffset + 0x18)).toBe(0.75);
      const label = entries[2].dataOffset;
      expect(read(label + view.getInt32(label + 4))).toBe('blue');
    }
    const { editor, view } = modelData(edited);
    const model = findSubFile(raw, BRRES_MODELS_GROUP, 'itembox')!;
    checkUser(model, view.getUint32(0x44));
    const animation = raw.layout.find((file) => file.magic === 'SRT0')!;
    checkUser(animation, new DataView(animation.data.buffer, animation.data.byteOffset).getUint32(0x14));
    const palette = editor.getDic('palette')!.entries[0];
    expect(palette.name).toBe('boxPalette');
    const block = palette.offset;
    const links = Array.from({ length: view.getUint32(block) }, (_, i) => [
      block + view.getInt32(block + 4 + 8 * i), block + view.getInt32(block + 8 + 8 * i),
    ]);
    expect(links).toHaveLength(4);
    const furOffsets = new Set<number>();
    for (const name of [source.name, first.materialName, doc.name]) {
      const { offset, size } = editor.listMaterials().find((entry) => entry.name === name)!;
      const fur = offset + view.getUint32(offset + MAT.furOffset);
      const user = offset + view.getUint32(offset + MAT.userDataOffset);
      expect(fur).toBeGreaterThan(offset);
      expect(user + 0x9c).toBeLessThanOrEqual(offset + size);
      expect(view.getUint32(fur + 4)).toBe(6);
      expect(view.getFloat32(fur + 16)).toBe(1.25);
      furOffsets.add(fur);
      checkUser(model, user);
      for (let i = 0; i < view.getUint32(offset + MAT.numLayers); i++) {
        expect(links).toContainEqual([offset, offset + view.getUint32(offset + MAT.layerOffset) + i * MAT_LAYER_SIZE]);
      }
      expect(decodeMaterialAnimations(edited, 'itembox', name)).toEqual(decodeMaterialAnimations(original, 'itembox', source.name));
    }
    expect(furOffsets.size).toBe(3);
    expect((await parseWithNoclip(edited)).mdl0.find((m) => m.name === 'itembox').materials.at(-1).name).toBe(doc.name);
  });

  it('rejects broken optional blocks and link targets without changing the source', () => {
    const fixture = extendedBox();
    const { editor, view } = modelData(fixture);
    const mat = editor.listMaterials()[0].offset;
    const user = mat + view.getUint32(mat + MAT.userDataOffset);
    const link = editor.getDic('palette')!.entries[0].offset;
    for (const [at, value] of [
      [8, 12], [mat + MAT.furOffset, 4], [mat + MAT.furOffset, user - mat], [mat + MAT.furOffset, view.getUint32(mat) - 4],
      [mat + view.getUint32(mat + MAT.layerOffset) + 4, 1], [user, 0xffff], [user + 8, 0xffff],
      [user + 0x4c + 8, 200], [user + 0x4c + 12, 9], [user + 0x84 + 4, 0x7fffffff],
      [link, 0xffff], [link + 4, 0], [link + 8, 4],
    ]) {
      const bad = fixture.slice();
      modelData(bad).view.setUint32(at, value);
      const snapshot = bad.slice();
      expect(() => duplicateModelMaterial(bad, 'itembox', 'mat_boxin')).toThrow(MaterialSlotError);
      expect(differingBytes(bad, snapshot)).toEqual([]);
    }
  });

  it('rejects unknown resources and malformed or unsupported blocks', () => {
    expect(() => duplicateModelMaterial(itembox, 'missing', 'mat_boxin')).toThrow(MaterialSlotError);
    expect(() => duplicateModelMaterial(itembox, 'itembox', 'missing')).toThrow(MaterialSlotError);
    for (const [field, value] of [[MAT.tevOffset, 0], [MAT.numLayers, 9], [MAT.layerOffset, 1], [MAT.userDataOffset, 1], [MAT.size, 4]]) {
      const bad = itembox.slice();
      const { editor, view } = modelData(bad);
      view.setUint32(editor.listMaterials()[0].offset + field, value);
      expect(() => duplicateModelMaterial(bad, 'itembox', 'mat_boxin')).toThrow(MaterialSlotError);
    }
  });
});

describe('setDrawOpMaterial', () => {
  it('moves a batch once and remaps every surface when the source pass empties', async () => {
    const boxout = findMaterialIndex(itembox, 'itembox', 'mat_boxout');
    const result = assignModelSlots(itembox, 'itembox', [1, 0, 0], boxout);
    expect(result.indexMap).toEqual([1, 2, 0]);
    expect(result.drawOpIndex).toBe(2);
    const after = listModelSlots(result.bytes, 'itembox');
    expect(after.map(slot => slot.materialIndex)).toEqual([boxout, boxout, boxout]);
    const model = (await parseWithNoclip(result.bytes)).mdl0.find((m: { name: string }) => m.name === 'itembox');
    expect(model.sceneGraph.drawOpaOps).toHaveLength(0);
    expect(model.sceneGraph.drawXluOps).toHaveLength(3);
    expect(() => assignModelSlots(itembox, 'itembox', [0, 3], boxout)).toThrow(MaterialSlotError);
  });

  it('changes exactly the op material bytes when the pass stays the same', async () => {
    const question = findMaterialIndex(itembox, 'itembox', 'mat_question');
    const result = setDrawOpMaterialDetailed(itembox, 'itembox', 0, question);
    expect(result).toMatchObject({ changed: true, moved: false, drawOpIndex: 0 });
    expect(result.bytes.length).toBe(itembox.length);
    const diff = differingBytes(itembox, result.bytes);
    expect(diff.length).toBeGreaterThan(0);
    expect(diff.length).toBeLessThanOrEqual(2);
    expect(listModelSlots(result.bytes, 'itembox')[0].materialName).toBe('mat_question');
    const model = (await parseWithNoclip(result.bytes)).mdl0.find((candidate: { name: string }) => candidate.name === 'itembox');
    expect(model.sceneGraph.drawOpaOps[0].matId).toBe(question);
  });

  it('returns the very same bytes for a no-op', () => {
    const current = listModelSlots(itembox, 'itembox')[1].materialIndex;
    const result = setDrawOpMaterialDetailed(itembox, 'itembox', 1, current);
    expect(result.changed).toBe(false);
    expect(result.bytes).toBe(itembox);
    expect(setDrawOpMaterial(itembox, 'itembox', 1, current)).toBe(itembox);
  });

  it('round-trips back to the original bytes', () => {
    const original = listModelSlots(itembox, 'itembox')[0].materialIndex;
    const question = findMaterialIndex(itembox, 'itembox', 'mat_question');
    const there = setDrawOpMaterial(itembox, 'itembox', 0, question);
    const back = setDrawOpMaterial(there, 'itembox', 0, original);
    expect(differingBytes(itembox, back)).toEqual([]);
  });

  it('moves the op to the translucent pass for a translucent material', async () => {
    const boxout = findMaterialIndex(itembox, 'itembox', 'mat_boxout');
    const before = listModelSlots(itembox, 'itembox');
    const result = setDrawOpMaterialDetailed(itembox, 'itembox', 0, boxout);
    expect(result).toMatchObject({ changed: true, moved: true, drawOpIndex: 2 });
    // The other two draw calls slide up by one.
    expect(result.indexMap).toEqual([2, 0, 1]);
    const after = listModelSlots(result.bytes, 'itembox');
    expect(after.map((slot) => [slot.shapeIndex, slot.materialName, slot.pass])).toEqual([
      [before[1].shapeIndex, 'mat_question', 'opaque'],
      [before[2].shapeIndex, 'mat_boxout', 'translucent'],
      [before[0].shapeIndex, 'mat_boxout', 'translucent'],
    ]);
    const parsed = await parseWithNoclip(result.bytes);
    // The other models of the archive keep their names although the string pool moved.
    expect(parsed.mdl0.map((candidate: { name: string }) => candidate.name).sort()).toEqual(listModelNames(itembox).sort());
    expect(parsed.tex0.length).toBe((await parseWithNoclip(itembox)).tex0.length);
    const model = parsed.mdl0.find((candidate: { name: string }) => candidate.name === 'itembox');
    expect(model.sceneGraph.drawOpaOps.length).toBe(1);
    expect(model.sceneGraph.drawXluOps.map((op: { matId: number }) => op.matId)).toEqual([boxout, boxout]);
  });

  it('moves a translucent op back to the opaque pass', () => {
    const boxin = findMaterialIndex(itembox, 'itembox', 'mat_boxin');
    const result = setDrawOpMaterialDetailed(itembox, 'itembox', 2, boxin);
    expect(result).toMatchObject({ moved: true, drawOpIndex: 2 });
    expect(result.indexMap).toEqual([0, 1, 2]);
    expect(listModelSlots(result.bytes, 'itembox').map((slot) => slot.pass)).toEqual(['opaque', 'opaque', 'opaque']);
  });

  it('swaps a course model draw call and leaves an archive the viewport reads', async () => {
    for (const fixture of courseModels) {
      const slots = listModelSlots(fixture.data, listModelNames(fixture.data)[0]);
      const modelName = listModelNames(fixture.data)[0];
      const brief = listArchiveMaterialsBrief(fixture.data).filter((material) => material.modelName === modelName);
      const slot = slots[0];
      const other = brief.find((material) => material.materialIndex !== slot.materialIndex && material.translucent === slot.translucent);
      if (!other) continue;
      const result = setDrawOpMaterialDetailed(fixture.data, modelName, 0, other.materialIndex);
      expect(result.moved).toBe(false);
      expect(differingBytes(fixture.data, result.bytes).length).toBeLessThanOrEqual(2);
      const model = (await parseWithNoclip(result.bytes)).mdl0[0];
      expect([...model.sceneGraph.drawOpaOps, ...model.sceneGraph.drawXluOps][0].matId).toBe(other.materialIndex);
    }
  });

  it('refuses a material the model does not have', () => {
    expect(() => setDrawOpMaterial(itembox, 'itembox', 0, 99)).toThrow(MaterialSlotError);
    expect(() => setDrawOpMaterial(itembox, 'itembox', 99, 0)).toThrow(MaterialSlotError);
    expect(() => setDrawOpMaterial(itembox, 'nope', 0, 0)).toThrow(MaterialSlotError);
  });
});

describe('track-local object models', () => {
  const course = courseModels[0]?.data ?? itembox;

  it('creates a missing translucent draw list and reports its index change', async () => {
    const raw = readBrresRaw(itembox);
    const file = findSubFile(raw, BRRES_MODELS_GROUP, 'itembox')!;
    const editor = new Mdl0Editor(file.data, makeSubFileNameReader(raw, file));
    editor.writeDic('byteCode', editor.getDic('byteCode')!.entries.filter(entry => entry.name !== 'DrawXlu'));
    const opaque = writeModel(raw, file, editor);
    const doc = decodeMaterial(opaque, 'itembox', 'mat_boxin');
    const moved = applyMaterial(opaque, 'itembox', doc.name, { ...doc, translucent: true });
    expect(moved.indexMap).toEqual([1, 0]);
    expect(listModelSlots(moved.brres, 'itembox')[1]).toMatchObject({ materialName: doc.name, pass: 'translucent' });
    await parseWithNoclip(moved.brres);
  });

  it('keeps transforms and duplicates on the second opaque draw after a translucent drop and export', async () => {
    const modelName = 'itembox', archivePath = './course_model.brres';
    const slots = listModelSlots(itembox, modelName);
    expect(slots.map(slot => slot.pass)).toEqual(['opaque', 'opaque', 'translucent']);
    const target = { archivePath, modelName, drawOpIndex: 1, shapeIndex: slots[1].shapeIndex, nodeId: slots[1].nodeId, granularity: 'shape' as const, componentIndex: null };
    const before = fakeTrack(itembox);
    before.archiveEntries.push({ type: 'file', path: './glass.brres', data: itembox });
    const transform = createIdentityMeshTransform();
    transform.translation.y = 5;
    before.meshEdits = [{ target, transform, visible: true, deleted: false }];
    before.importedMeshes = [{ id: 'copy', modelName, sourcePath: archivePath, sourceShape: target, visible: true, transform: createIdentityMeshTransform() }];
    const result = dropMaterialOnSurface({ applyMaterial, decodeMaterial }, before, null,
      { ...slots[0], archivePath, modelName }, { ...slots[2], archivePath: './glass.brres', modelName }, 'surface');
    expect(result.drawOpIndex).toBe(2);
    expect(result.track.meshEdits![0].target.drawOpIndex).toBe(0);
    expect(result.track.importedMeshes![0].sourceShape!.drawOpIndex).toBe(0);
    expect(listModelSlots(result.bytes, modelName)[0].shapeIndex).toBe(target.shapeIndex);
    const saved = await loadTrackBytes(exportTrack(result.track), 'glass.szs', { brresSummaryLimit: 0 });
    const baked = findTrackArchiveEntry(saved, archivePath)!.data!;
    const output = listModelSlots(baked, modelName);
    expect(output.map(slot => slot.materialName)).toEqual([slots[1].materialName, slots[1].materialName, slots[2].materialName, result.materialName]);
    expect(output[0].shapeIndex).toBe(target.shapeIndex);
    expect(output[1].shapeIndex).not.toBe(target.shapeIndex);
    expect(output[3].shapeIndex).toBe(slots[0].shapeIndex);
    const minY = (bytes: Uint8Array, shapeIndex: number) => {
      const raw = readBrresRaw(bytes);
      const file = findSubFile(raw, BRRES_MODELS_GROUP, modelName)!;
      const editor = new Mdl0Editor(file.data, makeSubFileNameReader(raw, file));
      const shape = editor.getShape(shapeIndex)!;
      const joints = computeJointMatrices(editor);
      const cache = readShapeGeometryCache(editor, shape, joints[shape.mtxIdx] ?? joints[0])!;
      return collectAffectedVertices(cache, null).min[1];
    };
    expect(minY(baked, output[0].shapeIndex) - minY(itembox, slots[1].shapeIndex)).toBeCloseTo(5, 0);
    expect(minY(baked, output[1].shapeIndex)).toBeCloseTo(minY(baked, output[0].shapeIndex), 0);
    expect(minY(baked, output[3].shapeIndex)).toBeCloseTo(minY(itembox, slots[0].shapeIndex), 0);
    await parseWithNoclip(baked);
    expect(before.meshEdits[0].target.drawOpIndex).toBe(1);
    expect(before.importedMeshes[0].sourceShape!.drawOpIndex).toBe(1);
    expect(listModelSlots(findTrackArchiveEntry(before, archivePath)!.data!, modelName)).toEqual(slots);
  });

  it('rejects stale shape references instead of moving or duplicating a different draw', () => {
    const modelName = 'itembox', archivePath = './course_model.brres';
    const target = { archivePath, modelName, drawOpIndex: 1, shapeIndex: 999, nodeId: 0, granularity: 'shape' as const, componentIndex: null };
    const transform = createIdentityMeshTransform();
    transform.translation.y = 5;
    const baked = bakeCourseModel(itembox, {
      edits: [{ target, transform, visible: true, deleted: false }],
      importedMeshes: [{ id: 'copy', modelName, sourcePath: archivePath, sourceShape: target, visible: true, transform }],
    });
    expect(baked.warnings.map(issue => issue.code)).toEqual(['model.edit-unmatched', 'model.duplicate-missing']);
    expect(baked.changed).toBe(false);
  });

  it('copies a Common model into the track once, next to the course model', () => {
    const track = fakeTrack(course);
    expect(resolveArchiveBytes(track, fakeCommon(), './itembox.brres')?.source).toBe('common');
    const first = ensureTrackLocalArchive(track, fakeCommon(), './itembox.brres');
    expect(first).toMatchObject({ copied: true, path: './itembox.brres' });
    expect(findTrackArchiveEntry(first.track, 'itembox.brres')?.data).toEqual(itembox);
    expect(first.track.brresFiles).toContain('./itembox.brres');
    expect(resolveArchiveBytes(first.track, fakeCommon(), './itembox.brres')?.source).toBe('track');
    const again = ensureTrackLocalArchive(first.track, fakeCommon(), './itembox.brres');
    expect(again.copied).toBe(false);
    expect(again.track).toBe(first.track);
  });

  it('exports the edited track copy instead of the Common one', () => {
    const common = fakeCommon();
    const question = findMaterialIndex(itembox, 'itembox', 'mat_question');
    const assigned = assignDrawOpMaterial(fakeTrack(course), common, { archivePath: './itembox.brres', modelName: 'itembox', drawOpIndex: 0, materialIndex: question });
    expect(assigned).toMatchObject({ changed: true, copied: true, moved: false });
    const exported = getExportArchiveEntries(assigned.track, common).filter((entry) => entry.path.toLowerCase().endsWith('itembox.brres'));
    expect(exported.length).toBe(1);
    expect(listModelSlots(exported[0].data!, 'itembox')[0].materialName).toBe('mat_question');
  });

  it('re-keys Model-mode edits when a draw call changes pass', () => {
    const boxout = findMaterialIndex(itembox, 'itembox', 'mat_boxout');
    const target = { archivePath: './itembox.brres', modelName: 'itembox', shapeIndex: 0, drawOpIndex: 1, componentIndex: null, nodeId: 0, granularity: 'shape' as const };
    const edit: MeshEdit = { target, transform: createIdentityMeshTransform(), visible: false, deleted: false };
    const track = { ...fakeTrack(course), meshEdits: [edit] };
    const assigned = assignDrawOpMaterial(track, fakeCommon(), { archivePath: 'itembox.brres', modelName: 'itembox', drawOpIndex: 0, materialIndex: boxout });
    expect(assigned.moved).toBe(true);
    expect(assigned.track.meshEdits?.[0].target.drawOpIndex).toBe(0);
  });
});

describe('placed-object mesh edits at export', () => {
  // Any archive works as the "course model" here; the item box ships with the editor.
  const course = courseModels[0]?.data ?? itembox;
  const modelName = listModelNames(course)[0];
  const placedEdit: MeshEdit = {
    target: { archivePath: './editor-imported/imported-0.brres', modelName, shapeIndex: 0, drawOpIndex: 0, componentIndex: null, nodeId: 0, granularity: 'shape' },
    transform: createIdentityMeshTransform(),
    visible: true,
    deleted: true,
  };

  it('does not delete the course draw call that shares the index', () => {
    const result = bakeCourseModel(course, { edits: [placedEdit], archivePath: './course_model.brres' });
    expect(result.changed).toBe(false);
    expect(result.data).toBe(course);
    expect(result.warnings.map((warning) => warning.code)).toContain('model.edit-other-archive');
  });

  it('still bakes the course model edits next to it', () => {
    const courseEdit: MeshEdit = { ...placedEdit, target: { ...placedEdit.target, archivePath: './course_model.brres', shapeIndex: listModelSlots(course, modelName)[0].shapeIndex } };
    const result = bakeCourseModel(course, { edits: [placedEdit, courseEdit], archivePath: 'course_model.brres' });
    expect(result.changed).toBe(true);
    expect(result.removedDrawOps).toBe(1);
  });

  it('is wired through the track export', () => {
    const track = { ...fakeTrack(course), meshEdits: [placedEdit] };
    const baked = bakeMeshEdits(track.archiveEntries, track);
    expect(baked.entries.find((entry) => entry.path === './course_model.brres')?.data).toBe(course);
  });
});
