// The Material node's Unreal half: Shading Model, Emissive and Light boost, lowered to plain nodes.
//
//   Lit:    final = (Base Color × lighting + Emissive) × Light boost
//   Unlit:  final =  Colour + Emissive
//
// where "lighting" is what the material's lighting channel 1 hands the TEV (the vertex colours, the
// track's light on them, or a flat colour: the Lighting category in Details decides). The pass
// rewrites the Material node's colour input into the nodes an author would otherwise have wired
// by hand — a Multiply by a Vertex colour node, an Add, a Scale — and the compiler's usual fusion
// turns them into one stage wherever the operands allow (Texture → Base Color is one stage,
// `TEXC × RASC`, exactly like the unlit pass-through it replaces).
//
// A Material node the decompiler lifted (`liftLitOutput`, decompileOutput.ts) carries the ids of
// the nodes it came from and the stage they made; the rebuilt nodes take those ids, so they pair
// with the stage's alpha half again, and that stage template, so the stage comes back byte-exact.
//
// Pure, and the graph itself comes back when there is nothing to do: an unlit Material node with
// nothing in Emissive, which is every graph saved before this existed.

import * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import type { CompilePass } from './compilePass';
import type { GraphEdge, GraphInlineLiteral, GraphNode, GraphOutputNode, ShaderGraph } from './types';

export interface ExpandOutputResult {
  graph: ShaderGraph;
  /** Every node this pass made, mapped to the Material node, for diagnostics and stage maps. */
  origin: Map<string, string>;
  /** Wires this pass re-made from one on the canvas (what fed a Material pin), by new id. */
  edgeOrigin: Map<string, string>;
}

function incoming(graph: ShaderGraph, nodeId: string, socket: string): GraphEdge | undefined {
  return graph.edges.find((edge) => edge.to.node === nodeId && edge.to.socket === socket);
}

/** True when the Material node asks for anything this pass has to lower. */
export function outputNeedsExpansion(graph: ShaderGraph): boolean {
  const output = graph.nodes.find((node): node is GraphOutputNode => node.type === 'output');
  if (!output) return false;
  if (output.shadingModel === 'lit') return true;
  const emissive = output.inputValues?.emissive;
  return incoming(graph, output.id, 'emissive') !== undefined || (emissive !== undefined && emissive !== 0);
}

/**
 * Compile pipeline pass 2 (`compilePipeline.ts`). Returns the same graph when the Material node
 * asks for nothing, and records every node it makes as coming from the Material node.
 */
export const expandOutput: CompilePass = (graph, ctx) => {
  const { graph: next, origin, edgeOrigin } = expandOutputGraph(graph);
  for (const [id, from] of origin) ctx.origin.set(id, from);
  for (const [id, from] of edgeOrigin) ctx.edgeOrigin.set(id, from);
  return next;
};

/** The pass itself, without the pipeline's context: the rewritten graph and where each new node came from. */
export function expandOutputGraph(graph: ShaderGraph): ExpandOutputResult {
  const origin = new Map<string, string>();
  const edgeOrigin = new Map<string, string>();
  if (!outputNeedsExpansion(graph)) return { graph, origin, edgeOrigin };
  const output = graph.nodes.find((node): node is GraphOutputNode => node.type === 'output')!;
  const lit = output.shadingModel === 'lit';

  const takenIds = new Set(graph.nodes.map((node) => node.id));
  const takenEdges = new Set(graph.edges.map((edge) => edge.id));
  /** The decompiled id when it is free, else a fresh one with no stage group. */
  const nodeId = (preferred: string | undefined, fallback: string): string => {
    let id = preferred !== undefined && !takenIds.has(preferred) ? preferred : fallback;
    for (let n = 1; takenIds.has(id); n++) id = `${fallback}${n}`;
    takenIds.add(id);
    origin.set(id, output.id);
    return id;
  };
  const edgeId = (base: string): string => {
    let id = base;
    for (let n = 1; takenEdges.has(id); n++) id = `${base}${n}`;
    takenEdges.add(id);
    return id;
  };

  const added: GraphNode[] = [];
  const edges: GraphEdge[] = graph.edges.filter((edge) => !(edge.to.node === output.id && (edge.to.socket === 'color' || edge.to.socket === 'emissive')));
  const wire = (from: { node: string; socket: string }, to: string, socket: string, copiedFrom?: string) => {
    const id = edgeId(`__out_${to}_${socket}`);
    edges.push({ id, from: { ...from }, to: { node: to, socket } });
    if (copiedFrom !== undefined) edgeOrigin.set(id, copiedFrom);
  };
  /** Feeds `socket` of `node` with what fed the Material node's `pin`: its wire or its typed value. */
  const feed = (pin: 'color' | 'emissive', node: GraphNode, socket: string, fallback: GraphInlineLiteral) => {
    const edge = incoming(graph, output.id, pin);
    if (edge) {
      wire(edge.from, node.id, socket, edge.id);
      return;
    }
    node.inputValues = { ...node.inputValues, [socket]: output.inputValues?.[pin] ?? fallback };
  };
  const template = output.litStage ? output.stageTemplate : undefined;
  const withTemplate = <T extends GraphNode>(node: T): T => (template ? { ...node, stageTemplate: { ...template } } : node);

  const emissiveEdge = incoming(graph, output.id, 'emissive');
  const emissiveValue = output.inputValues?.emissive;
  const hasEmissive = emissiveEdge !== undefined || (emissiveValue !== undefined && emissiveValue !== 0);
  const ids = output.litStage?.ids;
  let top: GraphNode;

  if (lit) {
    const lightingInput = output.litStage?.lightingInput ?? 'b';
    const baseInput = lightingInput === 'a' ? 'b' : 'a';
    const light: GraphNode = { id: nodeId(undefined, '__out_lighting'), type: 'vertexColor', channel: GX.RasColorChannelID.COLOR0A0, x: output.x, y: output.y };
    const multiply = withTemplate<GraphNode>({ id: nodeId(hasEmissive ? ids?.inner : ids?.root, '__out_lit'), type: 'multiply', x: output.x, y: output.y });
    added.push(light, multiply);
    wire({ node: light.id, socket: 'rgb' }, multiply.id, lightingInput);
    feed('color', multiply, baseInput, 0);
    top = multiply;
    if (hasEmissive) {
      const add = withTemplate<GraphNode>({ id: nodeId(ids?.root, '__out_emissive'), type: 'add', x: output.x, y: output.y });
      added.push(add);
      feed('emissive', add, 'a', 0);
      wire({ node: multiply.id, socket: 'out' }, add.id, 'b');
      top = add;
    }
    const boost = output.lightingScale ?? 1;
    if (boost !== 1) {
      const scale = withTemplate<GraphNode>({ id: nodeId(ids?.scale, '__out_boost'), type: 'scale', scale: boost, bias: 0, clamp: true, x: output.x, y: output.y });
      added.push(scale);
      wire({ node: top.id, socket: 'out' }, scale.id, 'x');
      top = scale;
    }
  } else {
    // Unlit with a glow: Colour + Emissive, the emissive in the stage's D input.
    const add: GraphNode = { id: nodeId(undefined, '__out_emissive'), type: 'add', x: output.x, y: output.y };
    added.push(add);
    feed('emissive', add, 'a', 0);
    feed('color', add, 'b', 0);
    top = add;
  }

  const inputValues = { ...output.inputValues };
  delete inputValues.color;
  delete inputValues.emissive;
  const plainOutput: GraphNode = { ...output };
  if (Object.keys(inputValues).length > 0) plainOutput.inputValues = inputValues;
  else delete plainOutput.inputValues;
  wire({ node: top.id, socket: 'out' }, output.id, 'color');

  return {
    graph: { ...graph, nodes: [...graph.nodes.map((node) => (node.id === output.id ? plainOutput : node)), ...added], edges },
    origin,
    edgeOrigin,
  };
}
