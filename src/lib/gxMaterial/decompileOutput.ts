// Reading "texture × lighting" back as a Lit Material node.
//
// Roughly half of all retail course materials (and most skies) end in one stage that multiplies
// something by the lighting channel — `X × vertex colour`, sometimes plus a glow (`D + X × light`)
// and often brightened (×2: the vertex lighting is painted at half brightness). Unreal says that
// as a Lit material with X in Base Color, the glow in Emissive and the brightening as Light boost,
// and so does this editor: `liftLitOutput` takes a decompiled graph whose colour ends in exactly
// that stage and moves the multiply onto the Material node. `expandOutput` (outputLowering.ts) is
// the inverse, and puts back the same nodes under the same ids, with the same stage template, so
// the stage compiles to exactly what the file had.
//
// Only the *last* stage is ever lifted, and only when the cluster is the whole stage: lighting
// multiplied in earlier (stage 0 `tex × light`, stage 1 `tex2 × prev`) would come back in a
// different order, so it stays an explicit Vertex colour node. The decompiler's tier loop checks
// the round trip regardless and falls back to the unlifted graph when it is not exact.

import * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import type { GraphEdge, GraphInlineLiteral, GraphNode, GraphOutputNode, GxMaterialDoc, GxTevStageDoc, ShaderGraph } from './types';

type GraphLightingScale = NonNullable<GraphOutputNode['lightingScale']>;

// --- Helpers ---------------------------------------------------------------------------------

/** What feeds an input: a wire, or the value typed into it (`undefined` = the socket's default). */
type Feed = { edge: GraphEdge } | { value: GraphInlineLiteral | undefined };

function incoming(graph: ShaderGraph, nodeId: string, socket: string): GraphEdge | undefined {
  return graph.edges.find((edge) => edge.to.node === nodeId && edge.to.socket === socket);
}

function feedOf(graph: ShaderGraph, node: GraphNode, socket: string): Feed {
  const edge = incoming(graph, node.id, socket);
  return edge ? { edge } : { value: node.inputValues?.[socket] };
}

function consumers(graph: ShaderGraph, nodeId: string): number {
  return graph.edges.filter((edge) => edge.from.node === nodeId).length;
}

/** `s3c` → 3, `s3cl` → 3: the stage a decompiled colour-cluster node belongs to. */
function colorClusterStage(node: GraphNode, suffix: '' | 'l' | 's'): number | null {
  const match = new RegExp(`^s(\\d+)c${suffix}$`).exec(node.id);
  return match ? Number(match[1]) : null;
}

/** A plain step: not asked to store anywhere, not a dead result the decompiler kept. */
function isPlainStep(node: GraphNode): boolean {
  return (node as { outputRegister?: unknown }).outputRegister === undefined && node.unusedResult !== true;
}

function isLightingSource(graph: ShaderGraph, edge: GraphEdge | undefined): boolean {
  if (!edge || edge.from.socket !== 'rgb') return false;
  const source = graph.nodes.find((node) => node.id === edge.from.node);
  return source?.type === 'vertexColor' && source.channel === GX.RasColorChannelID.COLOR0A0;
}

/** The stage fields a lit Material node can stand for: one plain clamped add, written to the working slot. */
function isLiftableStage(stage: GxTevStageDoc | undefined): stage is GxTevStageDoc {
  return stage !== undefined
    && stage.colorOp === GX.TevOp.ADD
    && stage.colorBias === GX.TevBias.ZERO
    && stage.colorClamp
    && stage.colorRegId === GX.Register.PREV
    && stage.channelId === GX.RasColorChannelID.COLOR0A0
    && stage.colorInA === GX.CC.ZERO;
}

function lightingScaleOf(node: GraphNode): GraphLightingScale | null {
  if (node.type !== 'scale') return null;
  if (node.bias !== 0 || !node.clamp) return null;
  return node.scale;
}

function freshEdgeId(taken: Set<string>, base: string): string {
  let id = base;
  for (let n = 1; taken.has(id); n++) id = `${base}${n}`;
  taken.add(id);
  return id;
}

// --- The lift --------------------------------------------------------------------------------

/**
 * The same graph with its last colour stage — `[emissive +] base × lighting [× boost]` — moved onto
 * a Lit Material node, or null when the colour does not end that way. Pure; the input graph is not
 * changed.
 *
 * Works on what the decompiler builds (and on a laid-out or tidied copy of it): the stage's colour
 * cluster is found by its ids (`s<N>c`, `s<N>cl`, `s<N>cs`), the lighting by being a Vertex colour
 * node on channel 1. Every node of the cluster has to be read by nothing but the next one up, and
 * the stage has to be the material's last.
 */
export function liftLitOutput(graph: ShaderGraph, material: GxMaterialDoc): ShaderGraph | null {
  const output = graph.nodes.find((node): node is GraphOutputNode => node.type === 'output');
  if (!output || output.shadingModel === 'lit') return null;
  if (incoming(graph, output.id, 'emissive') || output.inputValues?.emissive !== undefined) return null;
  const colorEdge = incoming(graph, output.id, 'color');
  if (!colorEdge || colorEdge.from.socket !== 'out') return null;

  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  let top = byId.get(colorEdge.from.node);
  if (!top || !isPlainStep(top) || consumers(graph, top.id) !== 1) return null;

  // An optional scale on top: the Light boost.
  let scaleNode: GraphNode | null = null;
  let lightingScale: GraphLightingScale = 1;
  if (top.type === 'scale') {
    const scale = lightingScaleOf(top);
    if (scale === null || colorClusterStage(top, 's') === null) return null;
    scaleNode = top;
    lightingScale = scale;
    const below = incoming(graph, top.id, 'x');
    top = below ? byId.get(below.from.node) : undefined;
    if (!top || below?.from.socket !== 'out' || !isPlainStep(top) || consumers(graph, top.id) !== 1) return null;
  }

  // An optional add underneath: the Emissive.
  let addNode: GraphNode | null = null;
  let multiply: GraphNode | undefined = top;
  if (top.type === 'add') {
    if (colorClusterStage(top, '') === null) return null;
    addNode = top;
    const inner = incoming(graph, top.id, 'b');
    multiply = inner ? byId.get(inner.from.node) : undefined;
    if (!multiply || inner?.from.socket !== 'out' || colorClusterStage(multiply, 'l') === null) return null;
    if (!isPlainStep(multiply) || consumers(graph, multiply.id) !== 1) return null;
  }
  if (!multiply || multiply.type !== 'multiply') return null;

  // Everything belongs to one stage, the last one, and that stage is one plain lit multiply.
  const stageIndex = Number(/^s(\d+)c/.exec(multiply.id)?.[1] ?? -1);
  if (stageIndex !== material.tevStages.length - 1) return null;
  for (const node of [scaleNode, addNode, multiply]) {
    if (node && Number(/^s(\d+)c/.exec(node.id)?.[1] ?? -2) !== stageIndex) return null;
  }
  const stage = material.tevStages[stageIndex];
  if (!isLiftableStage(stage)) return null;
  if (addNode === null && stage.colorInD !== GX.CC.ZERO) return null;

  // Exactly one multiply input is the lighting; the other is the Base Color.
  const aEdge = incoming(graph, multiply.id, 'a');
  const bEdge = incoming(graph, multiply.id, 'b');
  const aLit = isLightingSource(graph, aEdge);
  const bLit = isLightingSource(graph, bEdge);
  if (aLit === bLit) return null;
  const lightingInput: 'a' | 'b' = aLit ? 'a' : 'b';
  const lightingEdge = (aLit ? aEdge : bEdge)!;
  const base = feedOf(graph, multiply, aLit ? 'b' : 'a');
  const emissive = addNode ? feedOf(graph, addNode, 'a') : null;

  // Rebuild: drop the cluster (and the lighting card if nothing else reads it), wire the pins.
  const removed = new Set<string>([multiply.id]);
  if (addNode) removed.add(addNode.id);
  if (scaleNode) removed.add(scaleNode.id);
  const lightingCard = lightingEdge.from.node;
  const lightingStillRead = graph.edges.some((edge) => edge.from.node === lightingCard && edge.id !== lightingEdge.id && !removed.has(edge.to.node));
  if (!lightingStillRead) removed.add(lightingCard);

  const edges = graph.edges.filter((edge) => !removed.has(edge.from.node) && !removed.has(edge.to.node) && edge.id !== colorEdge.id);
  const taken = new Set(edges.map((edge) => edge.id));
  const inputValues: Partial<Record<string, GraphInlineLiteral>> = { ...output.inputValues };
  delete inputValues.color;
  delete inputValues.emissive;

  if ('edge' in base) {
    edges.push({ id: freshEdgeId(taken, 'litBase'), from: { ...base.edge.from }, to: { node: output.id, socket: 'color' } });
  } else {
    // A multiply input left at its default reads 1; the Material node's colour defaults to 0.
    inputValues.color = base.value ?? 1;
  }
  if (emissive) {
    if ('edge' in emissive) {
      edges.push({ id: freshEdgeId(taken, 'litEmissive'), from: { ...emissive.edge.from }, to: { node: output.id, socket: 'emissive' } });
    } else if (emissive.value !== undefined && emissive.value !== 0) {
      inputValues.emissive = emissive.value;
    }
  }

  const lifted: GraphOutputNode = {
    ...output,
    shadingModel: 'lit',
    stageTemplate: { ...stage },
    litStage: {
      ids: { root: (addNode ?? multiply).id, ...(addNode ? { inner: multiply.id } : {}), ...(scaleNode ? { scale: scaleNode.id } : {}) },
      lightingInput,
    },
  };
  if (lightingScale !== 1) lifted.lightingScale = lightingScale;
  else delete lifted.lightingScale;
  if (Object.keys(inputValues).length > 0) lifted.inputValues = inputValues;
  else delete lifted.inputValues;

  return {
    ...graph,
    nodes: graph.nodes.filter((node) => !removed.has(node.id)).map((node) => (node.id === output.id ? (lifted as GraphNode) : node)),
    edges,
  };
}
