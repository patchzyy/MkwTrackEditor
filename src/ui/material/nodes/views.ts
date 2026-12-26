// Every node type's views (cards, Details), from every area. Final: areas add to their own
// `<area>.views.tsx` arrays, never to this file.

import { BUILTIN_NODE_VIEWS } from './builtin.views';
import { LIGHTING_NODE_VIEWS } from './lighting.views';
import { MATH_NODE_VIEWS } from './math.views';
import { ORGANISATION_NODE_VIEWS } from './organisation.views';
import { TEXTURE_NODE_VIEWS } from './texture.views';
import type { NodeViewDef } from './viewTypes';

export * from './viewTypes';

let registry: Map<string, NodeViewDef> | null = null;

function views(): Map<string, NodeViewDef> {
  if (registry) return registry;
  const map = new Map<string, NodeViewDef>();
  for (const def of [...BUILTIN_NODE_VIEWS, ...MATH_NODE_VIEWS, ...LIGHTING_NODE_VIEWS, ...TEXTURE_NODE_VIEWS, ...ORGANISATION_NODE_VIEWS]) {
    if (map.has(def.type)) throw new Error(`Node view registry: node type "${def.type}" is registered twice.`);
    map.set(def.type, def);
  }
  registry = map;
  return map;
}

/** A node type's views, or undefined when it draws only the generic card. */
export function nodeViews(type: string): NodeViewDef | undefined {
  return views().get(type);
}
