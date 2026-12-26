// Per-node preview swatches: what one node's output looks like, drawn on a small square the way
// Unreal draws a preview on each material node.
//
// The node is wired straight into a bare Material node (its upstream kept, everything else
// dropped), the result compiled by the real compiler, and the stages run per pixel by Area 1's
// 8-bit TEV (`runTevProgram8`, Dolphin-exact). So a swatch shows what the hardware computes,
// quirks included, and costs no second evaluator. Textures are sampled nearest-neighbour at the
// layer's static tiling; vertex colour and lighting read white; animations show their first frame.

import { compileShaderGraph } from './compilePipeline';
import { runTevProgram8, type Rgba8 } from './graphEval';
import { graphNodeSpec, isPolymorphicNodeType, ROUTE_NODE_TYPES } from './nodes';
import type { GraphEdge, GraphNode, GxMaterialDoc, ShaderGraph } from './types';

/** Straight RGBA8 pixels, row by row. */
export interface PreviewImage {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
}

export interface NodePreviewOptions {
  /** Side of the square in pixels. Default 32. */
  size?: number;
  /** The decoded image of a layer, by sampler index; null draws that texture white. */
  texture?: (sampler: number) => PreviewImage | null;
}

export interface NodePreview extends PreviewImage {
  /** The node's output was an alpha: the swatch shows it as grey. */
  alpha: boolean;
  /** Which output of the node was previewed. */
  socket: string;
}

/**
 * The graph that previews one output of one node: that node and everything upstream of it, wired
 * into a plain Material node. Null when the node has nothing a swatch can show (a coordinate, a
 * comment, the output itself).
 */
export function previewGraph(graph: ShaderGraph, nodeId: string, socket?: string, into: 'color' | 'alpha' = 'color'): ShaderGraph | null {
  const node = graph.nodes.find((entry) => entry.id === nodeId);
  if (!node || node.type === 'output' || ROUTE_NODE_TYPES.has(node.type)) return null;
  const output = graphNodeSpec(node.type).outputs.find((entry) => (socket ? entry.name === socket : entry.type === 'rgb' || entry.type === 'alpha'));
  if (!output || (output.type !== 'rgb' && output.type !== 'alpha')) return null;
  const keep = upstreamOf(graph, nodeId);
  const resultId = '__preview_output';
  const nodes: GraphNode[] = graph.nodes
    .filter((entry) => keep.has(entry.id) && entry.type !== 'output')
    // A step kept only for the file's sake would add stages of its own; the swatch is this node alone.
    .map((entry) => (entry.unusedResult ? ({ ...entry, unusedResult: undefined } as GraphNode) : entry));
  nodes.push({ id: resultId, type: 'output', x: 0, y: 0 });
  const edges: GraphEdge[] = graph.edges.filter((edge) => keep.has(edge.from.node) && keep.has(edge.to.node));
  edges.push({ id: '__preview_wire', from: { node: nodeId, socket: output.name }, to: { node: resultId, socket: into } });
  return { ...graph, nodes, edges };
}

/** Renders the preview swatch of a node, or null when it has none or its graph does not compile. */
export function renderNodePreview(graph: ShaderGraph, material: GxMaterialDoc, nodeId: string, options: NodePreviewOptions = {}): NodePreview | null {
  const node = graph.nodes.find((entry) => entry.id === nodeId);
  if (!node) return null;
  const output = graphNodeSpec(node.type).outputs.find((entry) => entry.type === 'rgb' || entry.type === 'alpha');
  if (!output) return null;
  // A maths node is a colour or an alpha depending on what reaches it: try colour first.
  const attempts: Array<'color' | 'alpha'> = output.type === 'alpha' ? ['alpha'] : isPolymorphicNodeType(node.type) ? ['color', 'alpha'] : ['color'];
  for (const into of attempts) {
    const preview = previewGraph(graph, nodeId, output.name, into);
    if (!preview) return null;
    const compiled = compileShaderGraph(preview, material);
    if (!compiled.ok || compiled.tevStages.length === 0) continue;
    const image = evaluate(compiled.tevStages, { ...material, konstColors: compiled.konstColors ?? material.konstColors, swapTables: compiled.swapTables ?? material.swapTables }, into === 'alpha', options);
    return { ...image, alpha: into === 'alpha', socket: output.name };
  }
  return null;
}

function evaluate(stages: GxMaterialDoc['tevStages'], material: GxMaterialDoc, alpha: boolean, options: NodePreviewOptions): PreviewImage {
  const size = Math.max(4, Math.min(128, Math.round(options.size ?? 32)));
  const pixels = new Uint8ClampedArray(size * size * 4);
  const images = new Map<number, PreviewImage | null>();
  const imageOf = (sampler: number) => {
    if (!images.has(sampler)) images.set(sampler, options.texture?.(sampler) ?? null);
    return images.get(sampler)!;
  };
  const program = { tevStages: stages, konstColors: material.konstColors, colorRegisters: material.colorRegisters, swapTables: material.swapTables };
  const white: Rgba8 = [255, 255, 255, 255];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const regs = runTevProgram8(program, {
        texture: (texMap, texCoord) => sample(imageOf(texMap), material.texSrts[texCoord] ?? material.texSrts[texMap], u, v),
        raster: () => white,
      });
      const out = regs.prev;
      const offset = (y * size + x) * 4;
      if (alpha) {
        pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = out[3];
      } else {
        pixels[offset] = out[0];
        pixels[offset + 1] = out[1];
        pixels[offset + 2] = out[2];
      }
      pixels[offset + 3] = 255;
    }
  }
  return { width: size, height: size, pixels };
}

/** Nearest texel at (u, v), through the layer's static tiling and offset, repeating. */
function sample(image: PreviewImage | null, srt: GxMaterialDoc['texSrts'][number] | undefined, u: number, v: number): Rgba8 {
  if (!image || image.width === 0 || image.height === 0) return [255, 255, 255, 255];
  const su = u * (srt?.scaleS ?? 1) + (srt?.translateS ?? 0);
  const sv = v * (srt?.scaleT ?? 1) + (srt?.translateT ?? 0);
  const wrap = (value: number) => value - Math.floor(value);
  const tx = Math.min(image.width - 1, Math.floor(wrap(su) * image.width));
  const ty = Math.min(image.height - 1, Math.floor(wrap(sv) * image.height));
  const offset = (ty * image.width + tx) * 4;
  return [image.pixels[offset], image.pixels[offset + 1], image.pixels[offset + 2], image.pixels[offset + 3]];
}

/** The node and everything that feeds it, named reroutes included. */
function upstreamOf(graph: ShaderGraph, nodeId: string): Set<string> {
  const seen = new Set<string>([nodeId]);
  const stack = [nodeId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    const node = graph.nodes.find((entry) => entry.id === id);
    const next = graph.edges.filter((edge) => edge.to.node === id).map((edge) => edge.from.node);
    if (node?.type === 'namedRerouteUsage') next.push(node.declaration);
    for (const from of next) {
      if (seen.has(from)) continue;
      seen.add(from);
      stack.push(from);
    }
  }
  return seen;
}
