// The compile pipeline's pass contract: the context every pass shares and the helpers that map
// internal ids back to the canvas. Split out of `compilePipeline.ts` so a pass file can import it
// without importing the pipeline (which imports every pass).

import type { CompiledShader, GraphCompileContext, GraphDiagnostic, GxMaterialDoc, ShaderGraph } from './types';

/**
 * Per-compile state that the areas extend for themselves by module augmentation, so the pipeline
 * never has to know their types:
 *
 *     declare module './compilePass' { interface CompilePassState { konst: KonstAllocator } }
 *
 * The konst allocator (maths area) is expected to live here as `konst`.
 */
export interface CompilePassState {}

export interface CompilePassContext {
  readonly material: GxMaterialDoc;
  /** The animation half's context, when the caller gave one (see `GraphCompileContext`). */
  readonly compileContext?: GraphCompileContext;
  /** Problems found by the passes. Node and edge ids may be internal; remap translates them. */
  readonly diagnostics: GraphDiagnostic[];
  /** Internal node id -> the id it came from. Chains resolve: an expansion of an expansion maps to the canvas. */
  readonly origin: Map<string, string>;
  /** Internal edge id -> the canvas wire it was copied from. */
  readonly edgeOrigin: Map<string, string>;
  /** Area-owned state; see `CompilePassState`. */
  readonly state: Partial<CompilePassState>;
  /** Run after a successful lowering, before remap; each may return a new compiled result. */
  readonly finishers: CompileFinisher[];
}

export type CompilePass = (graph: ShaderGraph, ctx: CompilePassContext) => ShaderGraph;
export type CompileFinisher = (compiled: CompiledShader, ctx: CompilePassContext) => CompiledShader;

export function createCompilePassContext(material: GxMaterialDoc, compileContext?: GraphCompileContext): CompilePassContext {
  return { material, compileContext, diagnostics: [], origin: new Map(), edgeOrigin: new Map(), state: {}, finishers: [] };
}

/** The canvas id an internal node id stands for. */
export function originOf(ctx: CompilePassContext, nodeId: string): string {
  let id = nodeId;
  for (let guard = 0; guard < 64; guard++) {
    const next = ctx.origin.get(id);
    if (next === undefined || next === id) return id;
    id = next;
  }
  return id;
}

/** The canvas id an internal edge id stands for. */
export function edgeOriginOf(ctx: CompilePassContext, edgeId: string): string {
  return ctx.edgeOrigin.get(edgeId) ?? edgeId;
}
