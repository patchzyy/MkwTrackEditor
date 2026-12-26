// Inline input values: the literal an unwired socket reads, typed into the node itself.
//
// The TEV gives every stage three free constants — zero, a half and one — so a step whose `A`
// input is "0" needs no node at all to say so. An older graph (and an older decompiler) spelled
// that as a separate "Value" node wired into every input that wanted it, which on a real material
// is one node with a dozen wires fanned out across the whole canvas. `inputValues` is the Unreal
// way of saying the same thing, and `foldLiteralNodes` turns the one into the other.
//
// An input can hold any number or a colour, not only the free three (`GraphInlineLiteral`). A value
// the hardware does not give away is placed on a konst colour lane, or one of the fixed fractions,
// by the compile pipeline's `allocateConstants` pass (`graphConstants.ts`); everything here just
// stores and reads it.
//
// Only imports the contract and the node registry, so the editor can use it without pulling in
// the compiler.

import { graphNodeSpec, nodeCore } from './nodes';
import type { GraphInlineColor, GraphInlineLiteral, GraphInlineValue, GraphNode, ShaderGraph } from './types';

/**
 * Does this input read `inputValues[socket]` when nothing is wired to it? Only for node types that
 * say so in the registry (`inlineValues`: the maths steps). The material output's sockets have
 * defaults too, but an unwired output means "this pipeline computes nothing", not "write a
 * constant", so a value typed there would do nothing and the editor should not offer it.
 */
export function acceptsInlineValue(node: Pick<GraphNode, 'type'>, socket: string): boolean {
  if (nodeCore(node.type)?.inlineValues !== true) return false;
  // A texture coordinate is never a literal: an unwired `uv` input means "the texture's own UV set".
  return graphNodeSpec(node.type).inputs.some((input) => input.name === socket && input.type !== 'uv' && input.default !== undefined);
}

/** A colour literal, as opposed to a number. */
export function isInlineColor(value: unknown): value is GraphInlineColor {
  return typeof value === 'object' && value !== null
    && typeof (value as GraphInlineColor).r === 'number' && Number.isFinite((value as GraphInlineColor).r)
    && typeof (value as GraphInlineColor).g === 'number' && Number.isFinite((value as GraphInlineColor).g)
    && typeof (value as GraphInlineColor).b === 'number' && Number.isFinite((value as GraphInlineColor).b);
}

/** A literal a graph may store: a finite number, or a colour of finite numbers. */
export function isInlineLiteral(value: unknown): value is GraphInlineLiteral {
  return (typeof value === 'number' && Number.isFinite(value)) || isInlineColor(value);
}

/** One of the three constants every stage has for free. */
export function isFreeInlineValue(value: unknown): value is GraphInlineValue {
  return value === 0 || value === 0.5 || value === 1;
}

/**
 * What an unwired input reads: the value typed into the node, else the socket's default. Anything
 * that is not a literal at all (a hand-edited or corrupt save) reads as the default.
 */
export function inlineInputValue(node: GraphNode, socket: string): GraphInlineLiteral {
  const typed = node.inputValues?.[socket];
  if (isInlineLiteral(typed)) return typed;
  return graphNodeSpec(node.type).inputs.find((input) => input.name === socket)?.default ?? 0;
}

/**
 * The free constant an input reads, for code that can only spell those (the TEV lowering of an
 * input the pipeline left inline, which it only ever does for the free three): a number snaps to
 * the nearest of 0, ½ and 1, a colour reads its red.
 */
export function freeInlineValue(value: GraphInlineLiteral): GraphInlineValue {
  const number = typeof value === 'number' ? value : value.r;
  return number < 0.25 ? 0 : number < 0.75 ? 0.5 : 1;
}

/**
 * `node` with `inputValues[socket]` set to `value`, or the entry removed when `value` is the
 * socket's default — a default needs no entry, and leaving none keeps saved graphs small and
 * `inputValues` absent on a node that never had a value typed in.
 */
export function withInlineValue<T extends GraphNode>(node: T, socket: string, value: GraphInlineLiteral): T {
  const fallback = graphNodeSpec(node.type).inputs.find((input) => input.name === socket)?.default;
  const next: Partial<Record<string, GraphInlineLiteral>> = { ...node.inputValues };
  if (value === fallback) delete next[socket];
  else next[socket] = typeof value === 'number' ? value : { r: value.r, g: value.g, b: value.b };
  const { inputValues: _previous, ...rest } = node;
  return (Object.keys(next).length > 0 ? { ...rest, inputValues: next } : rest) as T;
}

/**
 * Turns "Value" nodes wired into inputs into inline values on the nodes they feed, and drops a
 * Value node once nothing reads it any more. Only the free values (0, ½, 1) of a Value node that
 * is not a parameter fold — that is what older builds wrote; a Constant an author placed today
 * with any other value is a node they meant to have. A wire into something that does not read
 * inline values — the material output, a raw stage's ordering input — is left alone, and so is the
 * Value node feeding it. Compiling the result gives exactly the stages the input graph did.
 *
 * Pure: returns the input graph itself when there is nothing to fold.
 */
export function foldLiteralNodes(graph: ShaderGraph): ShaderGraph {
  const values = new Map<string, GraphInlineValue>();
  for (const node of graph.nodes) {
    if (node.type === 'value' && isFreeInlineValue(node.value) && node.parameter === undefined) values.set(node.id, node.value);
  }
  if (values.size === 0) return graph;

  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  const typed = new Map<string, GraphNode>();
  const folded = new Set<string>();
  for (const edge of graph.edges) {
    const value = values.get(edge.from.node);
    if (value === undefined) continue;
    const target = typed.get(edge.to.node) ?? nodesById.get(edge.to.node);
    if (!target || !acceptsInlineValue(target, edge.to.socket)) continue;
    typed.set(target.id, withInlineValue(target, edge.to.socket, value));
    folded.add(edge.id);
  }
  if (folded.size === 0) return graph;

  const edges = graph.edges.filter((edge) => !folded.has(edge.id));
  const stillRead = new Set(edges.map((edge) => edge.from.node));
  const nodes = graph.nodes
    .filter((node) => node.type !== 'value' || stillRead.has(node.id) || !wasFoldedFrom(graph, folded, node.id))
    .map((node) => typed.get(node.id) ?? node);
  return { ...graph, nodes, edges };
}

/** A Value node nobody had wired to begin with is the author's, and stays. */
function wasFoldedFrom(graph: ShaderGraph, folded: ReadonlySet<string>, nodeId: string): boolean {
  return graph.edges.some((edge) => edge.from.node === nodeId && folded.has(edge.id));
}

/**
 * The numbers an input means something for, for the editor's number field. A Multiply input goes
 * up to 4 (the step's ×2 / ×4 scale carries the rest), what a Divide divides by from 1/16 to 16;
 * everything else is a colour channel or an alpha, 0..1.
 */
export function inlineLiteralRange(node: Pick<GraphNode, 'type'>, socket: string): { min: number; max: number } {
  if (node.type === 'multiply') return { min: 0, max: 4 };
  if ((node.type as string) === 'divide' && socket === 'b') return { min: 1 / 16, max: 16 };
  return { min: 0, max: 1 };
}
