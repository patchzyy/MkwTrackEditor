// Lighting, the Material output and material attributes, compiler half.
//
// This area's own file: add node types here (and in files this one imports) without touching any
// shared file. See `registry.ts` for the recipe — augment `GraphNodeTypeMap`, then add a
// `defineNodeCore({...})` entry to the array below. `nodes/index.ts` already includes it.

import type { NodeCoreDef } from './registry';

export const LIGHTING_NODE_CORES: readonly NodeCoreDef[] = [];
