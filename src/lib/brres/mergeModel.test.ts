import { describe, expect, it } from 'vitest';
import { createIdentityMeshTransform } from '../brresEditor';
import { openCourseModel } from './brresFixtures.testdata';
import { BRRES_MODELS_GROUP, writeBrres, type BrresStringRef } from './brresRaw';
import { mergeImportedModel } from './mergeModel';
import { writeResDic } from './resDic';
import { createStringPool } from './stringPool';

function pack(data: Uint8Array, stringRefs: BrresStringRef[]) {
  const file = { name: 'model', magic: 'MDL0', sourceOffset: -1, data, stringRefs };
  return writeBrres({
    version: 0, sourceFile: new Uint8Array(), pool: createStringPool(), poolSourceOffset: 0,
    groups: [{ name: BRRES_MODELS_GROUP, entries: [file] }], layout: [file], padBefore: new Map(),
  });
}

// Use fixed offsets independent of the editor. The material starts off alignment, with
// padding before its samplers, optional fur before the display list and user data after it.
function fixture(version: number, fur = false, furArray = false) {
  const data = new Uint8Array(furArray ? 0xbe0 : 0xb60);
  const view = new DataView(data.buffer);
  data.set(new TextEncoder().encode('MDL0'));
  view.setUint32(8, version);
  const modern = version >= 10;
  const refs: BrresStringRef[] = [{ offset: version === 11 ? 0x48 : modern ? 0x44 : 0x3c, value: 'model' }];
  function entry(table: number, name: string, dataOffset: number) {
    writeResDic(data, table, [{ name, nameOffset: 0, dataOffset }]);
    refs.push({ offset: table + 0x20, base: table, value: name });
  }
  const mat = 0x204;
  const shader = 0x900;
  const layer = mat + (modern ? 0x420 : 0x41c);
  view.setUint32(0x10, 0x90);
  view.setUint32(modern ? 0x30 : 0x28, 0xb8);
  view.setUint32(modern ? 0x34 : 0x2c, 0xe0);
  view.setUint32(modern ? 0x38 : 0x30, 0x108);
  view.setUint32(0x18, 0x130);
  entry(0x90, 'DrawOpa', 0x160);
  entry(0xb8, 'paint', mat);
  entry(0xe0, 'paint', shader);
  entry(0x108, 'mesh', 0x180);
  entry(0x130, 'positions', 0xb00);
  data.set([4, 0, 0, 0, 0, 0, 0, 7, 1], 0x160);
  view.setUint32(0x180, 0x80);
  data.fill(0xff, 0x180 + 0x4a, 0x180 + 0x64);
  if (furArray) {
    view.setUint32(0x28, 0xb60);
    entry(0xb60, 'vectors', 0xba0);
    view.setUint32(0xba0, 0x40);
    view.setInt16(0x180 + 0x60, 0);
  }
  view.setUint32(0xb00, 0x60);
  view.setUint32(0xb08, 0x40);
  view.setUint32(0xb14, 1);
  view.setUint32(0xb18, 4);
  view.setUint8(0xb1d, 12);
  view.setUint16(0xb1e, 1);

  const user = 0x880;
  const item = user + 0x2c;
  view.setUint32(mat, user + 0x44 - mat);
  view.setUint32(mat + 0x28, shader - mat);
  view.setUint32(mat + 0x2c, 2);
  view.setUint32(mat + 0x30, layer - mat);
  view.setUint32(mat + (modern ? 0x38 : 0x34), user - mat);
  view.setUint32(mat + (modern ? 0x3c : 0x38), 0x700 - mat);
  for (let i = mat + (modern ? 0x40 : 0x3c); i < layer; i++) data[i] = i & 0xff;
  for (const at of [layer, layer + 0x34]) {
    refs.push({ offset: at, base: at, value: 'image' });
    data.fill(at & 0xff, at + 8, at + 0x34);
  }
  refs.push({ offset: layer + 0x38, base: layer + 0x34, value: 'colors' });
  if (fur) {
    view.setUint32(mat + 0x34, 0x6a0 - mat);
    view.setUint32(0x6a0, 0x14);
    view.setUint32(0x6a4, 6);
    view.setFloat32(0x6b0, 1.25);
  }
  data.set([0x61, 0x40, 0, 0, 0x17], 0x700);
  view.setUint32(user, 0x44);
  entry(user + 4, 'tag', item);
  view.setUint32(item, 0x18);
  view.setUint32(item + 8, 1);
  view.setUint32(item + 12, 2);
  refs.push({ offset: item + 4, base: item, value: 'blue' }, { offset: item + 0x10, base: item, value: 'tag' });
  view.setUint32(shader, 0x200);
  data.set([0x61, 0xc0, 1, 2, 3], shader + 0x20);
  return pack(data, refs);
}

function merge(src: number, dst: number, fur: boolean) {
  const brres = fixture(src, fur);
  const { editor } = openCourseModel(fixture(dst));
  const result = mergeImportedModel(editor, {
    brres, label: 'placed', modelName: null, transform: createIdentityMeshTransform(),
    resolveResourceName: (_, name) => name + '_1',
  });
  return { editor, result, input: openCourseModel(brres).editor.data };
}

describe('MDL0 material layout during model merge', () => {
  it.each([
    [8, 11, false], [9, 10, false], [10, 8, false], [11, 9, false],
    [8, 9, false], [10, 11, true], [11, 11, true],
  ] as const)('copies v%i to v%i (fur %s)', (src, dst, fur) => {
    const { editor, result, input } = merge(src, dst, fur);
    expect(result.warnings).toEqual([]);
    expect(result.textures).toEqual(['image_1']);
    expect(result.palettes).toEqual(['colors_1']);
    expect(editor.pendingDrawOps('opaque')).toEqual([{ materialId: 1, shapeId: 1, nodeId: 0, priority: 7 }]);
    const { data, stringRefs } = editor.finish();
    const model = openCourseModel(pack(data, stringRefs)).editor;
    const view = new DataView(model.data.buffer);
    const { offset: mat, size, name } = model.listMaterials()[1];
    const delta = (dst >= 10 ? 4 : 0) - (src >= 10 ? 4 : 0);
    const layer = mat + view.getUint32(mat + 0x30);
    const sourceLayer = 0x204 + (src >= 10 ? 0x420 : 0x41c);
    const shader = mat + view.getUint32(mat + 0x28);
    const dl = mat + view.getUint32(mat + (dst >= 10 ? 0x3c : 0x38));
    expect(name).toBe('placed_paint');
    expect(size).toBe(0x8c4 - 0x204 + delta);
    expect(view.getInt32(mat + 4)).toBe(-mat);
    expect(view.getUint32(mat + 12)).toBe(1);
    expect(layer - mat).toBe(dst >= 10 ? 0x420 : 0x41c);
    expect(model.data.slice(mat + (dst >= 10 ? 0x40 : 0x3c), layer))
      .toEqual(input.slice(0x204 + (src >= 10 ? 0x40 : 0x3c), sourceLayer));
    expect(dl % 32).toBe(0);
    expect(model.data.slice(dl, dl + 0x180)).toEqual(input.slice(0x700, 0x880));
    expect(shader).toBe(model.getDic('tev')!.entries[1].offset);
    expect(shader % 32).toBe(0);
    expect(view.getInt32(shader + 4)).toBe(-shader);
    expect(view.getUint32(shader + 8)).toBe(1);
    expect(model.data.slice(shader + 12, shader + 0x200)).toEqual(input.slice(0x90c, 0xb00));
    expect(model.materialUserData(mat)!.refs.map((ref) => ref.value)).toEqual(['tag', 'tag', 'blue']);
    if (dst >= 10) expect(view.getUint32(mat + 0x34)).toBe(fur ? 0x6a0 - 0x204 : 0);
    if (fur) expect(model.data.slice(dl - 0x60, dl - 0x4c)).toEqual(input.slice(0x6a0, 0x6b4));
    for (const i of [0, 0x34]) {
      expect(model.data.slice(layer + i + 8, layer + i + 0x34)).toEqual(input.slice(sourceLayer + i + 8, sourceLayer + i + 0x34));
      expect(model.readNameAt(layer + i + view.getInt32(layer + i))).toBe('image_1');
    }
    expect(model.readNameAt(layer + 0x34 + view.getInt32(layer + 0x38))).toBe('colors_1');
    for (const [kind, offsets] of [['texture', [0, 0x34]], ['palette', [0x34]]] as const) {
      const { offset, name } = model.getDic(kind)!.entries[0];
      expect(name).toBe(kind === 'texture' ? 'image_1' : 'colors_1');
      expect(view.getUint32(offset)).toBe(offsets.length);
      offsets.forEach((relative, i) => {
        expect(offset + view.getInt32(offset + 4 + 8 * i)).toBe(mat);
        expect(offset + view.getInt32(offset + 8 + 8 * i)).toBe(layer + relative);
      });
    }
  });

  it('rejects a fur material before adding geometry or resources to a legacy model', () => {
    const { editor, result } = merge(11, 9, true);
    expect(result.added).toBe(false);
    expect(result.warnings[0].message).toMatch(/paint.*v9.*fur/);
    expect(result.textures).toEqual([]);
    expect(result.palettes).toEqual([]);
    expect(editor.modified).toBe(false);
  });

  it('does not leave a shape pointing into another model’s fur vertex arrays', () => {
    const { editor } = openCourseModel(fixture(11));
    const result = mergeImportedModel(editor, {
      brres: fixture(10, true, true), label: 'placed', modelName: null, transform: createIdentityMeshTransform(),
    });
    expect(result.added).toBe(false);
    expect(result.warnings[0].code).toBe('model.import-fur');
    expect(editor.modified).toBe(false);
  });

  it('keeps absent sampler and user data pointers null when upgrading', () => {
    const source = openCourseModel(fixture(9)).editor;
    const target = openCourseModel(fixture(11)).editor;
    const mat = source.listMaterials()[0].offset;
    new DataView(source.data.buffer).setUint32(mat + 0x2c, 0);
    source.data.fill(0, mat + 0x30, mat + 0x38);
    target.appendMaterialCopy(source, mat, 'plain');
    const { data, stringRefs } = target.finish();
    const saved = openCourseModel(pack(data, stringRefs)).editor;
    const copy = saved.listMaterials()[1].offset;
    expect(saved.data.slice(copy + 0x2c, copy + 0x3c)).toEqual(new Uint8Array(0x10));
    expect(saved.getDic('texture')).toBeNull();
    expect(saved.getDic('palette')).toBeNull();
  });

  it.each([
    [0x28, 0x20, /TEV/],
    [0x30, 0x4f0, /sampler/],
    [0x34, 0x600, /user data/],
    [0x38, 0x650, /display list/],
    [0x41c + 0x38, 0x7fffffff, /palette/],
  ] as const)('rejects corrupt v9 field at +%i before appending', (field, value, reason) => {
    const source = openCourseModel(fixture(9)).editor;
    const target = openCourseModel(fixture(10)).editor;
    const mat = source.listMaterials()[0].offset;
    new DataView(source.data.buffer).setUint32(mat + field, value);
    expect(() => target.appendMaterialCopy(source, mat, 'broken')).toThrow(reason);
    expect(target.modified).toBe(false);
  });
});
