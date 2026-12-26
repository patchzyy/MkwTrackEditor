import { describe, expect, it } from 'vitest';
import * as library from '../../lib/gxMaterial';
import { createDefaultMaterialDoc, decompileShader } from '../../lib/gxMaterial';
import { autoLayout } from '../material/graphModel';
import { applyLook, detectLook, type MaterialContext } from '../material/looks';
import { getBlendMode, isTwoSided } from '../material/materialSimple';
import { copyLookEdit, lookBadge } from './studioLooks';

const LOOKS = library.SHADER_GRAPH_PRESETS;
const look = (id: string) => LOOKS.find((preset) => preset.id === id)!;

function context(name: string, texture: string, samplers = 1): MaterialContext {
  let doc = createDefaultMaterialDoc(name, samplers);
  doc = { ...doc, samplers: doc.samplers.map((sampler, index) => ({ ...sampler, texture: index === 0 ? texture : `${texture}_${index}` })) };
  return { doc, graph: autoLayout(decompileShader(doc)), animations: library.createEmptyMaterialAnimDoc(), textures: doc.samplers.map((sampler) => ({ name: sampler.texture })) };
}

describe('copy look', () => {
  it('gives the target the same look and settings while it keeps its own texture', () => {
    const source = context('visor', 'visor_tex');
    const glass = applyLook(library, source, look('glass'));
    if (!glass.ok) throw new Error(glass.reason);
    const sourceDoc = glass.edit.doc;
    const target = context('window', 'window_tex');

    const result = copyLookEdit(library, { doc: sourceDoc, graph: glass.edit.graph!, look: look('glass') }, target);
    if (!result.ok) throw new Error(result.reason);
    expect(detectLook(result.edit.graph, result.edit.doc, LOOKS)?.id).toBe('glass');
    expect(result.edit.doc.samplers[0].texture).toBe('window_tex');
    expect(getBlendMode(result.edit.doc)).toBe(getBlendMode(sourceDoc));
    expect(isTwoSided(result.edit.doc)).toBe(isTwoSided(sourceDoc));
    expect(result.edit.doc.konstColors).toEqual(sourceDoc.konstColors);
  });

  it('copies a graph that matches no look, keeping the target textures layer by layer', () => {
    const source = context('decal', 'paint', 2);
    const target = context('door', 'door_paint', 2);
    const result = copyLookEdit(library, { doc: source.doc, graph: source.graph!, look: null }, target);
    if (!result.ok) throw new Error(result.reason);
    expect(result.edit.doc.samplers.map((sampler) => sampler.texture)).toEqual(['door_paint', 'door_paint_1']);
    expect(result.edit.status).toContain('decal');
  });

  it('gives a material that matches no look no badge', () => {
    expect(lookBadge(null)).toBe('');
    expect(lookBadge(look('glass'))).toBe(look('glass').title);
  });
});
