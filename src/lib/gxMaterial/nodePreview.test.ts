import { describe, expect, it } from 'vitest';
import { createDefaultMaterialDoc, createDefaultSampler } from './defaults';
import { previewGraph, renderMaterialPreview, renderNodePreview, type PreviewImage } from './nodePreview';
import type { GraphNode, GxMaterialDoc, ShaderGraph } from './types';

const at = { x: 0, y: 0 };

function graphOf(nodes: GraphNode[], edges: Array<[string, string, string, string]>): ShaderGraph {
  return { version: 2, nodes, edges: edges.map(([from, socket, to, input], index) => ({ id: `e${index}`, from: { node: from, socket }, to: { node: to, socket: input } })) };
}

function material(): GxMaterialDoc {
  const doc = createDefaultMaterialDoc('m');
  doc.konstColors[0] = { r: 1, g: 0.5, b: 0, a: 1 };
  return { ...doc, samplers: [createDefaultSampler('stripes')] };
}

/** Two texels: red on the left half, blue on the right. */
const stripes: PreviewImage = { width: 2, height: 1, pixels: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]) };

const graph = graphOf(
  [
    { id: 'o', type: 'output', ...at },
    { id: 't', type: 'texture', sampler: 0, texCoord: 0, ...at },
    { id: 'k', type: 'constant', slot: 0, ...at },
    { id: 'm', type: 'multiply', ...at },
    { id: 'unrelated', type: 'constant', slot: 1, ...at },
  ],
  [['t', 'rgb', 'm', 'a'], ['k', 'rgb', 'm', 'b'], ['m', 'out', 'o', 'color'], ['unrelated', 'rgb', 'o', 'alpha']],
);

const pixel = (image: PreviewImage, x: number, y: number) => [...image.pixels.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)];

describe('node previews', () => {
  it('uses the material stages for a plane and clips the sphere to its silhouette', () => {
    const doc = material();
    const plane = renderMaterialPreview(doc, 'plane', 8, [stripes], 'opaque');
    expect(pixel(plane, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(pixel(plane, 7, 0)).toEqual([0, 0, 255, 255]);
    const sphere = renderMaterialPreview(doc, 'sphere', 8, [stripes], 'opaque');
    expect(pixel(sphere, 0, 0)[3]).toBe(0);
    expect(pixel(sphere, 4, 4)[3]).toBe(255);
    expect(pixel(sphere, 4, 4)[2]).toBeGreaterThan(0);
  });
  it('keeps only the node and what feeds it, wired into a bare Material node', () => {
    const preview = previewGraph(graph, 'm')!;
    expect(preview.nodes.map((node) => node.id).sort()).toEqual(['__preview_output', 'k', 'm', 't']);
    expect(previewGraph(graph, 'o')).toBeNull();
  });

  it('draws a colour as itself', () => {
    const image = renderNodePreview(graph, material(), 'k', { size: 4 })!;
    expect(image.alpha).toBe(false);
    expect(pixel(image, 0, 0)).toEqual([255, 128, 0, 255]);
  });

  it('samples textures and runs the step, as the hardware would', () => {
    const image = renderNodePreview(graph, material(), 'm', { size: 4, texture: () => stripes })!;
    // Red x orange on the left, blue x orange (no blue in orange) on the right.
    expect(pixel(image, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(pixel(image, 3, 0)).toEqual([0, 0, 0, 255]);
  });

  it('previews a texture by its colour output', () => {
    const image = renderNodePreview(graph, material(), 't', { size: 2, texture: () => ({ width: 1, height: 1, pixels: new Uint8ClampedArray([10, 20, 30, 128]) }) })!;
    // A texture's first output is its colour.
    expect(pixel(image, 0, 0)).toEqual([10, 20, 30, 255]);
  });
});
