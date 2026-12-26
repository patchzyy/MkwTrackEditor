// The looks: every one compiles to valid TEV on a fresh material and on real character and track
// materials, exposes the controls it promises, and survives being written and read back.

import { describe, expect, it } from 'vitest';
import { applyMaterial, decodeMaterial, listArchiveMaterials } from './archive';
import { createDefaultMaterialDoc, createDefaultSampler, createDefaultTexGen, createDefaultTexSrt } from './defaults';
import { applyMaterialAnimations, createEmptyMaterialAnimDoc, decodeMaterialAnimations, describeAnimationTimebase } from './materialAnim';
import { listCourseArchives, listMaterialsIn, listObjectArchives, listPreviewDummyArchives, type MaterialFixture } from './materialFixtures.testdata';
import { validateMaterialDoc } from './materialCodec';
import { SHADER_GRAPH_PRESETS } from './presets';
import { compileShaderGraph } from './shaderGraph';
import { withCompiledShader, type GxMaterialDoc, type ShaderGraphPreset } from './types';

const LOOK_IDS = ['standard', 'flat', 'cutout', 'glass', 'shiny', 'glow', 'light-beam', 'scrolling', 'pulse', 'two-textures', 'water', 'solid-colour', 'lava', 'grass', 'metal', 'sign'];

/** The material a look is compiled against: enough layers, and the look's colour slots filled in. */
function prepare(doc: GxMaterialDoc, preset: ShaderGraphPreset): GxMaterialDoc {
  const samplers = [...doc.samplers];
  const texSrts = [...doc.texSrts];
  const texGens = [...doc.texGens];
  while (samplers.length < preset.samplerCount) {
    samplers.push(createDefaultSampler(samplers[0]?.texture ?? ''));
    texSrts.push(createDefaultTexSrt());
    if (texGens.length < samplers.length) texGens.push(createDefaultTexGen(samplers.length - 1));
  }
  const konstColors = [...doc.konstColors] as GxMaterialDoc['konstColors'];
  for (const [slot, color] of Object.entries(preset.konstColors ?? {})) konstColors[Number(slot)] = { ...color! };
  return { ...doc, samplers, texSrts, texGens, konstColors };
}

/** Colours as the 8-bit values the file stores. */
function bytes255(colors: readonly { r: number; g: number; b: number; a: number }[]): number[][] {
  return colors.map((color) => [color.r, color.g, color.b, color.a].map((channel) => Math.round(channel * 255)));
}

function exposedNames(preset: ShaderGraphPreset): string[] {
  return preset.graph.nodes.flatMap((node) => [node.parameter, ...(node.extraParameters ?? [])].filter(Boolean).map((info) => info!.name));
}

describe('the looks', () => {
  it('matches the gallery order', () => {
    expect(SHADER_GRAPH_PRESETS.map((preset) => preset.id)).toEqual(LOOK_IDS);
  });

  for (const preset of SHADER_GRAPH_PRESETS) {
    describe(preset.title, () => {
      it('compiles cleanly on a fresh material, with and without animation context', () => {
        const doc = prepare(createDefaultMaterialDoc(preset.id, Math.max(1, preset.samplerCount)), preset);
        for (const compiled of [compileShaderGraph(preset.graph, doc), compileShaderGraph(preset.graph, doc, { animations: createEmptyMaterialAnimDoc() })]) {
          expect(compiled.diagnostics).toEqual([]);
          expect(compiled.ok).toBe(true);
          expect(compiled.tevStages.length).toBeGreaterThan(0);
          expect(compiled.tevStages.length).toBeLessThanOrEqual(16);
          expect(() => validateMaterialDoc(withCompiledShader(doc, compiled))).not.toThrow();
        }
      });

      it('exposes every control it lists', () => {
        const names = new Set(exposedNames(preset));
        for (const control of preset.controls ?? []) {
          if (control === 'Edge') continue;
          expect(names, control).toContain(control);
        }
        expect(preset.controls?.length ?? 0).toBeGreaterThan(0);
      });

      it('keeps a colour slot for each colour control', () => {
        for (const node of preset.graph.nodes) {
          if (node.type !== 'constant' || !node.parameter) continue;
          expect(preset.konstColors?.[node.slot as 0 | 1 | 2 | 3], node.parameter.name).toBeDefined();
        }
      });
    });
  }

  it('moves only where it says so', () => {
    for (const preset of SHADER_GRAPH_PRESETS) {
      const doc = prepare(createDefaultMaterialDoc(preset.id, Math.max(1, preset.samplerCount)), preset);
      const compiled = compileShaderGraph(preset.graph, doc, { animations: createEmptyMaterialAnimDoc() });
      const animations = compiled.animations!;
      const moving = animations.texSrt.some(Boolean) || animations.color.some(Boolean) || animations.pattern.some(Boolean);
      expect(moving, preset.id).toBe(preset.animated === true);
    }
  });

  it('reflects with camera-following coordinates', () => {
    const shiny = SHADER_GRAPH_PRESETS.find((preset) => preset.id === 'shiny')!;
    const doc = prepare(createDefaultMaterialDoc('shiny', 2), shiny);
    const compiled = compileShaderGraph(shiny.graph, doc, { animations: createEmptyMaterialAnimDoc() });
    expect(compiled.materialPatch!.samplers[1].mapMode).toBe('envCamera');
  });
});

// ---------------------------------------------------------------------------------------------
// Real materials
// ---------------------------------------------------------------------------------------------

function firstMaterials(): MaterialFixture[] {
  const character = listPreviewDummyArchives().flatMap(listMaterialsIn).slice(0, 2);
  const track = (listCourseArchives(1)[0] ? listMaterialsIn(listCourseArchives(1)[0]) : listObjectArchives(2).flatMap(listMaterialsIn)).slice(0, 2);
  return [...character, ...track];
}

describe('the looks on real materials', () => {
  const fixtures = firstMaterials();

  it('has a character and a track material to try', () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(2);
  });

  for (const fixture of fixtures) {
    for (const preset of SHADER_GRAPH_PRESETS) {
      it(`${preset.title} on ${fixture.label} ${fixture.materialName} writes, reads back and undoes`, () => {
        const original = decodeMaterial(fixture.data, fixture.modelName, fixture.materialName);
        const animations = decodeMaterialAnimations(fixture.data, fixture.modelName, fixture.materialName);
        const timebase = describeAnimationTimebase(fixture.data, fixture.label);
        const doc = prepare(original, preset);
        const compiled = compileShaderGraph(preset.graph, doc, { animations, timebase });
        expect(compiled.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
        expect(compiled.ok).toBe(true);
        const next = withCompiledShader(doc, compiled);

        const written = applyMaterial(fixture.data, fixture.modelName, fixture.materialName, next);
        let bytes = written.brres;
        if (preset.animated && compiled.animations) {
          bytes = applyMaterialAnimations(bytes, fixture.modelName, fixture.materialName, compiled.animations, { archivePath: fixture.label }).brres;
        }
        const reread = decodeMaterial(bytes, fixture.modelName, fixture.materialName);
        expect(reread.tevStages).toEqual(next.tevStages);
        expect(bytes255(reread.konstColors)).toEqual(bytes255(next.konstColors));
        expect(reread.samplers.map((sampler) => sampler.texture)).toEqual(next.samplers.map((sampler) => sampler.texture));
        // The listing still opens, and the graph compiled against what was read back is the same.
        expect(() => listArchiveMaterials(fixture.label, bytes)).not.toThrow();
        const rereadAnimations = decodeMaterialAnimations(bytes, fixture.modelName, fixture.materialName);
        expect(compileShaderGraph(preset.graph, reread, { animations: rereadAnimations, timebase }).tevStages).toEqual(next.tevStages);

        // Undo: the original material written over the edited archive reads back as it was.
        const undone = decodeMaterial(applyMaterial(bytes, fixture.modelName, fixture.materialName, original).brres, fixture.modelName, fixture.materialName);
        expect(undone.tevStages).toEqual(original.tevStages);
        expect(undone.konstColors).toEqual(original.konstColors);
        expect(undone.samplers).toEqual(original.samplers);
      });
    }
  }
});
