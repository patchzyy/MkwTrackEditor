// Lighting, the Material output and material attributes, editor half: names, palette places, defaults.
//
// This area's own file. Add a `defineNodeUi({...})` entry per node type to the array below (see
// `uiRegistry.ts`); its cards and Details go in `lighting.views.tsx`, its compiler half in
// `src/lib/gxMaterial/nodes/lighting.ts`. Recipes (palette entries that insert several wired nodes at
// once) go in the second array. `index.ts` already includes both.
//
// The Material node and the Vertex colour node are built-ins (`builtin.ts`), but what they *say* —
// the output's pin names, which follow the Shading Model and the Blend Mode, and the Vertex colour
// node's title, which follows the lighting channel it reads — is this area's, so it lives here and
// `builtin.ts` points at it.

import type { GraphOutputNode, GxMaterialDoc } from '../../../lib/gxMaterial/types';
import { getBlendMode, getLightFrom, isTwoSided, lightingSourceTitle, type BlendModeReading } from '../materialSimple';
import type { NodeRecipe, NodeUiDef } from './uiRegistry';

export const LIGHTING_NODE_UI: readonly NodeUiDef[] = [];

export const LIGHTING_RECIPES: readonly NodeRecipe[] = [];

// ------------------------------------------------------------------------------ the Material node

const BLEND_WORDS: Record<BlendModeReading, string> = {
  opaque: 'Opaque',
  masked: 'Masked',
  translucent: 'Translucent',
  additive: 'Additive',
  modulate: 'Modulate',
  custom: 'Custom blend',
};

/** True when nothing reads the material's alpha: no blending and no holes cut. */
function opacityUnused(doc: GxMaterialDoc | null): boolean {
  return doc !== null && getBlendMode(doc) === 'opaque';
}

/**
 * The Material node's pins as Unreal names them: **Base Color** when Lit (it is multiplied by the
 * light) and plain **Colour** when Unlit, **Emissive**, and an alpha pin named for what the Blend
 * Mode does with it — **Opacity Mask** when masked, **Opacity** when blended, and "not used" when
 * the material is opaque.
 */
export function outputSocketLabels(node: GraphOutputNode, doc: GxMaterialDoc | null): Readonly<Record<string, string>> {
  const mode = doc ? getBlendMode(doc) : null;
  return {
    color: node.shadingModel === 'lit' ? 'Base Color' : 'Colour',
    emissive: 'Emissive',
    alpha: mode === 'masked' ? 'Opacity Mask' : mode === 'opaque' ? 'Opacity (not used)' : 'Opacity',
  };
}

/** The alpha pin does nothing on an opaque material. It can still be wired. */
export function outputSocketDimmed(_node: GraphOutputNode, doc: GxMaterialDoc | null, socket: string): boolean {
  return socket === 'alpha' && opacityUnused(doc);
}

/** "Lit · Masked", "Unlit · Additive": the two choices that shape what the pins mean. */
export function outputCaption(node: GraphOutputNode, doc: GxMaterialDoc | null): string | null {
  if (!doc) return null;
  return `${node.shadingModel === 'lit' ? 'Lit' : 'Unlit'} · ${BLEND_WORDS[getBlendMode(doc)]}`;
}

/** The line on the Material card under its pins. */
export function outputCardLine(node: GraphOutputNode, doc: GxMaterialDoc | null): string {
  const parts: string[] = [];
  if (node.shadingModel === 'lit') {
    const boost = node.lightingScale ?? 1;
    if (boost !== 1) parts.push(`Light ×${boost === 0.5 ? '½' : boost}`);
    const light = doc ? getLightFrom(doc) : null;
    if (light === 'baked') parts.push('vertex lighting');
    else if (light === 'scene' || light === 'sceneBaked') parts.push('track light');
    else if (light === 'flat') parts.push('flat light');
  }
  if (doc && isTwoSided(doc)) parts.push('two-sided');
  return parts.length > 0 ? parts.join(' · ') : 'What the material draws';
}

// ------------------------------------------------------------------------------ the Vertex colour node

/**
 * What a Vertex colour node is, by what its channel hands the graph: "Lighting", "Lit vertex
 * colour", "Vertex colour", "Material colour" (numbered for the second channel). The bump and black
 * sources keep the names `channelName` gives them; `fallback` is that name.
 */
export function vertexColorTitle(channel: number, doc: GxMaterialDoc | null | undefined, fallback: string): string {
  return lightingSourceTitle(doc, channel) ?? fallback;
}
