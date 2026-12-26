// Flattening: two compile-pipeline passes (see `compilePipeline.ts`) that rewrite what exists only
// for the author.
//
// - `flattenReroutes` (pass 1). Organisation nodes (reroutes, named reroutes) carry a wire somewhere
//   else. They are spliced out: whatever feeds them is wired straight into whatever they feed, and
//   the wire keeps the id of its last segment, the one entering the consumer, so a diagnostic about
//   it still lands on a wire that is on the canvas.
// - `expandMacros` (pass 3). A node whose registry entry has `expand` stands for a few other nodes.
//   It is replaced by its expansion, and every inner node is recorded as coming from the macro, so
//   a message, a stage cost or a texture coordinate reported for an inner node is reported for the
//   node the author placed. Expansions may contain further macros and reroutes.
//
// Both return the *same object* when there is nothing to do. Decompiled graphs contain neither
// kind of node, which is why flattening cannot disturb the retail round trip.

import { createCompilePassContext, edgeOriginOf, originOf, type CompilePass, type CompilePassContext } from './compilePass';
import { acceptsInlineValue, inlineInputValue, withInlineValue } from './graphLiterals';
import { graphNodeSpec, nodeCore, ROUTE_NODE_TYPES, type ExpandContext, type GraphExpansion } from './nodes';
import type { GraphDiagnostic, GraphEdge, GraphNode, GxMaterialDoc, ShaderGraph } from './types';

/** How deep macros may nest before the graph is refused; deeper is a macro that expands into itself. */
const MAX_EXPANSION_ROUNDS = 16;

/** Whether either flattening pass would change anything. */
export function needsFlatten(graph: ShaderGraph): boolean {
  return graph.nodes.some((node) => ROUTE_NODE_TYPES.has(node.type) || nodeCore(node.type)?.expand !== undefined);
}

// ------------------------------------------------------------------------------ routes

/** Pass 1: splices reroutes and named reroutes out of the graph. */
export const flattenReroutes: CompilePass = (graph, ctx) => {
  if (!graph.nodes.some((node) => ROUTE_NODE_TYPES.has(node.type))) return graph;
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const incoming = new Map<string, GraphEdge>();
  for (const edge of graph.edges) {
    const key = `${edge.to.node}|${edge.to.socket}`;
    if (!incoming.has(key)) incoming.set(key, edge);
  }
  const isRoute = (id: string) => ROUTE_NODE_TYPES.has(byId.get(id)?.type ?? '');

  const edges: GraphEdge[] = [];
  const consumed = new Set<string>();
  const looped = new Set<string>();
  for (const edge of graph.edges) {
    if (isRoute(edge.to.node)) continue;
    if (!isRoute(edge.from.node)) {
      edges.push(edge);
      continue;
    }
    consumed.add(edge.from.node);
    const source = resolveRoute(edge.from.node, byId, incoming, new Set());
    if (source === 'loop') {
      looped.add(edge.from.node);
      continue;
    }
    // Nothing upstream: the consumer's input is simply unwired, and reads its inline value.
    if (source) edges.push({ ...edge, from: { node: source.node, socket: source.socket } });
  }

  for (const id of looped) {
    ctx.diagnostics.push({ severity: 'error', message: 'These reroutes feed each other in a loop.', nodeId: originOf(ctx, id) });
  }
  const readDeclarations = new Set<string>();
  for (const id of consumed) {
    const node = byId.get(id);
    if (node?.type === 'namedReroute') readDeclarations.add(node.id);
    if (node?.type !== 'namedRerouteUsage') continue;
    if (byId.get(node.declaration)?.type === 'namedReroute') {
      readDeclarations.add(node.declaration);
    } else {
      ctx.diagnostics.push({
        severity: 'warning',
        message: 'The named reroute this reads is gone, so it reads nothing. Pick another one, or delete this node.',
        nodeId: originOf(ctx, node.id),
      });
    }
  }
  // A declaration something reads (directly or through a usage) with nothing wired into it.
  for (const id of readDeclarations) {
    if (incoming.has(`${id}|in`)) continue;
    ctx.diagnostics.push({
      severity: 'warning',
      message: 'Nothing is wired into this named reroute, so whatever reads it reads nothing.',
      nodeId: originOf(ctx, id),
    });
  }
  return { ...graph, nodes: graph.nodes.filter((node) => !ROUTE_NODE_TYPES.has(node.type)), edges };
};

/** Where a route node's value comes from, or null when nothing feeds it. */
function resolveRoute(
  nodeId: string,
  byId: ReadonlyMap<string, GraphNode>,
  incoming: ReadonlyMap<string, GraphEdge>,
  seen: Set<string>,
): { node: string; socket: string } | 'loop' | null {
  if (seen.has(nodeId)) return 'loop';
  seen.add(nodeId);
  const node = byId.get(nodeId);
  if (!node) return null;
  if (node.type === 'namedRerouteUsage') {
    const declaration = byId.get(node.declaration);
    return declaration?.type === 'namedReroute' ? resolveRoute(declaration.id, byId, incoming, seen) : null;
  }
  const edge = incoming.get(`${nodeId}|in`);
  if (!edge) return null;
  const from = byId.get(edge.from.node);
  if (from && ROUTE_NODE_TYPES.has(from.type)) return resolveRoute(from.id, byId, incoming, seen);
  return edge.from;
}

// ------------------------------------------------------------------------------ macros

/** Pass 3: replaces every node whose registry entry has `expand()` by its expansion. */
export const expandMacros: CompilePass = (graph, ctx) => {
  const isMacro = (node: GraphNode) => nodeCore(node.type)?.expand !== undefined;
  if (!graph.nodes.some(isMacro)) return graph;
  let current = graph;
  for (let round = 0; ; round++) {
    const macros = current.nodes.filter(isMacro);
    if (macros.length === 0) break;
    if (round >= MAX_EXPANSION_ROUNDS) {
      for (const macro of macros) {
        ctx.diagnostics.push({ severity: 'error', message: 'This node keeps expanding into itself, so it cannot be built.', nodeId: originOf(ctx, macro.id) });
      }
      break;
    }
    const before = current;
    for (const macro of macros) current = expandMacro(current, macro, ctx);
    if (current === before) break;
    // An expansion may itself use reroutes.
    current = flattenReroutes(current, ctx);
  }
  return current;
};

function expandMacro(graph: ShaderGraph, macro: GraphNode, ctx: CompilePassContext): ShaderGraph {
  const core = nodeCore(macro.type);
  if (!core?.expand) return graph;
  const origin = originOf(ctx, macro.id);
  const wired = new Set(graph.edges.filter((edge) => edge.to.node === macro.id).map((edge) => edge.to.socket));
  const expandContext: ExpandContext = {
    id: (local) => `${macro.id}::${local}`,
    isWired: (socket) => wired.has(socket),
    inlineValue: (socket) => inlineInputValue(macro, socket),
    material: ctx.material,
  };
  let expansion: GraphExpansion | null;
  try {
    expansion = core.expand(macro as never, expandContext);
  } catch (error) {
    ctx.diagnostics.push({
      severity: 'error',
      message: `This node could not be built: ${error instanceof Error ? error.message : String(error)}`,
      nodeId: origin,
    });
    return graph;
  }
  if (!expansion) return graph;

  const inner = new Map<string, GraphNode>();
  for (const node of expansion.nodes) {
    inner.set(node.id, node);
    ctx.origin.set(node.id, origin);
  }

  // An unwired outer input still means something: the value typed into the macro, else its
  // default. Every inner input it maps to reads that value.
  for (const input of graphNodeSpec(macro.type).inputs) {
    if (wired.has(input.name) || input.default === undefined) continue;
    const value = inlineInputValue(macro, input.name);
    for (const target of expansion.inputs[input.name] ?? []) {
      const node = inner.get(target.node);
      if (node && acceptsInlineValue(node, target.socket)) inner.set(node.id, withInlineValue(node, target.socket, value));
    }
  }

  const edges: GraphEdge[] = [];
  for (const edge of graph.edges) {
    if (edge.to.node === macro.id) {
      if (edge.from.node === macro.id) continue;
      const targets = expansion.inputs[edge.to.socket] ?? [];
      targets.forEach((target, index) => {
        const id = index === 0 ? edge.id : `${edge.id}::${index}`;
        if (index > 0) ctx.edgeOrigin.set(id, edgeOriginOf(ctx, edge.id));
        edges.push({ id, from: edge.from, to: { node: target.node, socket: target.socket } });
      });
      continue;
    }
    if (edge.from.node === macro.id) {
      const output = expansion.outputs[edge.from.socket];
      if (!output) {
        ctx.diagnostics.push({
          severity: 'warning',
          message: `This node does not provide "${edge.from.socket}", so that wire carries nothing.`,
          nodeId: origin,
          edgeId: edgeOriginOf(ctx, edge.id),
        });
        continue;
      }
      edges.push({ ...edge, from: { node: output.node, socket: output.socket } });
      continue;
    }
    edges.push(edge);
  }
  edges.push(...expansion.edges);

  // The inner nodes take the macro's place in the list, so nothing that walks nodes in order sees
  // the graph reshuffled.
  const nodes = [...graph.nodes];
  nodes.splice(nodes.findIndex((node) => node.id === macro.id), 1, ...inner.values());
  return { ...graph, nodes, edges };
}

// ------------------------------------------------------------------------------ convenience

export interface FlattenResult {
  /** The flattened graph; `graph` itself when there was nothing to flatten. */
  graph: ShaderGraph;
  /** Flat node id -> the id of the node on the canvas. Only ids that differ have an entry. */
  nodeOrigin: ReadonlyMap<string, string>;
  /** Flat edge id -> the id of the wire on the canvas, for wires a fan-out had to copy. */
  edgeOrigin: ReadonlyMap<string, string>;
  diagnostics: GraphDiagnostic[];
}

/** Both flattening passes on their own, outside a compile (tests, previews). */
export function flattenGraph(graph: ShaderGraph, material: GxMaterialDoc): FlattenResult {
  const ctx = createCompilePassContext(material);
  const flat = expandMacros(flattenReroutes(graph, ctx), ctx);
  const nodeOrigin = new Map<string, string>();
  for (const id of ctx.origin.keys()) nodeOrigin.set(id, originOf(ctx, id));
  return { graph: flat, nodeOrigin, edgeOrigin: ctx.edgeOrigin, diagnostics: ctx.diagnostics };
}
