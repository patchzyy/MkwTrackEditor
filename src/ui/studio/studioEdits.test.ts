import { describe, expect, it } from 'vitest';
import * as library from '../../lib/gxMaterial';
import { listMaterialsIn, listPreviewDummyArchives } from '../../lib/gxMaterial/materialFixtures.testdata';
import { calcTex0DataSize } from '../../lib/tex0Codec';
import { patchBrresTexture } from '../../lib/tex0Brres';
import { patchSampler } from '../material/materialDoc';
import { animationWarning, prepareStudioEdit, shaderChanged } from './studioEdits';
import { describeStudioTextures, encodeStudioReplacement } from './studioTextures';

const image = { width: 1, height: 1, pixels: new Uint8Array([255, 0, 0, 255]) };

describe('Studio edits', () => {
  it('distinguishes layout and exposed names from shader and wiring changes', () => {
    const graph = library.SHADER_GRAPH_PRESETS.find((entry) => entry.id === 'scrolling')!.graph;
    const nodes = graph.nodes.map((node) => ({ ...node, x: node.x + 5, label: 'New label', parameter: { name: 'New name' } }));
    expect(shaderChanged(graph, { ...graph, nodes })).toBe(false);
    expect(shaderChanged(graph, { ...graph, edges: graph.edges.slice(1) })).toBe(true);
    const faster = graph.nodes.map((node) => node.type === 'panner' ? { ...node, speedU: node.speedU + 1 } : node);
    expect(shaderChanged(graph, { ...graph, nodes: faster })).toBe(true);
  });

  it('distinguishes a missing animation file from retiming an existing one', () => {
    expect(animationWarning('Objects only play the animation files their code asks for, usually the one named after the model.')).toContain('may not play in game');
    expect(animationWarning('This object only plays the animation files it already has, and none of them is 60 frames.')).toContain('speed or looping');
    expect(animationWarning('Another material has the same name.')).toBeNull();
  });

  it('keeps the original dimensions and mip chain unless an explicit size is chosen', () => {
    const info = {
      name: 'paint', width: 48, height: 20, format: 0xe, formatLabel: 'CMPR', mipCount: 4,
      dataOffset: 0, dataCapacity: 2048, byteLength: 2048, usedBy: [],
    };
    const original = encodeStudioReplacement(image, info);
    expect(original).toMatchObject({ width: 48, height: 20, mipCount: 4, format: 0xe });
    expect(original.data.length).toBe(calcTex0DataSize(0xe, 48, 20, 4));
    expect(encodeStudioReplacement(image, info, { width: 2, height: 2 })).toMatchObject({ width: 2, height: 2, mipCount: 2 });
  });

  it('imports and assigns a texture in a single archive update and refreshes its users', () => {
    const fixture = listPreviewDummyArchives().flatMap(listMaterialsIn).find((entry) =>
      library.decodeMaterial(entry.data, entry.modelName, entry.materialName).samplers.length > 0,
    )!;
    const ref = { ...fixture, archivePath: fixture.label };
    const before = library.decodeMaterial(fixture.data, fixture.modelName, fixture.materialName);
    const texture = library.encodeReflectionMap('chrome');
    const next = patchSampler(before, 0, { texture: texture.name });
    const result = prepareStudioEdit(library, fixture.data, ref, before, null, next, null, [texture]);
    const summary = result.listing!.models.find((model) => model.modelName === ref.modelName)!.materials.find((material) => material.materialName === ref.materialName)!;
    expect(summary.textures).toContain(texture.name);
    const info = describeStudioTextures(result.brres, result.listing).get(texture.name)!;
    const replacement = encodeStudioReplacement(image, info);
    const replaced = patchBrresTexture(result.brres, texture.name, { ...replacement, pixelData: replacement.data });
    expect(replaced.length).toBe(result.brres.length);
    expect(describeStudioTextures(replaced, result.listing).get(texture.name)).toEqual(info);
    expect(describeStudioTextures(fixture.data, null).has(texture.name)).toBe(false);
    const missing = patchSampler(before, 0, { texture: 'missing_forever' });
    expect(() => prepareStudioEdit(library, fixture.data, ref, before, null, missing, null, [texture])).toThrow(/missing_forever/);
    expect(describeStudioTextures(fixture.data, null).has(texture.name)).toBe(false);
  });
});
