// The node registry, compiler half: one entry per node type, saying what its sockets are and how
// it compiles. The editor half (titles, palette, cards, Details) is `src/ui/material/nodes/`.
//
// Adding a node type never means editing a shared file:
//
//   1. Declare its interface and add it to `GraphNodeTypeMap` by module augmentation, in your
//      area's file (`nodes/math.ts`, `nodes/lighting.ts`, `nodes/texture.ts`, `nodes/organisation.ts`):
//
//          declare module '../types' {
//            interface GraphNodeTypeMap { oneMinus: GraphOneMinusNode }
//          }
//          export interface GraphOneMinusNode extends GraphNodeBase { type: 'oneMinus' }
//
//   2. Add a `defineNodeCore({...})` entry to that file's exported array. `nodes/index.ts` already
//      concatenates every area's array, so the type is live everywhere at once.
//
//   3. Say how it compiles. Prefer `expand`: rewrite the node into nodes that already exist, and
//      the existing lowering (stage fusion, spills, zipping, coordinate chains) does the rest. Use
//      `lower` only for something no combination of existing nodes can say.
//
// Only imports the contract, so the editor can read sockets without pulling in the compiler.

import type * as GX from '../../../../vendor/noclip.website/src/gx/gx_enum';
import type {
  GraphEdge,
  GraphInlineLiteral,
  GraphInlineValue,
  GraphNode,
  GraphNodeOf,
  GraphNodeSpec,
  GraphNodeType,
  GraphOutputRegister,
  GxMaterialDoc,
} from '../types';

export interface NodeCoreDef<T extends GraphNodeType = GraphNodeType> {
  type: T;
  /** Sockets, and the English fallback title the compiler's messages use. */
  sockets: GraphNodeSpec;
  /**
   * Maths-style typing: every non-`uv` socket takes the type of whatever is wired in first (colour
   * or alpha), and the node is lowered in whichever pipeline reaches it.
   */
  polymorphic?: boolean;
  /** Polymorphic over texture coordinates too: a reroute can carry a `uv` wire. */
  carriesUv?: boolean;
  /** Unwired inputs read `inputValues[socket]`, else the socket's `default` (the 0 / ½ / 1 switch). */
  inlineValues?: boolean;
  /**
   * Lowering it places a step that writes a register (what the spill logic needs to know before
   * walking a sibling subtree). True for the maths steps and the raw stage, and for any `lower`
   * hook that calls `api.stage`.
   */
  emitsStage?: boolean;
  /** Never compiles and is never "not wired to the output" (comments). */
  inert?: boolean;
  /**
   * Rewrites the node into other nodes before lowering (`flattenGraph`). Return null to leave the
   * node as it is (then `lower`, if any, handles it). Expansions may contain further macros.
   */
  expand?(node: GraphNodeOf<T>, ctx: ExpandContext): GraphExpansion | null;
  /** Lowers the node directly, for what no expansion can say. See `NodeLowerApi`. */
  lower?(node: GraphNodeOf<T>, socket: string, api: NodeLowerApi): NodeOperand;
}

/** Typing helper: `defineNodeCore({ type: 'oneMinus', ... })` checks the hooks against the node's interface. */
export function defineNodeCore<T extends GraphNodeType>(def: NodeCoreDef<T>): NodeCoreDef<T> {
  return def;
}

// ---------------------------------------------------------------------------------- expansion

/**
 * What a macro node becomes. Inner node ids must come from `ctx.id(local)` so diagnostics, stage
 * costs and texture coordinates can be traced back to the macro the author placed.
 */
export interface GraphExpansion {
  nodes: GraphNode[];
  /** Wires between inner nodes. Give them ids from `ctx.id` too. */
  edges: GraphEdge[];
  /**
   * Each outer input socket, and the inner input sockets it feeds (it may feed several, or none).
   * When the outer input is unwired, every target receives the macro's inline value for that
   * socket (`inputValues`, else the socket's default) — provided the macro declares a default for
   * it and the target node accepts inline values.
   */
  inputs: Record<string, Array<{ node: string; socket: string }>>;
  /** Each outer output socket, and the inner output socket that provides it. */
  outputs: Record<string, { node: string; socket: string }>;
}

export interface ExpandContext {
  /** A unique id for an inner node or wire: `${macro.id}::${local}`. */
  id(local: string): string;
  /** Whether something is wired into this outer input. */
  isWired(socket: string): boolean;
  /** What this outer input reads while unwired: the typed-in value (a number or a colour), else the socket's default. */
  inlineValue(socket: string): GraphInlineLiteral;
  /** The material being compiled, read-only. */
  material: GxMaterialDoc;
}

// ---------------------------------------------------------------------------------- lowering

/** A lowered value, opaque outside the compiler. */
export interface NodeOperand {
  readonly __nodeOperand: unique symbol;
}

/** How a step computes, beyond its four inputs. Everything defaults to a plain clamped add. */
export interface NodeStageOptions {
  /** `GX.TevOp.ADD` (default), `SUB`, or one of the compare ops (which set bias and scale themselves). */
  op?: GX.TevOp;
  bias?: GX.TevBias;
  scale?: GX.TevScale;
  /** Default: clamped to 0..1. */
  clamp?: boolean;
  /** Where the step leaves its result; default: the node's own `outputRegister`, else the working slot. */
  outputRegister?: GraphOutputRegister;
}

/**
 * What a `lower` hook can ask of the compiler. The pipeline being lowered is `domain`; a node
 * reached from both is lowered once per pipeline. Problems go through `warn` / `error`, which put a
 * badge on the node; an error stops the compile.
 *
 * Expected to grow (allocating a free konst colour for an arbitrary value, say). New members are
 * additions, so a hook written against this version keeps compiling.
 */
export interface NodeLowerApi {
  readonly domain: 'rgb' | 'alpha';
  /** The output socket the consumer reads. */
  readonly socket: string;
  readonly material: GxMaterialDoc;
  /** Lowers whatever is wired into one of this node's inputs (its inline value when unwired). */
  input(socket: string): NodeOperand;
  /** The free hardware constants. In the alpha pipeline ½ and 1 cost a konst selection. */
  literal(value: GraphInlineValue): NodeOperand;
  /** One of the material's four konst colours, or one of the hardware fractions via `colorSel` / `alphaSel`. */
  konst(slot: number, colorSel?: GX.KonstColorSel, alphaSel?: GX.KonstAlphaSel): NodeOperand;
  /**
   * Emits one step: `out = (d ± ((1 - c)·a + c·b) + bias) · scale`, clamped unless told otherwise.
   * Binding conflicts (two textures on one step) are reported for you.
   */
  stage(a: NodeOperand, b: NodeOperand, c: NodeOperand, d: NodeOperand, options?: NodeStageOptions): NodeOperand;
  warn(message: string): void;
  error(message: string): void;
}

// ---------------------------------------------------------------------------------- lookup

/** What `graphNodeSpec` answers for a type nobody registered (a graph saved by a newer build). */
export const UNKNOWN_NODE_SPEC: GraphNodeSpec = Object.freeze({ title: 'Unknown node', inputs: [], outputs: [] });

/** Indexes registry entries by type; a type registered twice is a programming error. */
export function indexRegistry<D extends { type: string }>(defs: readonly D[], what: string): Map<string, D> {
  const map = new Map<string, D>();
  for (const def of defs) {
    if (map.has(def.type)) throw new Error(`${what}: node type "${def.type}" is registered twice.`);
    map.set(def.type, def);
  }
  return map;
}
