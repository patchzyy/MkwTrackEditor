// Looks and the simple controls' graph edits, on fresh materials and on real character and track
// materials: every look applies as one edit, is recognised afterwards, puts its controls in
// Details, and undoing it gives the original bytes back.

import { describe, expect, it } from 'vitest';
import * as library from '../../lib/gxMaterial';
import { addTexture, applyMaterial, createDefaultMaterialDoc, decodeMaterial, decodeMaterialAnimations, decompileShader, describeAnimationTimebase, listArchiveMaterials, type ShaderGraphPreset } from '../../lib/gxMaterial';
import { listCourseArchives, listMaterialsIn, listObjectArchives, listPreviewDummyArchives, type MaterialFixture } from '../../lib/gxMaterial/materialFixtures.testdata';
import { autoLayout } from './graphModel';
import {
  applyLook,
  detectLook,
  findOpacity,
  findTintTarget,
  flatParameters,
  graphShape,
  isLit,
  litEdit,
  motionEdit,
  motionNodeFor,
  opacityEdit,
  parameterEdit,
  readTint,
  tintEdit,
  type MaterialContext,
  type MaterialEdit,
} from './looks';
import { writeMaterialState } from './materialCommit';
import { getBlendMode } from './materialSimple';

const LOOKS = library.SHADER_GRAPH_PRESETS;
const look = (id: string) => LOOKS.find((preset) => preset.id === id)!;

function freshContext(samplers = 1): MaterialContext {
  const doc = createDefaultMaterialDoc('mat', samplers);
  return { doc, graph: autoLayout(decompileShader(doc)), animations: library.createEmptyMaterialAnimDoc(), textures: [{ name: doc.samplers[0].texture }] };
}

function fixtureContext(fixture: MaterialFixture): MaterialContext {
  const doc = decodeMaterial(fixture.data, fixture.modelName, fixture.materialName);
  const animations = decodeMaterialAnimations(fixture.data, fixture.modelName, fixture.materialName);
  const textures = listArchiveMaterials(fixture.label, fixture.data).textures.map((texture) => ({ name: texture.name }));
  return { doc, graph: autoLayout(decompileShader(doc, animations)), animations, timebase: describeAnimationTimebase(fixture.data, fixture.label), textures };
}

function ok(result: ReturnType<typeof applyLook>): MaterialEdit {
  if (!result.ok) throw new Error(result.reason);
  return result.edit;
}

/** What a host does with an edit: add the textures, write the material and its animations. */
function write(fixture: MaterialFixture, ctx: MaterialContext, edit: MaterialEdit): Uint8Array {
  let bytes = fixture.data;
  for (const texture of edit.newTextures ?? []) bytes = addTexture(bytes, { ...texture, format: texture.format as never });
  return writeMaterialState(library, bytes, fixture, edit.doc, edit.animations ?? ctx.animations, edit.animations !== undefined).brres;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const child of Object.values(value as object)) deepFreeze(child);
  }
  return value;
}

function controlsOf(preset: ShaderGraphPreset): string[] {
  return (preset.controls ?? []).filter((name) => name !== 'Edge');
}

describe('applying a look', () => {
  for (const preset of LOOKS) {
    it(`${preset.title}: one edit that is recognised afterwards and shows its controls`, () => {
      const ctx = freshContext();
      const edit = ok(applyLook(library, ctx, preset));
      expect(edit.graph).toBeDefined();
      expect(detectLook(edit.graph, edit.doc, LOOKS)?.id).toBe(preset.id);
      const names = flatParameters({ graph: edit.graph!, doc: edit.doc }).map((parameter) => parameter.name);
      for (const control of controlsOf(preset)) expect(names, control).toContain(control);
      if (preset.attributes?.blendMode) expect(getBlendMode(edit.doc)).toBe(preset.attributes.blendMode);
    });
  }

  it('keeps the main texture', () => {
    const ctx = freshContext();
    const main = ctx.doc.samplers[0].texture;
    for (const preset of LOOKS) {
      const edit = ok(applyLook(library, ctx, preset));
      if (preset.samplerCount > 0) expect(edit.doc.samplers[0].texture, preset.id).toBe(main);
    }
    expect(ok(applyLook(library, ctx, look('water'))).doc.samplers.map((sampler) => sampler.texture)).toEqual([main, main]);
  });

  it('brings a reflection map along only when the archive has none', () => {
    const ctx = freshContext();
    const bundled = ok(applyLook(library, ctx, look('shiny')));
    expect(bundled.newTextures?.map((texture) => texture.name)).toEqual(['mkwte_env_chrome']);
    expect(bundled.doc.samplers[1].texture).toBe('mkwte_env_chrome');
    const own = ok(applyLook(library, { ...ctx, textures: [...ctx.textures, { name: 'chrome_env' }] }, look('shiny')));
    expect(own.newTextures).toBeUndefined();
    expect(own.doc.samplers[1].texture).toBe('chrome_env');
  });

  it('leaves the material it was given alone', () => {
    const ctx = deepFreeze(freshContext());
    for (const preset of LOOKS) expect(() => applyLook(library, ctx, preset)).not.toThrow();
  });

  it('tells Standard from Cutout by the blend, and keeps Standard when only the blend changed', () => {
    const ctx = freshContext();
    const cutout = ok(applyLook(library, ctx, look('cutout')));
    expect(detectLook(cutout.graph, cutout.doc, LOOKS)?.id).toBe('cutout');
    const standard = ok(applyLook(library, ctx, look('standard')));
    const additive = { ...standard.doc, blend: { ...standard.doc.blend } };
    expect(detectLook(standard.graph, ok(applyLook(library, ctx, look('light-beam'))).doc, LOOKS)?.id).toBe('standard');
    expect(detectLook(standard.graph, additive, LOOKS)?.id).toBe('standard');
  });

  it('calls a decompiled retail-style graph Custom', () => {
    const ctx = freshContext();
    expect(detectLook(ctx.graph, ctx.doc, LOOKS)).toBeNull();
    expect(graphShape(null)).toBeNull();
  });
});

describe('the simple controls', () => {
  it('tints a material with no tint by splicing one colour slot in, as one edit', () => {
    const ctx = freshContext();
    expect(findTintTarget(ctx).kind).toBe('splice');
    const edit = ok(tintEdit(library, ctx, { r: 1, g: 0, b: 0, a: 1 }));
    expect(edit.graph).toBeDefined();
    expect(edit.doc.tevStages.length).toBe(ctx.doc.tevStages.length + 1);
    const after: MaterialContext = { ...ctx, doc: edit.doc, graph: edit.graph! };
    expect(findTintTarget(after).kind).toBe('parameter');
    expect(readTint(after)).toMatchObject({ r: 1, g: 0, b: 0 });
    // The second change is a plain colour edit: no recompile, no new graph.
    const again = ok(tintEdit(library, after, { r: 0, g: 1, b: 0, a: 1 }));
    expect(again.graph).toBeUndefined();
    expect(again.doc.tevStages).toBe(after.doc.tevStages);
  });

  it('edits a look\'s own tint without touching the shader', () => {
    const ctx = freshContext();
    const standard = ok(applyLook(library, ctx, look('standard')));
    const after: MaterialContext = { ...ctx, doc: standard.doc, graph: standard.graph! };
    const edit = ok(tintEdit(library, after, { r: 0.5, g: 0.5, b: 1, a: 1 }));
    expect(edit.graph).toBeUndefined();
    expect(edit.doc.konstColors[0]).toMatchObject({ r: 0.5, g: 0.5, b: 1 });
  });

  it('says so when every colour slot is taken', () => {
    const ctx = freshContext();
    const graph = {
      ...ctx.graph!,
      nodes: [...ctx.graph!.nodes, ...[0, 1, 2, 3].map((slot) => ({ id: `k${slot}`, type: 'constant' as const, slot, x: 0, y: 0 }))],
    };
    const result = tintEdit(library, { ...ctx, graph }, { r: 1, g: 0, b: 0, a: 1 });
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('4 constant colours') });
  });

  it('preserves the compiler diagnostic when a texture motion fails', () => {
    const reason = 'This shader needs 17 TEV stages. The hardware has 16.';
    const result = motionEdit({
      ...library,
      compileShaderGraph: () => ({ ...library.compileShaderGraph(look('flat').graph, freshContext().doc), ok: false, diagnostics: [{ severity: 'error', message: reason }] }),
    }, freshContext(), 0, 'panner');
    expect(result).toEqual({ ok: false, reason });
  });

  it('adds an opacity control, then edits it in place', () => {
    const ctx = freshContext();
    expect(findOpacity(ctx)).toBeNull();
    const first = ok(opacityEdit(library, ctx, 0.4));
    const after: MaterialContext = { ...ctx, doc: first.doc, graph: first.graph! };
    expect(findOpacity(after)?.value).toMatchObject({ kind: 'scalar' });
    const second = ok(opacityEdit(library, after, 0.8));
    expect(second.graph).toBeUndefined();
    expect(Math.round(second.doc.konstColors[findOpacitySlot(after)].a * 100)).toBe(80);
  });

  it('adds a scroll that animates and exposes its speed', () => {
    const ctx = freshContext();
    const edit = ok(motionEdit(library, ctx, 0, 'panner'));
    expect(edit.animations?.texSrt.some(Boolean)).toBe(true);
    expect(motionNodeFor(edit.graph!, 0, 'panner')).not.toBeNull();
    expect(flatParameters({ graph: edit.graph!, doc: edit.doc }).map((parameter) => parameter.name)).toContain('Scroll speed');
    expect(motionEdit(library, { ...ctx, doc: edit.doc, graph: edit.graph! }, 0, 'panner').ok).toBe(false);
  });

  it('turns the lighting on and off', () => {
    const ctx = freshContext();
    const flat = ok(applyLook(library, ctx, look('flat')));
    const lit = ok(litEdit(library, { ...ctx, doc: flat.doc, graph: flat.graph! }, true));
    expect(isLit(lit.graph!)).toBe(true);
    expect(detectLook(lit.graph, lit.doc, LOOKS)?.id).toBe('standard');
  });

  it('writes a look parameter that lives on a node by recompiling', () => {
    const ctx = freshContext();
    const scrolling = ok(applyLook(library, ctx, look('scrolling')));
    const after: MaterialContext = { ...ctx, doc: scrolling.doc, graph: scrolling.graph!, animations: scrolling.animations ?? ctx.animations };
    const speed = flatParameters(after).find((parameter) => parameter.name === 'Speed')!;
    const edit = ok(parameterEdit(library, after, speed, { kind: 'vector2', x: 0.5, y: 0 }));
    expect(edit.graph).toBeDefined();
    expect(edit.animations).toBeDefined();
  });
});

function findOpacitySlot(ctx: MaterialContext): number {
  const parameter = findOpacity(ctx)!;
  const node = ctx.graph!.nodes.find((entry) => entry.id === parameter.nodeIds[0])!;
  return node.type === 'constant' ? node.slot : -1;
}

// ---------------------------------------------------------------------------------------------
// Real materials
// ---------------------------------------------------------------------------------------------

function realFixtures(): MaterialFixture[] {
  const character = listPreviewDummyArchives().flatMap(listMaterialsIn).slice(0, 1);
  const courses = listCourseArchives(1);
  const track = (courses[0] ? listMaterialsIn(courses[0]) : listObjectArchives(1).flatMap(listMaterialsIn)).slice(0, 1);
  return [...character, ...track];
}

describe('looks on real materials', () => {
  for (const fixture of realFixtures()) {
    for (const preset of LOOKS) {
      it(`${preset.title} on ${fixture.label} ${fixture.materialName}: applies, reads back as the look, undoes to the original bytes`, () => {
        const ctx = fixtureContext(fixture);
        const edit = ok(applyLook(library, ctx, preset));
        const bytes = write(fixture, ctx, edit);
        const reread = decodeMaterial(bytes, fixture.modelName, fixture.materialName);
        expect(reread.tevStages).toEqual(edit.doc.tevStages);
        expect(detectLook(edit.graph, reread, LOOKS)?.id).toBe(preset.id);
        // Every layer that maps by the camera or the light has coordinates to drive it.
        reread.samplers.forEach((sampler, index) => {
          if (sampler.mapMode !== 'texcoord') expect(index, sampler.texture).toBeLessThan(reread.texGens.length);
        });
        // A host's undo puts back the bytes it had: the edit never touched them.
        expect(bytes).not.toBe(fixture.data);
        const undone = writeMaterialState(library, fixture.data, fixture, ctx.doc, ctx.animations, false).brres;
        expect(Array.from(undone)).toEqual(Array.from(fixture.data));
      });
    }

    it(`tints ${fixture.label} ${fixture.materialName} and writes it`, () => {
      const ctx = fixtureContext(fixture);
      const result = tintEdit(library, ctx, { r: 1, g: 0.5, b: 0.5, a: 1 });
      if (!result.ok) {
        expect(result.reason).toMatch(/hardware|4 constant colours/);
        return;
      }
      const reread = decodeMaterial(write(fixture, ctx, result.edit), fixture.modelName, fixture.materialName);
      expect(reread.tevStages).toEqual(result.edit.doc.tevStages);
    });
  }
});
