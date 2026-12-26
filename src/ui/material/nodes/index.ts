// Every node type's editor half (names, palette, defaults) and every recipe, from every area.
// Final: areas add to their own arrays, never to this file. No React here; the views are `views.ts`.

import { BUILTIN_NODE_UI, BUILTIN_RECIPES } from './builtin';
import { LIGHTING_NODE_UI, LIGHTING_RECIPES } from './lighting';
import { MATH_NODE_UI, MATH_RECIPES } from './math';
import { ORGANISATION_NODE_UI, ORGANISATION_RECIPES } from './organisation';
import { TEXTURE_NODE_UI, TEXTURE_RECIPES } from './texture';
import type { NodeArea, NodeRecipe, NodeUiDef } from './uiRegistry';

export * from './uiRegistry';

interface UiRegistry {
  defs: Map<string, NodeUiDef>;
  areas: Map<string, NodeArea>;
  recipes: NodeRecipe[];
}

let registry: UiRegistry | null = null;

/** Built on first use, so no area file can be read before every area's array exists. */
function ui(): UiRegistry {
  if (registry) return registry;
  const defs = new Map<string, NodeUiDef>();
  const areas = new Map<string, NodeArea>();
  const add = (area: NodeArea, list: readonly NodeUiDef[]) => {
    for (const def of list) {
      if (defs.has(def.type)) throw new Error(`Node editor registry: node type "${def.type}" is registered twice.`);
      defs.set(def.type, def);
      areas.set(def.type, area);
    }
  };
  add('builtin', BUILTIN_NODE_UI);
  add('math', MATH_NODE_UI);
  add('lighting', LIGHTING_NODE_UI);
  add('texture', TEXTURE_NODE_UI);
  add('organisation', ORGANISATION_NODE_UI);
  const recipes = [...BUILTIN_RECIPES, ...MATH_RECIPES, ...LIGHTING_RECIPES, ...TEXTURE_RECIPES, ...ORGANISATION_RECIPES];
  const ids = new Set<string>();
  for (const recipe of recipes) {
    if (ids.has(recipe.id)) throw new Error(`Node editor registry: recipe "${recipe.id}" is registered twice.`);
    ids.add(recipe.id);
  }
  registry = { defs, areas, recipes };
  return registry;
}

/** The editor half of a node type, or undefined for a type this build does not know. */
export function nodeUi(type: string): NodeUiDef | undefined {
  return ui().defs.get(type);
}

/** Every registered type's editor half, built-ins first. */
export function allNodeUis(): NodeUiDef[] {
  return [...ui().defs.values()];
}

/** Which area registered a type (for the hotkey reservation check). */
export function nodeUiArea(type: string): NodeArea | undefined {
  return ui().areas.get(type);
}

/** Every recipe, from every area. */
export function allRecipes(): NodeRecipe[] {
  return [...ui().recipes];
}
