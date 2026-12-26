import { describe, expect, it } from 'vitest';
import { TexFormat, TexPalette } from '../../vendor/noclip.website/src/gx/gx_enum';
import type { RRES } from '../../vendor/noclip.website/src/rres/brres';
import { BRRES_MODELS_GROUP, BRRES_PALETTES_GROUP, findSubFile, makeSubFileNameReader, readBrresRaw } from './brres/brresRaw';
import { parseWithNoclip } from './brres/brresFixtures.testdata';
import { Mdl0Editor } from './brres/mdl0Raw';
import { addTexture, appendTextureResources, applyMaterial, decodeMaterial, listArchiveMaterials, paletteForTexture, texturePaletteNames } from './gxMaterial/archive';
import { listObjectArchives } from './gxMaterial/materialFixtures.testdata';
import { createPassThroughStage } from './gxMaterial/defaults';
import { applyMaterialAnimations, createEmptyMaterialAnimDoc, decodeMaterialAnimations } from './gxMaterial/materialAnim';
import { listModelSlots } from './materialSlots';
import { copyTrackMaterial } from './materialCopy';
import { decodeTextureImage } from './noclipBrres';
import { dropMaterialOnSurface, dropTextureOnSurface, SurfaceDropError, type DropSurface } from './surfaceDrop';
import { findBrresTexture, listBrresTextures, readPalette } from './tex0Brres';
import { findTrackArchiveEntry, type TrackDocument } from './track';

const library = { applyMaterial, decodeMaterial };
const archives = listObjectArchives(12);

function trackWith(files: Array<{ path: string; data: Uint8Array }>): TrackDocument {
  return {
    fileName: 'test.szs',
    archiveEntries: files.map((file) => ({ type: 'file', path: file.path, data: file.data })),
    brresFiles: files.map((file) => file.path),
    meshEdits: [],
  } as unknown as TrackDocument;
}

/** A surface of `data` whose material has a texture and can be written back. */
function textured(path: string, data: Uint8Array): DropSurface | null {
  for (const model of listArchiveMaterials(path, data).models) {
    for (const slot of listModelSlots(data, model.modelName)) {
      try {
        const doc = decodeMaterial(data, model.modelName, slot.materialName);
        if (doc.samplers.length === 0) continue;
        applyMaterial(data, model.modelName, slot.materialName, doc);
        return { archivePath: path, modelName: model.modelName, drawOpIndex: slot.drawOpIndex, materialName: slot.materialName };
      } catch {
        // Not editable; try the next one.
      }
    }
  }
  return null;
}

function unpalettedTexture(data: Uint8Array, avoid: Uint8Array): string | null {
  return listBrresTextures(data).find((texture) => ![0x8, 0x9, 0xa].includes(texture.format) && !findBrresTexture(avoid, texture.name))?.name ?? null;
}

const pair = (() => {
  for (let i = 0; i < archives.length; i++) {
    for (let j = 0; j < archives.length; j++) {
      if (i === j) continue;
      const surface = textured('./target.brres', archives[i].data);
      const source = textured('./source.brres', archives[j].data);
      const texture = unpalettedTexture(archives[j].data, archives[i].data);
      if (surface && source && texture) return { target: archives[i].data, source: archives[j].data, surface, sourceSurface: source, texture };
    }
  }
  return null;
})();

const indexed = 'indexed';

function withPalette(bytes: Uint8Array, name: string, color: number, count = 16) {
  const data = new Uint8Array(0x40 + count * 2);
  const view = new DataView(data.buffer);
  data.set(new TextEncoder().encode('PLT0'));
  view.setUint32(8, 1);
  view.setUint32(0x10, 0x40);
  view.setUint32(0x18, TexPalette.RGB565);
  view.setUint16(0x1c, count);
  view.setUint16(0x40, color);
  return appendTextureResources(readBrresRaw(bytes), [{ name, magic: 'PLT0', data }]);
}

function withIndices(bytes: Uint8Array, format = TexFormat.C4) {
  const size = format === TexFormat.C4 ? 32 : format === TexFormat.C8 ? 64 : 128;
  return addTexture(bytes, { name: indexed, width: 8, height: 8, format, mipCount: 1, data: new Uint8Array(size) });
}

describe.skipIf(!pair)('indexed surface drops', () => {
  const drop = { archivePath: './source.brres', textureName: indexed };

  it('imports flipbook-only textures and rewrites a same-name palette collision', () => {
    const { target, surface } = pair!;
    const local = withPalette(target, indexed, 0x001f);
    const source = withPalette(withIndices(target), indexed, 0xf800);
    const motion = createEmptyMaterialAnimDoc();
    motion.pattern[0] = { duration: 60, loop: true, keys: [{ frame: 0, texture: indexed, palette: indexed }] };
    const animated = applyMaterialAnimations(source, surface.modelName, surface.materialName, motion, { archivePath: 'course_model.brres' });
    const track = trackWith([{ path: surface.archivePath, data: local }, { path: drop.archivePath, data: animated.brres }]);
    const result = dropMaterialOnSurface(library, track, null, surface, { ...surface, archivePath: drop.archivePath, materialIndex: 0 }, 'surface');
    const key = decodeMaterialAnimations(result.bytes, surface.modelName, result.materialName).pattern[0]!.keys[0];
    expect(key.texture).toBe(indexed);
    expect(findBrresTexture(result.bytes, key.texture)).not.toBeNull();
    expect(key.palette).not.toBe(indexed);
    const palette = findSubFile(readBrresRaw(result.bytes), BRRES_PALETTES_GROUP, key.palette)!;
    expect([...readPalette(palette)!.data.slice(0, 2)]).toEqual([248, 0]);
  });

  it('resolves instance texture overrides independently of the previous sampler palette', () => {
    const { target, source, texture } = pair!;
    const indexedBytes = withIndices(target);
    expect(() => paletteForTexture(indexedBytes, indexed)).toThrow(/Missing palette/);
    expect(paletteForTexture(withPalette(indexedBytes, indexed, 0xf800), indexed)).toBe(indexed);
    expect(paletteForTexture(source, texture)).toBe('');
  });

  it.each([TexFormat.C4, TexFormat.C8, TexFormat.C14X2])('keeps the palette both across and within files for format %i', async (format) => {
    const { target, surface } = pair!;
    const source = withPalette(withIndices(target, format), indexed, 0xf800);
    for (const local of [false, true]) {
      const track = trackWith([{ path: surface.archivePath, data: local ? source : target }, { path: drop.archivePath, data: source }]);
      const result = dropTextureOnSurface(library, track, null, surface, local ? { ...drop, archivePath: surface.archivePath } : drop);
      const layer = decodeMaterial(result.bytes, surface.modelName, surface.materialName).samplers[0];
      expect(layer).toMatchObject({ texture: indexed, palette: indexed });
      expect(texturePaletteNames(readBrresRaw(result.bytes), indexed)).toEqual(new Set([indexed]));
      const parsed = await parseWithNoclip(result.bytes);
      const tex = parsed.tex0.find((entry) => entry.name === indexed);
      expect(tex.format).toBe(format);
      expect(tex.paletteFormat).toBe(TexPalette.RGB565);
      expect(tex.paletteData.createDataView().getUint16(0)).toBe(0xf800);
      expect(findTrackArchiveEntry(result.track, drop.archivePath)!.data).toBe(source);
      expect(() => dropTextureOnSurface(library, result.track, null, surface, drop)).toThrow('already uses');
    }
  });

  it('reuses indices, keeps both same-named palettes and binds the imported colours', async () => {
    const { target, surface } = pair!;
    const base = withIndices(target);
    const local = withPalette(base, indexed, 0x001f);
    const source = withPalette(base, indexed, 0xf800);
    const track = trackWith([{ path: surface.archivePath, data: local }, { path: drop.archivePath, data: source }]);
    const original = dropTextureOnSurface(library, track, null, surface, { ...drop, archivePath: surface.archivePath });
    const result = dropTextureOnSurface(library, original.track, null, surface, drop);
    const { texture, palette } = decodeMaterial(result.bytes, surface.modelName, surface.materialName).samplers[0];
    expect(texture).toBe(indexed);
    expect(palette).not.toBe(indexed);
    expect(listBrresTextures(result.bytes)).toHaveLength(listBrresTextures(local).length);
    const raw = readBrresRaw(result.bytes);
    const lookup = (name: string) => readPalette(findSubFile(raw, BRRES_PALETTES_GROUP, name)!)!.data;
    expect([...lookup(indexed).slice(0, 2)]).toEqual([0, 31]);
    expect([...lookup(palette).slice(0, 2)]).toEqual([248, 0]);
    expect(texturePaletteNames(raw, indexed)).toEqual(new Set([palette]));
    const parsed = await parseWithNoclip(result.bytes);
    const { texturesWithPalettes, paletteTextureName } = await import('../../vendor/noclip.website/src/rres/brres');
    const variant = [...texturesWithPalettes(parsed as RRES)].find((entry) => entry.name === paletteTextureName(indexed, palette));
    expect(variant?.paletteData?.createDataView().getUint16(0)).toBe(0xf800);
    const tex = findBrresTexture(result.bytes, texture)!;
    const data = result.bytes.subarray(tex.dataOffset, tex.dataOffset + tex.dataSize);
    const image = await decodeTextureImage({ ...tex, data, palette, archiveBytes: result.bytes });
    expect([...(image?.pixels.slice(0, 4) ?? [])]).toEqual([255, 0, 0, 255]);
    expect(() => dropTextureOnSurface(library, result.track, null, surface, drop)).toThrow('already uses');
  });

  it('preserves a separately named palette for a material and a bare texture when the indices collide', async () => {
    const { target, surface } = pair!;
    const source = withPalette(withIndices(target), 'shared_colours', 0x07e0);
    const doc = decodeMaterial(source, surface.modelName, surface.materialName);
    doc.samplers[0] = { ...doc.samplers[0], texture: indexed, palette: 'shared_colours', tlutId: 1 };
    const material = applyMaterial(source, surface.modelName, surface.materialName, doc).brres;
    const local = withPalette(withIndices(target), indexed, 0xf800);
    const offset = findBrresTexture(local, indexed)!.dataOffset;
    local[offset] = 0x11;
    const track = trackWith([{ path: surface.archivePath, data: local }, { path: drop.archivePath, data: material }]);
    const result = dropMaterialOnSurface(library, track, null, surface, { ...surface, archivePath: drop.archivePath, materialIndex: 0 });
    const layer = decodeMaterial(result.bytes, surface.modelName, surface.materialName).samplers[0];
    expect(layer).toMatchObject({ palette: 'shared_colours', tlutId: 1 });
    expect(layer.texture).not.toBe(indexed);
    expect(result.bytes[findBrresTexture(result.bytes, indexed)!.dataOffset]).toBe(0x11);
    expect(result.bytes[findBrresTexture(result.bytes, layer.texture)!.dataOffset]).toBe(0);
    const parsed = await parseWithNoclip(result.bytes);
    expect(parsed.tex0.find((tex) => tex.name === layer.texture).paletteData.createDataView().getUint16(0)).toBe(0x07e0);
    expect(() => dropTextureOnSurface(library, result.track, null, surface, drop)).toThrow('already uses');
  });

  it('refuses missing and truncated palettes even when the target has a namesake', () => {
    const { target, surface } = pair!;
    const local = withPalette(withIndices(target), indexed, 0x001f);
    const missing = withIndices(target);
    const broken = withPalette(missing, indexed, 0xf800);
    const entry = findSubFile(readBrresRaw(broken), BRRES_PALETTES_GROUP, indexed)!;
    new DataView(broken.buffer, broken.byteOffset).setUint16(entry.sourceOffset + 0x1c, 1000);
    for (const source of [missing, broken]) {
      const track = trackWith([{ path: surface.archivePath, data: local }, { path: drop.archivePath, data: source }]);
      expect(() => dropTextureOnSurface(library, track, null, surface, drop)).toThrow('palette');
      expect(findTrackArchiveEntry(track, surface.archivePath)!.data).toBe(local);
    }
  });

  it('shares one palette across layers and keeps the following textures aligned', () => {
    const { target, surface } = pair!;
    const source = withPalette(withIndices(target), indexed, 0x07e0, 8);
    const doc = decodeMaterial(source, surface.modelName, surface.materialName);
    doc.samplers[0] = { ...doc.samplers[0], texture: indexed, palette: indexed };
    if (doc.samplers.length === 1) doc.texSrts.push({ ...doc.texSrts[0] });
    doc.samplers[1] = { ...doc.samplers[0], tlutId: 1 };
    const material = applyMaterial(source, surface.modelName, surface.materialName, doc).brres;
    const track = trackWith([{ path: surface.archivePath, data: target }, { path: drop.archivePath, data: material }]);
    const result = dropMaterialOnSurface(library, track, null, surface, { ...surface, archivePath: drop.archivePath, materialIndex: 0 });
    const raw = readBrresRaw(result.bytes);
    expect(raw.layout.filter((entry) => entry.magic === 'PLT0' && entry.name === indexed)).toHaveLength(1);
    const model = findSubFile(raw, BRRES_MODELS_GROUP, surface.modelName)!;
    const editor = new Mdl0Editor(model.data, makeSubFileNameReader(raw, model));
    const links = editor.getDic('palette')!.entries.find((entry) => entry.name === indexed)!;
    expect(new DataView(editor.data.buffer, editor.data.byteOffset).getUint32(links.offset)).toBe(2);
    for (const texture of listBrresTextures(target)) {
      expect(findBrresTexture(result.bytes, texture.name)!.dataOffset % 32).toBe(texture.dataOffset % 32);
    }
  });
});

describe.skipIf(!pair)('surface drops', () => {
  it('creates a textured material just for the hit draw call, including on flat materials', () => {
    const { target, source, surface, texture } = pair!;
    const { archivePath, modelName, materialName, drawOpIndex } = surface;
    const doc = decodeMaterial(target, modelName, materialName);
    const flat = applyMaterial(target, modelName, materialName, { ...doc, samplers: [], texGens: [], texSrts: [],
      tevStages: [createPassThroughStage()], indTexStages: [] }).brres;
    for (const data of [target, flat]) {
      const track = trackWith([{ path: archivePath, data }, { path: './source.brres', data: source }]);
      const result = dropTextureOnSurface(library, track, null, surface, { archivePath: './source.brres', textureName: texture }, 'surface');
      expect(result.materialName).not.toBe(materialName);
      expect(decodeMaterial(result.bytes, modelName, result.materialName).samplers[0].texture).toBe(texture);
      expect(decodeMaterial(result.bytes, modelName, materialName)).toEqual(decodeMaterial(data, modelName, materialName));
      const names = listModelSlots(data, modelName).map(slot => slot.materialName);
      names[drawOpIndex] = result.materialName;
      expect(listModelSlots(result.bytes, modelName).map(slot => slot.materialName)).toEqual(names);
      expect(result.reloadTextures).toBe(true);
    }
  });

  it('creates a draggable material without changing the model until it is assigned', () => {
    const { target, surface } = pair!;
    const { archivePath, modelName, materialName, drawOpIndex } = surface;
    const original = trackWith([{ path: archivePath, data: target }]);
    const copy = copyTrackMaterial(original, null, { archivePath, modelName, materialName });
    const slots = listModelSlots(target, modelName);
    expect(copy.materialName).not.toBe(materialName);
    expect(listModelSlots(findTrackArchiveEntry(copy.track, archivePath)!.data!, modelName)).toEqual(slots);
    const dropped = dropMaterialOnSurface(library, copy.track, null, surface, copy);
    expect(listModelSlots(dropped.bytes, modelName)[drawOpIndex].materialName).toBe(copy.materialName);
    expect(findTrackArchiveEntry(original, archivePath)!.data).toBe(target);
  });

  it('makes just the selected surface independent in one track change and rejects stale picks', () => {
    const { target, surface } = pair!;
    const { archivePath, modelName, drawOpIndex } = surface;
    const original = trackWith([{ path: archivePath, data: target }]);
    const copy = copyTrackMaterial(original, null, surface);
    const names = listModelSlots(target, modelName).map((slot) => slot.materialName);
    names[drawOpIndex] = copy.materialName;
    const bytes = findTrackArchiveEntry(copy.track, archivePath)!.data!;
    expect(listModelSlots(bytes, modelName).map((slot) => slot.materialName)).toEqual(names);
    expect(() => copyTrackMaterial(copy.track, null, surface)).toThrow('surface changed');
  });

  it('puts a dropped texture on the surface, copying it into the archive', () => {
    const { target, source, surface, texture } = pair!;
    const track = trackWith([{ path: './target.brres', data: target }, { path: './source.brres', data: source }]);
    const result = dropTextureOnSurface(library, track, null, surface, { archivePath: './source.brres', textureName: texture });
    const bytes = findTrackArchiveEntry(result.track, './target.brres')!.data!;
    expect(findBrresTexture(bytes, texture)).not.toBeNull();
    expect(decodeMaterial(bytes, surface.modelName, surface.materialName).samplers[0].texture).toBe(texture);
    // The source archive is untouched.
    expect(findTrackArchiveEntry(result.track, './source.brres')!.data).toBe(source);
  });

  it("copies another model's material look over the surface's material", () => {
    const { target, source, surface, sourceSurface } = pair!;
    const track = trackWith([{ path: './target.brres', data: target }, { path: './source.brres', data: source }]);
    const sourceDoc = decodeMaterial(source, sourceSurface.modelName, sourceSurface.materialName);
    const result = dropMaterialOnSurface(library, track, null, surface, {
      archivePath: './source.brres',
      modelName: sourceSurface.modelName,
      materialIndex: 0,
      materialName: sourceSurface.materialName,
    });
    const bytes = findTrackArchiveEntry(result.track, './target.brres')!.data!;
    const doc = decodeMaterial(bytes, surface.modelName, surface.materialName);
    expect(doc.samplers.map((sampler) => sampler.texture)).toEqual(sourceDoc.samplers.map((sampler) => sampler.texture));
    for (const sampler of doc.samplers) expect(findBrresTexture(bytes, sampler.texture)).not.toBeNull();
    expect(result.assignedInPlace).toBe(false);
  });

  it('isolates imported looks from the original material and follows the assigned draw operation', () => {
    const { target, source, surface, sourceSurface } = pair!;
    const track = trackWith([{ path: './target.brres', data: target }, { path: './source.brres', data: source }]);
    const result = dropMaterialOnSurface(library, track, null, surface, { ...sourceSurface, materialIndex: 0 }, 'surface');
    expect(result.materialName).not.toBe(surface.materialName);
    expect(listModelSlots(result.bytes, surface.modelName)[result.drawOpIndex].materialName).toBe(result.materialName);
    expect(decodeMaterial(result.bytes, surface.modelName, surface.materialName)).toEqual(decodeMaterial(target, surface.modelName, surface.materialName));
  });

  it('refuses a texture the surface already uses', () => {
    const { target, surface } = pair!;
    const current = decodeMaterial(target, surface.modelName, surface.materialName).samplers[0].texture;
    const track = trackWith([{ path: './target.brres', data: target }]);
    expect(() => dropTextureOnSurface(library, track, null, surface, { archivePath: './target.brres', textureName: current })).toThrow(SurfaceDropError);
  });

  it('keeps distinct pixels with identical names when dragging across archives and reuses the copy', () => {
    const { target, surface, source, texture } = pair!;
    const imported = dropTextureOnSurface(library, trackWith([{ path: surface.archivePath, data: target }, { path: './source.brres', data: source }]), null, surface, { archivePath: './source.brres', textureName: texture });
    const other = imported.bytes.slice();
    const original = findBrresTexture(other, texture)!;
    other[original.dataOffset] ^= 0xff;
    const current = trackWith([{ path: surface.archivePath, data: imported.bytes }, { path: './source.brres', data: other }]);
    const drop = { archivePath: './source.brres', textureName: texture };
    const next = dropTextureOnSurface(library, current, null, surface, drop);
    const name = decodeMaterial(next.bytes, surface.modelName, surface.materialName).samplers[0].texture;
    expect(name).not.toBe(texture);
    expect(next.bytes[findBrresTexture(next.bytes, name)!.dataOffset]).toBe(other[original.dataOffset]);
    expect(next.bytes[findBrresTexture(next.bytes, texture)!.dataOffset]).toBe(imported.bytes[original.dataOffset]);
    expect(() => dropTextureOnSurface(library, next.track, null, surface, drop)).toThrow('already uses');
  });
});

describe.skipIf(archives.length === 0)('surface drops within one model', () => {
  it("assigns another of the model's own materials to just that draw call", () => {
    for (const archive of archives) {
      for (const model of listArchiveMaterials('./a.brres', archive.data).models) {
        const slots = listModelSlots(archive.data, model.modelName);
        const other = model.materials.find((material) => material.materialName !== slots[0]?.materialName);
        if (!slots[0] || !other) continue;
        const track = trackWith([{ path: './a.brres', data: archive.data }]);
        const surface = { archivePath: './a.brres', modelName: model.modelName, drawOpIndex: slots[0].drawOpIndex, materialName: slots[0].materialName };
        const result = dropMaterialOnSurface(library, track, null, surface, { archivePath: './a.brres', modelName: model.modelName, materialIndex: other.index, materialName: other.materialName });
        expect(result.assignedInPlace).toBe(true);
        const after = listModelSlots(findTrackArchiveEntry(result.track, './a.brres')!.data!, model.modelName);
        expect(after.find((slot) => slot.drawOpIndex === result.drawOpIndex)?.materialName).toBe(other.materialName);
        return;
      }
    }
  });
});
