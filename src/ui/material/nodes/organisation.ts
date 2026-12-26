// Organisation nodes, editor half: reroutes and named reroutes. They compile to nothing
// (`flattenGraph` splices them out); they exist to keep a big graph readable.
//
// Owned by the graph-UX area. Cards and Details are in `organisation.views.tsx`.

import type { GraphNode, ShaderGraph } from '../../../lib/gxMaterial/types';
import { defineNodeUi, type NodeRecipe, type NodeUiDef } from './uiRegistry';

/** Side of the reroute dot, in graph units. Its pins sit on its left and right edges. */
export const REROUTE_SIZE = 16;

/** Height of the tag-colour strip under a named reroute's pins. */
const TAG_STRIP_HEIGHT = 8;

/**
 * Tag colours a comment or a named reroute can carry, by index (`color` on the node). Plain names,
 * since the index is what is saved.
 */
export const GRAPH_TAG_COLOURS: ReadonlyArray<{ name: string; css: string }> = [
  { name: 'Grey', css: '#8a93a3' },
  { name: 'Blue', css: '#4d8fd6' },
  { name: 'Green', css: '#59a35a' },
  { name: 'Yellow', css: '#d6b84d' },
  { name: 'Orange', css: '#d68a4d' },
  { name: 'Red', css: '#d65a5a' },
  { name: 'Purple', css: '#9a6fd6' },
  { name: 'Teal', css: '#4db8b0' },
];

/** The named reroutes a graph declares, in the order they were added. */
export function namedRerouteDeclarations(graph: ShaderGraph | null | undefined): Array<Extract<GraphNode, { type: 'namedReroute' }>> {
  return (graph?.nodes ?? []).filter((node): node is Extract<GraphNode, { type: 'namedReroute' }> => node.type === 'namedReroute');
}

/** "Named reroute 3": the first such name the graph does not use yet. */
function freshRerouteName(graph: ShaderGraph | null | undefined): string {
  const taken = new Set(namedRerouteDeclarations(graph).map((node) => node.name));
  for (let index = 1; ; index++) {
    const name = `Named reroute ${index}`;
    if (!taken.has(name)) return name;
  }
}

export const ORGANISATION_NODE_UI: readonly NodeUiDef[] = [
  defineNodeUi({
    type: 'reroute',
    title: 'Reroute',
    summary: 'A bend in a wire, to keep a busy graph tidy. Double-click any wire to add one. Never becomes anything in the material.',
    category: 'organisation',
    palette: { group: 'utility', order: 10 },
    keywords: ['reroute', 'knot', 'elbow', 'wire', 'dot'],
    shape: 'dot',
    create: (base) => ({ ...base, type: 'reroute' }),
  }),
  defineNodeUi({
    type: 'namedReroute',
    title: 'Named reroute',
    summary: 'Gives a wire a name, so it can be read anywhere in the graph with a Named reroute usage instead of a long wire.',
    category: 'organisation',
    palette: { group: 'utility', order: 20 },
    keywords: ['named reroute', 'declaration', 'variable', 'wireless', 'send'],
    nodeTitle: (node) => node.name || 'Named reroute',
    bodyHeight: () => TAG_STRIP_HEIGHT,
    create: (base, { graph }) => ({ ...base, type: 'namedReroute', name: freshRerouteName(graph), color: 1 }),
  }),
  defineNodeUi({
    type: 'namedRerouteUsage',
    title: 'Named reroute usage',
    summary: 'Reads a Named reroute by name, as if a wire ran from it. Pick which one in Details.',
    category: 'organisation',
    palette: { group: 'utility', order: 30 },
    keywords: ['named reroute', 'usage', 'variable', 'wireless', 'receive', 'get'],
    nodeTitle: (node, graph) => {
      const declaration = graph?.nodes.find((entry) => entry.id === node.declaration);
      return declaration?.type === 'namedReroute' ? declaration.name || 'Named reroute' : 'Named reroute (missing)';
    },
    caption: () => 'usage',
    bodyHeight: () => TAG_STRIP_HEIGHT,
    // Reads the newest declaration; Details switches it.
    create: (base, { graph }) => ({ ...base, type: 'namedRerouteUsage', declaration: namedRerouteDeclarations(graph).at(-1)?.id ?? '' }),
  }),
];

/** Palette entries that insert several wired nodes at once. */
export const ORGANISATION_RECIPES: readonly NodeRecipe[] = [];
