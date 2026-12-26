// The compile pipeline: what the author drew, rewritten pass by pass into what the TEV compiler
// lowers, then reported back against the graph on the canvas. The order is fixed:
//
//   1. flattenReroutes    graphFlatten.ts     (graph UX)    reroutes and named reroutes spliced out
//   2. expandOutput       outputLowering.ts   (lighting)    the Material output's attributes expanded
//   3. expandMacros       graphFlatten.ts     (registry)    every node with `expand()` replaced
//   4. foldWaves          graphFold.ts        (texture)     wave subtrees folded into baked values
//   5. allocateConstants  graphConstants.ts   (maths)       non-free literals onto real konst slots
//   6. lowerShaderGraph   shaderGraph.ts                    the TEV lowering itself
//   7. finishers, then remap: ids back to the author's, diagnostics deduplicated
//
// A pass is `(graph, ctx) => graph` and returns the *same object* when it has nothing to do. When
// every pass did nothing, the graph is lowered exactly as it was, with no remapping at all: that is
// the retail fast path, and why no pass can disturb `compile(decompile(m)) === m`.
//
// A pass that rewrites nodes records each new node's origin (`ctx.origin`, new id -> the id it
// came from) so messages, stage costs and texture coordinates land on the node the author placed.
// A pass that needs to touch the compiled result (fill konst colours, write animation entries)
// pushes a finisher onto `ctx.finishers`; finishers run after lowering, in the order pushed, on
// a successful compile only.

import { allocateConstants } from './graphConstants';
import { expandMacros, flattenReroutes } from './graphFlatten';
import { foldWaves } from './graphFold';
import { graphNodeSpec } from './nodes';
import { expandOutput } from './outputLowering';
import { lowerShaderGraph } from './shaderGraph';
import { createCompilePassContext, edgeOriginOf, originOf, type CompilePass, type CompilePassContext } from './compilePass';
import type { CompiledShader, GraphCompileContext, GraphDiagnostic, GraphNode, GxMaterialDoc, ShaderGraph } from './types';

export * from './compilePass';

/** The passes before lowering, in their fixed order. */
export const COMPILE_PASSES: ReadonlyArray<{ name: string; run: CompilePass }> = [
  { name: 'flattenReroutes', run: flattenReroutes },
  { name: 'expandOutput', run: expandOutput },
  { name: 'expandMacros', run: expandMacros },
  { name: 'foldWaves', run: foldWaves },
  { name: 'allocateConstants', run: allocateConstants },
];

/**
 * Lowers a graph to TEV stages against the current material: the passes, the TEV compiler, then
 * everything reported against the graph as drawn. Pure and deterministic; never throws.
 */
export function compileShaderGraph(graph: ShaderGraph, material: GxMaterialDoc, context?: GraphCompileContext): CompiledShader {
  const ctx = createCompilePassContext(material, context);
  let flat = graph;
  for (const pass of COMPILE_PASSES) flat = pass.run(flat, ctx);

  if (flat === graph && ctx.diagnostics.length === 0 && ctx.finishers.length === 0) {
    return lowerShaderGraph(graph, material, context);
  }
  // Messages name the node on the canvas: an inner node of a macro speaks as the macro.
  const authored = new Map(graph.nodes.map((node) => [node.id, node]));
  const displayName = (node: GraphNode): string => {
    const origin = authored.get(originOf(ctx, node.id)) ?? node;
    return origin.label ?? graphNodeSpec(origin.type).title;
  };
  let compiled = lowerShaderGraph(flat, material, context, displayName);
  const passErrors = ctx.diagnostics.some((entry) => entry.severity === 'error');
  if (compiled.ok && !passErrors) for (const finish of ctx.finishers) compiled = finish(compiled, ctx);
  return remapCompiled(compiled, ctx);
}

/**
 * A compile of the rewritten graph, reported against the graph on the canvas: ids of inner nodes
 * and copied wires become the ids they came from, and the passes' own problems come first.
 */
function remapCompiled(compiled: CompiledShader, ctx: CompilePassContext): CompiledShader {
  const node = (id: string | undefined) => (id === undefined ? undefined : originOf(ctx, id));
  const edge = (id: string | undefined) => (id === undefined ? undefined : edgeOriginOf(ctx, id));
  const seen = new Set<string>();
  const diagnostics: GraphDiagnostic[] = [];
  for (const entry of [...ctx.diagnostics, ...compiled.diagnostics]) {
    const mapped: GraphDiagnostic = { ...entry, nodeId: node(entry.nodeId), edgeId: edge(entry.edgeId) };
    if (mapped.nodeId === undefined) delete mapped.nodeId;
    if (mapped.edgeId === undefined) delete mapped.edgeId;
    const key = `${mapped.severity}|${mapped.message}|${mapped.nodeId ?? ''}|${mapped.edgeId ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    diagnostics.push(mapped);
  }
  const ok = compiled.ok && !diagnostics.some((entry) => entry.severity === 'error');
  const result: CompiledShader = { ...compiled, diagnostics, ok };
  if (!ok) {
    result.tevStages = [];
    delete result.materialPatch;
    delete result.animations;
    delete result.textureCoordinates;
    delete result.nodeStages;
    return result;
  }
  if (compiled.textureCoordinates) {
    result.textureCoordinates = Object.fromEntries(Object.entries(compiled.textureCoordinates).map(([id, index]) => [node(id)!, index]));
  }
  if (compiled.nodeStages) result.nodeStages = remapNodeLists(compiled.nodeStages, node);
  return result;
}

/** Re-keys a node-id -> number-list map by origin, merging lists that land on one node. */
export function remapNodeLists(lists: Record<string, number[]>, origin: (id: string) => string | undefined): Record<string, number[]> {
  const merged: Record<string, number[]> = {};
  for (const [id, list] of Object.entries(lists)) {
    const key = origin(id) ?? id;
    merged[key] = [...new Set([...(merged[key] ?? []), ...list])].sort((a, b) => a - b);
  }
  return merged;
}
