// Looks across materials: the badge on each material row, and "Copy look to other materials".

import type { GxMaterialDoc, ShaderGraphPreset } from '../../lib/gxMaterial';
import type { EditorShaderGraph } from '../material/graphModel';
import { applyLook, type EditResult, type LookLibrary, type MaterialContext } from '../material/looks';
import { getBlendMode, isTwoSided, setBlendMode, setTwoSided } from '../material/materialSimple';

/**
 * The word on a material row: the look's name. A material that matches no look (most retail ones)
 * gets no word, so a row only speaks up when it says something.
 */
export function lookBadge(look: ShaderGraphPreset | null): string {
  return look?.title ?? '';
}

/**
 * Gives `target` the look of `source`: the same graph with its parameter values, the same colours
 * and the same blend and sidedness, while `target` keeps its own textures (its main texture in the
 * main layers, its second texture as an overlay).
 */
export function copyLookEdit(
  library: LookLibrary,
  source: { doc: GxMaterialDoc; graph: EditorShaderGraph; look: ShaderGraphPreset | null },
  target: MaterialContext,
): EditResult {
  const konstColors = { 0: source.doc.konstColors[0], 1: source.doc.konstColors[1], 2: source.doc.konstColors[2], 3: source.doc.konstColors[3] };
  const preset: ShaderGraphPreset = source.look
    ? { ...source.look, graph: source.graph, konstColors }
    : {
        id: 'copied',
        title: source.doc.name,
        description: '',
        samplerCount: Math.max(1, source.doc.samplers.length),
        graph: source.graph,
        layers: source.doc.samplers.map((_, index) => (index === 0 ? 'main' : 'overlay')),
        konstColors,
      };
  const result = applyLook(library, target, preset);
  if (!result.ok) return result;
  let doc = result.edit.doc;
  const blend = getBlendMode(source.doc);
  if (blend !== 'custom') doc = setBlendMode(doc, blend);
  doc = setTwoSided(doc, isTwoSided(source.doc));
  return { ok: true, edit: { ...result.edit, doc, status: `Copied the look of ${source.doc.name} to ${target.doc.name}.` } };
}
