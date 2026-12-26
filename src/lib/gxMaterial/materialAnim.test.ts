// Material animations (SRT0 / PAT0 / CLR0) in real archives.
//
// The same three levels as the material writer's tests: the archive comes back byte-identical
// when nothing changed (every material of every archive the fixtures find, which in CI is the
// bundled Common.szs with its object SRT0 / PAT0 / CLR0 files); edits read back through the
// vendored noclip reader, the viewport's, an independent implementation of the formats; and the
// structural edits (new files, removed files, new textures, renames) leave archives that parse.
// `scripts/material-animation-coverage.mjs` runs the same checks over a whole track folder.

import { beforeAll, describe, expect, it } from 'vitest';
import * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import { readBrresRaw } from '../brres/brresRaw';
import { encodeTex0Data } from '../tex0Codec';
import { listCourseArchives, listMaterialsIn, listObjectArchives, type ArchiveFixture } from './materialFixtures.testdata';
import { addTexture, applyMaterial, decodeMaterial, listArchiveMaterials, removeTexture, renameTexture } from './archive';
import {
  applyMaterialAnimations,
  createEmptyMaterialAnimDoc,
  decodeMaterialAnimations,
  describeAnimationTimebase,
  renameMaterialAnimations,
} from './materialAnim';
import { GxMaterialError, type GxMaterialAnimDoc, type GxTexSrtAnimDoc } from './types';

/** `render.ts` pulls in noclip's `GlobalSaveManager`, which touches `window.localStorage`. */
function stubBrowserGlobals(): void {
  if ((globalThis as Record<string, unknown>).window !== undefined) return;
  const store = new Map<string, string>();
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      get length() {
        return store.size;
      },
      key: (index: number) => [...store.keys()][index] ?? null,
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, String(value)),
      removeItem: (key: string) => void store.delete(key),
      clear: () => store.clear(),
    },
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any -- the vendored modules are untyped here. */
let BRRES: any;
let Render: any;
let ArrayBufferSlice: any;
beforeAll(async () => {
  stubBrowserGlobals();
  const [brres, render, slice] = await Promise.all([
    // @ts-ignore vendored noclip source sits outside this app's tsconfig surface.
    import('../../../vendor/noclip.website/src/rres/brres.js'),
    // @ts-ignore vendored noclip source sits outside this app's tsconfig surface.
    import('../../../vendor/noclip.website/src/rres/render.js'),
    // @ts-ignore vendored noclip source sits outside this app's tsconfig surface.
    import('../../../vendor/noclip.website/src/ArrayBufferSlice.js'),
  ]);
  BRRES = brres;
  Render = render;
  ArrayBufferSlice = slice.default;
}, 60_000);

function slice(bytes: Uint8Array): any {
  const copy = bytes.slice();
  return new ArrayBufferSlice(copy.buffer, copy.byteOffset, copy.byteLength);
}

function noclipAnimations(bytes: Uint8Array): { srt0: any[]; pat0: any[]; clr0: any[] } {
  return BRRES.parseMaterialAnimations(slice(bytes));
}

const objects = listObjectArchives(Infinity);
const courses = listCourseArchives(6);
const corpus: ArchiveFixture[] = [...objects, ...courses];

function objectArchive(name: string): ArchiveFixture {
  const found = objects.find((archive) => archive.label === `Common/${name}`);
  if (!found) throw new Error(`Common.szs has no ${name}`);
  return found;
}

const hasCommon = objects.some((archive) => archive.label === 'Common/pow_bloc_plane.brres');

/** Every sub-file's offset modulo 32, by kind and name. */
function alignmentClasses(bytes: Uint8Array): Map<string, number> {
  const raw = readBrresRaw(bytes);
  return new Map(raw.layout.filter((subFile) => ['MDL0', 'TEX0', 'PLT0'].includes(subFile.magic)).map((subFile) => [`${subFile.magic}:${subFile.name}`, subFile.sourceOffset % 32]));
}

function expectAligned(before: Uint8Array, after: Uint8Array): void {
  const a = alignmentClasses(before);
  const b = alignmentClasses(after);
  for (const [key, value] of a) expect(b.get(key), key).toBe(value);
}

function hermite(keys: Array<{ frame: number; value: number; tangent: number }>, frame: number): number {
  if (keys.length === 1 || frame <= keys[0].frame) return keys[0].value;
  for (let i = 1; i < keys.length; i++) {
    const k0 = keys[i - 1];
    const k1 = keys[i];
    if (frame > k1.frame) continue;
    const length = k1.frame - k0.frame;
    const t = (frame - k0.frame) / length;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * k0.value + (t3 - 2 * t2 + t) * k0.tangent * length + (-2 * t3 + 3 * t2) * k1.value + (t3 - t2) * k1.tangent * length;
  }
  return keys[keys.length - 1].value;
}

function scroll(duration: number, loop = true): GxTexSrtAnimDoc {
  const tangent = Math.fround(1 / duration);
  return {
    duration,
    loop,
    texMatrixMode: 'maya',
    scaleS: { kind: 'constant', value: 1 },
    scaleT: { kind: 'constant', value: 1 },
    rotation: { kind: 'constant', value: 0 },
    translateS: { kind: 'keys', keys: [{ frame: 0, value: 0, tangent }, { frame: duration, value: 1, tangent }] },
    translateT: { kind: 'constant', value: 0 },
  };
}

/** The doc without its `file` hints, with sorted keys. */
function content(doc: GxMaterialAnimDoc): string {
  const strip = <T extends { file?: string } | null>(slot: T) => (slot ? { ...slot, file: undefined } : slot);
  return JSON.stringify({ texSrt: doc.texSrt.map(strip), pattern: doc.pattern.map(strip), color: doc.color.map(strip) }, (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]])) : value);
}

describe.skipIf(corpus.length === 0)('decode then apply is a byte-exact no-op', () => {
  it('for every material of every archive the fixtures find', () => {
    let materials = 0;
    let animated = 0;
    for (const archive of corpus) {
      for (const material of listMaterialsIn(archive)) {
        const doc = decodeMaterialAnimations(archive.data, material.modelName, material.materialName);
        if ([...doc.texSrt, ...doc.pattern, ...doc.color].some(Boolean)) animated++;
        const result = applyMaterialAnimations(archive.data, material.modelName, material.materialName, doc, { archivePath: archive.label });
        expect(result.warnings, `${archive.label} ${material.materialName}`).toEqual([]);
        expect(Buffer.from(result.brres).equals(Buffer.from(archive.data)), `${archive.label} ${material.materialName}`).toBe(true);
        materials++;
      }
    }
    expect(materials).toBeGreaterThan(50);
    // The bundled Common.szs alone has SRT0, PAT0 and CLR0 entries on 20-odd materials.
    expect(animated).toBeGreaterThan(15);
  }, 30_000); // walks every local track; slow when the whole suite shares the CPU
});

describe.skipIf(!hasCommon)('decoding', () => {
  it('reads SRT0 / PAT0 / CLR0 entries the way noclip does, with the file they came from', () => {
    const archive = objectArchive('pow_bloc_plane.brres');
    const doc = decodeMaterialAnimations(archive.data, 'pow_bloc_plane', 'pow_bloc_dark');
    const parsed = noclipAnimations(archive.data);
    const srt0 = parsed.srt0.find((file: any) => file.name === 'pow_bloc_plane');
    const tex = srt0.matAnimations.find((entry: any) => entry.materialName === 'pow_bloc_dark');
    doc.texSrt.forEach((slot, i) => {
      expect(!!slot, `matrix ${i}`).toBe(!!tex.texAnimations[i]);
      if (!slot) return;
      expect(slot.file).toBe('pow_bloc_plane');
      expect(slot.duration).toBe(srt0.duration);
      expect(slot.loop).toBe(srt0.loopMode !== 0);
      for (const [mine, theirs] of [['scaleS', 'scaleS'], ['rotation', 'rotation'], ['translateS', 'translationS'], ['translateT', 'translationT']] as const) {
        const track = slot[mine];
        const other = tex.texAnimations[i][theirs];
        if (other === null) expect(track).toEqual({ kind: 'constant', value: mine.startsWith('scale') ? 1 : 0 });
        else if (other.type === 0) expect(track).toEqual({ kind: 'constant', value: other.frames[0] });
        else expect(track).toEqual({ kind: 'keys', keys: other.frames.map((key: any) => ({ frame: key.frame, value: key.value, tangent: key.tangent })) });
      }
    });
    expect(doc.color.some(Boolean)).toBe(true);

    const lap = decodeMaterialAnimations(objectArchive('jugemu_lap.brres').data, 'jugemu_lap', 'number');
    const pat0 = noclipAnimations(objectArchive('jugemu_lap.brres').data).pat0[0];
    const layer = pat0.matAnimations[0].texAnimations[0];
    expect(lap.pattern[0]!.keys).toEqual(layer.animationTrack.map((key: any) => ({ frame: key.frame, texture: pat0.texNames[key.texIndex], palette: '' })));
  });

  it('gives an empty doc, the right shape, for a material without animations', () => {
    const doc = decodeMaterialAnimations(objectArchive('jugemu_lap.brres').data, 'jugemu_lap', 'no such material');
    expect(doc).toEqual(createEmptyMaterialAnimDoc());
    expect(doc.texSrt).toHaveLength(11);
    expect(doc.pattern).toHaveLength(8);
    expect(doc.color).toHaveLength(11);
  });

  it('describes the timebase, and only a course model may get new files', () => {
    const archive = objectArchive('itemBoxNiseRtpa.brres');
    const object = describeAnimationTimebase(archive.data, './itemBoxNiseRtpa.brres');
    expect(object.canCreateFiles).toBe(false);
    expect(object.files).toContainEqual({ kind: 'srt0', name: 'itemBoxNise', duration: 300, loop: true, materials: ['mat_boxin'] });
    expect(describeAnimationTimebase(archive.data, './course_model.brres').canCreateFiles).toBe(true);
    expect(describeAnimationTimebase(archive.data, 'Race/Course/x/course_model.brres').canCreateFiles).toBe(true);
    expect(describeAnimationTimebase(archive.data, './vrcorn_model.brres').canCreateFiles).toBe(false);
  });

  it('flags animated materials in the archive listing', () => {
    const listing = listArchiveMaterials('./pow_bloc_plane.brres', objectArchive('pow_bloc_plane.brres').data);
    const materials = listing.models.flatMap((model) => model.materials);
    expect(materials.find((material) => material.materialName === 'pow_bloc_dark')?.animated).toEqual({ uv: true, flipbook: false, color: true });
    expect(materials.filter((material) => material.materialName !== 'pow_bloc_dark').every((material) => material.animated && !material.animated.uv)).toBe(true);
  });
});

describe.skipIf(!hasCommon)('applying edits', () => {
  it('rewrites a changed scroll and nothing else', () => {
    const archive = objectArchive('pow_bloc_plane.brres');
    const doc = decodeMaterialAnimations(archive.data, 'pow_bloc_plane', 'pow_bloc_dark');
    const slot = doc.texSrt.findIndex(Boolean);
    const edited = structuredClone(doc);
    const scrollDoc = edited.texSrt[slot]!;
    scrollDoc.translateT = { kind: 'keys', keys: [{ frame: 0, value: 0, tangent: 0.5 }, { frame: scrollDoc.duration, value: Math.fround(0.75), tangent: 0 }] };
    const result = applyMaterialAnimations(archive.data, 'pow_bloc_plane', 'pow_bloc_dark', edited, { archivePath: './pow_bloc_plane.brres' });
    expect(result.warnings).toEqual([]);
    expect(content(decodeMaterialAnimations(result.brres, 'pow_bloc_plane', 'pow_bloc_dark'))).toBe(content(edited));

    const tex = noclipAnimations(result.brres).srt0.find((file: any) => file.name === 'pow_bloc_plane')
      .matAnimations.find((entry: any) => entry.materialName === 'pow_bloc_dark').texAnimations[slot];
    for (const frame of [0, 7.5, 30, scrollDoc.duration]) {
      expect(hermite(tex.translationT.frames, frame)).toBeCloseTo(hermite((scrollDoc.translateT as any).keys, frame), 5);
    }
    // The CLR0 of the same material was not touched, and the models and textures still parse.
    expect(content({ ...createEmptyMaterialAnimDoc(), color: decodeMaterialAnimations(result.brres, '', 'pow_bloc_dark').color }))
      .toBe(content({ ...createEmptyMaterialAnimDoc(), color: doc.color }));
    const full = BRRES.parse(slice(result.brres));
    expect(full.mdl0.map((model: any) => model.name)).toEqual(['pow_bloc_plane']);
    expectAligned(archive.data, result.brres);

    // Writing the result's own doc back is a no-op again.
    const again = applyMaterialAnimations(result.brres, 'pow_bloc_plane', 'pow_bloc_dark', decodeMaterialAnimations(result.brres, '', 'pow_bloc_dark'));
    expect(Buffer.from(again.brres).equals(Buffer.from(result.brres))).toBe(true);
  });

  it('puts a new slot on a course model into a new file named the retail way', () => {
    const archive = objectArchive('jugem_lamp.brres');
    const doc = decodeMaterialAnimations(archive.data, 'lamp_model', 'lamp_red');
    expect(doc.texSrt.some(Boolean)).toBe(false);
    doc.texSrt[0] = scroll(123);
    const result = applyMaterialAnimations(archive.data, 'lamp_model', 'lamp_red', doc, { archivePath: './course_model.brres' });
    expect(result.warnings).toEqual([]);
    const back = decodeMaterialAnimations(result.brres, 'lamp_model', 'lamp_red');
    expect(back.texSrt[0]?.file).toBe('lamp_model');
    expect(content(back)).toBe(content(doc));
    const srt0 = noclipAnimations(result.brres).srt0;
    expect(srt0.map((file: any) => [file.name, file.duration, file.loopMode])).toEqual([['lamp_model', 123, 1]]);
    expect(hermite(srt0[0].matAnimations[0].texAnimations[0].translationS.frames, 61.5)).toBeCloseTo(0.5, 4);
    expectAligned(archive.data, result.brres);

    // A second scroll of another length gets `lamp_model2`; one of the same length shares the file.
    const more = structuredClone(back);
    more.texSrt[1] = scroll(240);
    const second = applyMaterialAnimations(result.brres, 'lamp_model', 'lamp_red', more, { archivePath: './course_model.brres' });
    const beam = decodeMaterialAnimations(second.brres, 'lamp_model', 'beam');
    beam.texSrt[0] = scroll(123);
    const third = applyMaterialAnimations(second.brres, 'lamp_model', 'beam', beam, { archivePath: './course_model.brres' });
    const files = describeAnimationTimebase(third.brres, './course_model.brres').files.filter((file) => file.kind === 'srt0');
    expect(files).toEqual([
      { kind: 'srt0', name: 'lamp_model', duration: 123, loop: true, materials: ['lamp_red', 'beam'] },
      { kind: 'srt0', name: 'lamp_model2', duration: 240, loop: true, materials: ['lamp_red'] },
    ]);
    BRRES.parse(slice(third.brres));
  });

  it('gives the archive back byte for byte when a file it created is removed again', () => {
    const cases = [
      // Course path, and the SRT0 group did not exist: file and group both come and go.
      { name: 'jugem_lamp.brres', model: 'lamp_model', material: 'lamp_red', archivePath: './course_model.brres' },
      // Course path, group exists: the new file is the last one in it.
      { name: 'pow_bloc_plane.brres', model: 'pow_bloc_plane', material: 'pow_bloc_dark', archivePath: './course_model.brres' },
      // Object path: no SRT0, so the model-named file is made (with a warning).
      { name: 'jugemu_lap.brres', model: 'jugemu_lap', material: 'number', archivePath: './jugemu_lap.brres' },
    ];
    for (const { name, model, material, archivePath } of cases) {
      const archive = objectArchive(name);
      const original = decodeMaterialAnimations(archive.data, model, material);
      const doc = structuredClone(original);
      doc.texSrt[doc.texSrt.findIndex((slot) => !slot)] = scroll(123);
      const created = applyMaterialAnimations(archive.data, model, material, doc, { archivePath });
      expect(describeAnimationTimebase(created.brres, archivePath).files.length, name).toBe(describeAnimationTimebase(archive.data, archivePath).files.length + 1);
      const removed = applyMaterialAnimations(created.brres, model, material, original, { archivePath });
      expect(removed.brres.length, name).toBe(archive.data.length);
      expect(Buffer.from(removed.brres).equals(Buffer.from(archive.data)), name).toBe(true);
    }
  });

  it('warns, and makes the model-named file, when an object archive has no file of the kind', () => {
    const archive = objectArchive('jugemu_lap.brres');
    const doc = decodeMaterialAnimations(archive.data, 'jugemu_lap', 'number');
    doc.texSrt[0] = scroll(60);
    const result = applyMaterialAnimations(archive.data, 'jugemu_lap', 'number', doc, { archivePath: './jugemu_lap.brres' });
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatch(/no texture animation file.*"jugemu_lap"/);
    expect(noclipAnimations(result.brres).srt0.map((file: any) => file.name)).toEqual(['jugemu_lap']);
  });

  it('stretches into the best existing file, with a warning, when an object has no file of that length', () => {
    const archive = objectArchive('pow_bloc_plane.brres');
    const doc = decodeMaterialAnimations(archive.data, 'pow_bloc_plane', 'pow_bloc_dark');
    const free = doc.texSrt.findIndex((slot) => !slot);
    doc.texSrt[free] = scroll(120);
    const result = applyMaterialAnimations(archive.data, 'pow_bloc_plane', 'pow_bloc_dark', doc, { archivePath: './pow_bloc_plane.brres' });
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatch(/put in "pow_bloc_plane" \(60 frames, repeating\).*stretched from 120 to 60 frames, so it runs 2x faster/);
    const back = decodeMaterialAnimations(result.brres, 'pow_bloc_plane', 'pow_bloc_dark').texSrt[free]!;
    expect(back.duration).toBe(60);
    // Still one whole tile per loop.
    expect(back.translateS).toEqual({ kind: 'keys', keys: [{ frame: 0, value: 0, tangent: Math.fround(2 / 120) }, { frame: 60, value: 1, tangent: Math.fround(2 / 120) }] });
  });

  it('drops a file whose last entry is removed, and the group with it', () => {
    const archive = objectArchive('pow_bloc_plane.brres');
    const doc = decodeMaterialAnimations(archive.data, 'pow_bloc_plane', 'pow_bloc_dark');
    doc.texSrt = doc.texSrt.map(() => null);
    const result = applyMaterialAnimations(archive.data, 'pow_bloc_plane', 'pow_bloc_dark', doc, { archivePath: './pow_bloc_plane.brres' });
    const raw = readBrresRaw(result.brres);
    expect(raw.groups.map((group) => group.name)).not.toContain('AnmTexSrt(NW4R)');
    expect(raw.layout.some((subFile) => subFile.magic === 'SRT0')).toBe(false);
    const parsed = noclipAnimations(result.brres);
    expect(parsed.srt0).toEqual([]);
    expect(parsed.clr0.map((file: any) => file.name)).toEqual(['pow_bloc_plane']);
    expect(content(decodeMaterialAnimations(result.brres, '', 'pow_bloc_dark'))).toBe(content(doc));
    BRRES.parse(slice(result.brres));
    expectAligned(archive.data, result.brres);
  });

  it('adds a texture to the PAT0 tables when a flipbook frame names a new one', () => {
    const archive = objectArchive('jugemu_lap.brres');
    const pixels = new Uint8Array(16 * 16 * 4).fill(0xff);
    const withTexture = addTexture(archive.data, {
      name: 'lap_extra',
      format: GX.TexFormat.RGB5A3,
      width: 16,
      height: 16,
      mipCount: 1,
      data: encodeTex0Data({ width: 16, height: 16, pixels }, GX.TexFormat.RGB5A3, 16, 16, 1),
    });
    // Adding the TEX0 grows the root dictionary; nothing may slide off its 32-byte boundary.
    expectAligned(archive.data, withTexture);
    const doc = decodeMaterialAnimations(withTexture, 'jugemu_lap', 'number');
    const flipbook = doc.pattern[0]!;
    flipbook.keys = [...flipbook.keys.slice(0, 2), { frame: flipbook.keys[1].frame + 0.5, texture: 'lap_extra', palette: '' }, ...flipbook.keys.slice(2)];
    const result = applyMaterialAnimations(withTexture, 'jugemu_lap', 'number', doc, { archivePath: './jugemu_lap.brres' });
    const pat0 = noclipAnimations(result.brres).pat0[0];
    expect(pat0.texNames).toContain('lap_extra');
    const track = pat0.matAnimations[0].texAnimations[0].animationTrack;
    expect(track.map((key: any) => pat0.texNames[key.texIndex])).toEqual(flipbook.keys.map((key) => key.texture));
    expect(content(decodeMaterialAnimations(result.brres, '', 'number'))).toBe(content(doc));
    expectAligned(withTexture, result.brres);

    // A texture the archive does not have is refused.
    flipbook.keys[0] = { ...flipbook.keys[0], texture: 'not_there' };
    expect(() => applyMaterialAnimations(withTexture, 'jugemu_lap', 'number', doc)).toThrow(GxMaterialError);

    // And a texture a flipbook uses can be renamed (the tables follow) but not removed.
    const renamed = renameTexture(result.brres, 'lap_extra', 'lap_bonus');
    expect(noclipAnimations(renamed).pat0[0].texNames).toContain('lap_bonus');
    expect(decodeMaterialAnimations(renamed, '', 'number').pattern[0]!.keys[2].texture).toBe('lap_bonus');
    expect(() => removeTexture(renamed, 'lap_bonus')).toThrow(/flipbook/);
  });

  it('writes per-frame and constant colours', () => {
    const archive = objectArchive('item_light.brres');
    const doc = decodeMaterialAnimations(archive.data, 'item_light', 'lambert2');
    const target = doc.color.findIndex(Boolean);
    const clip = doc.color[target]!;
    const frames = Array.from({ length: clip.duration + 1 }, (_, f) => ((f * 4) << 24 | 0x00ff00ff) >>> 0);
    doc.color[target] = { ...clip, frames, constant: false, mask: 0x000000ff };
    // K3, constant.
    doc.color[10] = { duration: clip.duration, loop: clip.loop, mask: 0, frames: [0x12345678], constant: true };
    const result = applyMaterialAnimations(archive.data, 'item_light', 'lambert2', doc, { archivePath: './item_light.brres' });
    expect(content(decodeMaterialAnimations(result.brres, '', 'lambert2'))).toBe(content(doc));
    const file = noclipAnimations(result.brres).clr0.find((candidate: any) => candidate.name === clip.file);
    const animations = file.matAnimations.find((entry: any) => entry.materialName === 'lambert2').clrAnimations;
    expect([...animations[target].frames]).toEqual(frames);
    expect(animations[target].mask >>> 0).toBe(0xff);
    expect([...animations[10].frames]).toEqual([0x12345678]);
    // The other CLR0 of the archive still has its own entry, unchanged.
    const other = describeAnimationTimebase(archive.data, '').files.filter((candidate) => candidate.kind === 'clr0' && candidate.name !== clip.file);
    expect(other.length).toBeGreaterThan(0);
  });

  it('renames animations with the material, and keeps them for a same-named material in another model', () => {
    const archive = objectArchive('pow_bloc_plane.brres');
    const before = decodeMaterialAnimations(archive.data, '', 'pow_bloc_dark');
    const material = decodeMaterial(archive.data, 'pow_bloc_plane', 'pow_bloc_dark');
    const renamed = applyMaterial(archive.data, 'pow_bloc_plane', 'pow_bloc_dark', { ...material, name: 'pow_dark2' });
    expect(content(decodeMaterialAnimations(renamed.brres, '', 'pow_dark2'))).toBe(content(before));
    expect(content(decodeMaterialAnimations(renamed.brres, '', 'pow_bloc_dark'))).toBe(content(createEmptyMaterialAnimDoc()));
    expect(noclipAnimations(renamed.brres).srt0[0].matAnimations.map((entry: any) => entry.materialName)).toEqual(['pow_dark2']);
    BRRES.parse(slice(renamed.brres));

    // `mat_boxin` is in both models of the fake item box: renaming it in one keeps the old entries.
    const box = objectArchive('itemBoxNiseRtpa.brres');
    const boxAnim = decodeMaterialAnimations(box.data, '', 'mat_boxin');
    const boxMaterial = decodeMaterial(box.data, 'itemBoxNise', 'mat_boxin');
    const boxRenamed = applyMaterial(box.data, 'itemBoxNise', 'mat_boxin', { ...boxMaterial, name: 'mat_boxin_a' });
    expect(content(decodeMaterialAnimations(boxRenamed.brres, '', 'mat_boxin'))).toBe(content(boxAnim));
    expect(content(decodeMaterialAnimations(boxRenamed.brres, '', 'mat_boxin_a'))).toBe(content(boxAnim));

    // A same-named material elsewhere is worth a warning on an animation edit.
    boxAnim.texSrt = boxAnim.texSrt.map((slot) => slot && { ...slot, rotation: { kind: 'constant', value: 45 } });
    const edit = applyMaterialAnimations(box.data, 'itemBoxNise', 'mat_boxin', boxAnim);
    expect(edit.warnings.some((warning) => /stored by material name.*"itemBoxNiseMip"/.test(warning))).toBe(true);

    // The low-level call: a rename onto a name a file already animates keeps that entry.
    const bomb = objectArchive('bombCore.brres');
    const clash = renameMaterialAnimations(bomb.data, 'bombCore', 'bombShk');
    expect(clash.warnings.some((warning) => /already animates a material called "bombShk"/.test(warning))).toBe(true);
    expect(content(decodeMaterialAnimations(clash.brres, '', 'bombShk'))).toBe(content(decodeMaterialAnimations(bomb.data, '', 'bombShk')));
    expect(decodeMaterialAnimations(clash.brres, '', 'bombCore').texSrt.some(Boolean)).toBe(false);
  });

  it('moves a slot to another matching file when `file` asks for it', () => {
    const archive = objectArchive('itemBoxNiseRtpa.brres');
    const doc = decodeMaterialAnimations(archive.data, '', 'mat_boxin');
    const slot = doc.texSrt.findIndex(Boolean);
    expect(doc.texSrt[slot]!.file).toBe('itemBoxNiseMip');
    doc.texSrt[slot] = { ...doc.texSrt[slot]!, file: 'itemBoxNise' };
    const result = applyMaterialAnimations(archive.data, 'itemBoxNise', 'mat_boxin', doc);
    const back = decodeMaterialAnimations(result.brres, '', 'mat_boxin');
    expect(back.texSrt[slot]!.file).toBe('itemBoxNise');
    expect(content(back)).toBe(content(doc));
  });

  it('refuses out-of-range docs', () => {
    const archive = objectArchive('pow_bloc_plane.brres');
    const base = decodeMaterialAnimations(archive.data, '', 'pow_bloc_dark');
    const apply = (doc: GxMaterialAnimDoc) => () => applyMaterialAnimations(archive.data, 'pow_bloc_plane', 'pow_bloc_dark', doc);
    const slot = base.texSrt.findIndex(Boolean);
    const withSlot = (patch: Partial<GxTexSrtAnimDoc>) => {
      const doc = structuredClone(base);
      doc.texSrt[slot] = { ...doc.texSrt[slot]!, ...patch };
      return doc;
    };
    expect(apply(withSlot({ duration: 0 }))).toThrow(GxMaterialError);
    expect(apply(withSlot({ duration: 70000 }))).toThrow(GxMaterialError);
    expect(apply(withSlot({ duration: 1.5 }))).toThrow(GxMaterialError);
    expect(apply(withSlot({ rotation: { kind: 'keys', keys: [] } }))).toThrow(GxMaterialError);
    expect(apply(withSlot({ rotation: { kind: 'constant', value: Number.NaN } }))).toThrow(GxMaterialError);
    expect(apply(withSlot({ rotation: { kind: 'keys', keys: [{ frame: 10, value: 0, tangent: 0 }, { frame: 5, value: 1, tangent: 0 }] } }))).toThrow(/time order/);
    expect(apply({ ...base, pattern: new Array(9).fill(null) })).toThrow(/at most 8 layers/);
    const badColor = structuredClone(base);
    const target = badColor.color.findIndex(Boolean);
    badColor.color[target] = { ...badColor.color[target]!, frames: [1, 2, 3], constant: false };
    expect(apply(badColor)).toThrow(GxMaterialError);
    expect(() => applyMaterialAnimations(archive.data, 'no_model', 'pow_bloc_dark', base)).toThrow(/no model/);
    expect(() => applyMaterialAnimations(archive.data, 'pow_bloc_plane', 'no_material', base)).toThrow(/no material/);
  });
});

describe.skipIf(courses.length === 0)('course models', () => {
  it('a panner moved to a new length and back gives the archive back (Z0 Material.007)', () => {
    for (const archive of courses) {
      const material = listMaterialsIn(archive).find((candidate) => candidate.materialName === 'Material.007');
      if (!material) continue;
      const original = decodeMaterialAnimations(archive.data, material.modelName, material.materialName);
      const doc = structuredClone(original);
      const slot = Math.max(0, doc.texSrt.findIndex(Boolean));
      doc.texSrt[slot] = scroll(77);
      const edited = applyMaterialAnimations(archive.data, material.modelName, material.materialName, doc, { archivePath: './course_model.brres' });
      expect(edited.brres.length).not.toBe(archive.data.length);
      const undone = applyMaterialAnimations(edited.brres, material.modelName, material.materialName, original, { archivePath: './course_model.brres' });
      expect(Buffer.from(undone.brres).equals(Buffer.from(archive.data)), archive.label).toBe(true);
    }
  });

  it('a new file on a course model, removed again, gives the archive back', () => {
    for (const archive of courses) {
      const material = listMaterialsIn(archive).find((candidate) => !decodeMaterialAnimations(archive.data, candidate.modelName, candidate.materialName).texSrt.some(Boolean));
      if (!material) continue;
      const original = decodeMaterialAnimations(archive.data, material.modelName, material.materialName);
      const doc = structuredClone(original);
      doc.texSrt[0] = scroll(123);
      const created = applyMaterialAnimations(archive.data, material.modelName, material.materialName, doc, { archivePath: './course_model.brres' });
      const removed = applyMaterialAnimations(created.brres, material.modelName, material.materialName, original, { archivePath: './course_model.brres' });
      expect(Buffer.from(removed.brres).equals(Buffer.from(archive.data)), archive.label).toBe(true);
    }
  });

  it('edits and removals keep the models and textures in place and aligned', () => {
    for (const archive of courses) {
      const animated = listArchiveMaterials('./course_model.brres', archive.data).models
        .flatMap((model) => model.materials)
        .filter((material) => material.animated && (material.animated.uv || material.animated.color || material.animated.flipbook));
      for (const material of animated.slice(0, 2)) {
        const doc = decodeMaterialAnimations(archive.data, material.modelName, material.materialName);
        const edited = structuredClone(doc);
        edited.texSrt = edited.texSrt.map((slot) => slot && { ...slot, rotation: { kind: 'constant', value: 30 } });
        edited.color = edited.color.map(() => null);
        const result = applyMaterialAnimations(archive.data, material.modelName, material.materialName, edited, { archivePath: './course_model.brres' });
        expect(content(decodeMaterialAnimations(result.brres, '', material.materialName)), archive.label).toBe(content(edited));
        expectAligned(archive.data, result.brres);
        const full = BRRES.parse(slice(result.brres));
        expect(full.tex0.length, archive.label).toBe(BRRES.parse(slice(archive.data)).tex0.length);
      }
    }
  });
});

describe.skipIf(!hasCommon)('live reload binding', () => {
  /** A model instance over the real parsed MDL0, without a GPU: only the material half is real. */
  function makeInstance(bytes: Uint8Array): { instance: any; rres: any } {
    const rres = BRRES.parse(slice(bytes));
    const mdl0 = rres.mdl0[0];
    const fakeModel = {
      mdl0,
      materialData: mdl0.materials.map((material: any) => ({ material, textureMappings: [], materialHacks: undefined })),
      shapeData: mdl0.shapes.map(() => null),
      bindTextureHolder: () => {},
    };
    return { instance: new Render.MDL0ModelInstance(null, fakeModel), rres };
  }

  it('rebinds re-parsed files, by name, with the controllers they had', async () => {
    const { default: AnimationController } = await import(
      // @ts-ignore vendored noclip source sits outside this app's tsconfig surface.
      '../../../vendor/noclip.website/src/AnimationController.js'
    );
    const archive = objectArchive('pow_bloc_plane.brres');
    const { instance, rres } = makeInstance(archive.data);
    const controller = new AnimationController(60);
    instance.bindSRT0(controller, rres.srt0[0]);
    instance.bindCLR0(controller, rres.clr0[0]);
    instance.bindCLR0(null, null);
    expect(instance.editorMaterialAnimationBindings.map((binding: any) => binding.kind)).toEqual(['srt0']);

    const doc = decodeMaterialAnimations(archive.data, '', 'pow_bloc_dark');
    const slot = doc.texSrt.findIndex(Boolean);
    doc.texSrt[slot] = { ...doc.texSrt[slot]!, rotation: { kind: 'constant', value: 90 } };
    const edited = applyMaterialAnimations(archive.data, 'pow_bloc_plane', 'pow_bloc_dark', doc).brres;
    const parsed = BRRES.parseMaterialAnimations(slice(edited));

    const rebound = instance.editorMaterialAnimationBindings.map((binding: any) => ({ ...binding, animation: parsed[binding.kind].find((file: any) => file.name === binding.animation.name) }));
    instance.rebindEditorMaterialAnimations(rebound);
    expect(instance.editorMaterialAnimationBindings).toHaveLength(1);
    expect(instance.editorMaterialAnimationBindings[0].animation).toBe(parsed.srt0[0]);
    expect(instance.editorMaterialAnimationBindings[0].animationController).toBe(controller);

    const materialIndex = instance.materialInstances.findIndex((m: any) => m.materialData.material.name === 'pow_bloc_dark');
    const animator = instance.materialInstances[materialIndex].srt0Animators[slot];
    expect(animator.srt0).toBe(parsed.srt0[0]);
    expect(animator.texData.rotation.frames[0]).toBe(90);
    // The CLR0 that had been unbound stays unbound.
    expect(instance.materialInstances[materialIndex].clr0Animators.every((entry: any) => !entry)).toBe(true);
  });

  it('parseMaterialAnimations reads the same files parse() does', () => {
    for (const name of ['pow_bloc_plane.brres', 'jugemu_lap.brres', 'itemBoxNiseRtpa.brres']) {
      const bytes = objectArchive(name).data;
      const full = BRRES.parse(slice(bytes));
      const only = noclipAnimations(bytes);
      expect(only.srt0).toEqual(full.srt0);
      expect(only.pat0).toEqual(full.pat0);
      expect(only.clr0).toEqual(full.clr0);
    }
  });
});
