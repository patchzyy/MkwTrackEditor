import { describe, expect, it } from 'vitest';
import { createDefaultMaterialDoc } from '../../lib/gxMaterial/defaults';
import type { GraphNode, GxMaterialDoc, ShaderGraph } from '../../lib/gxMaterial/types';
import {
  applyParameterRecords,
  canExposeParameter,
  collectParameters,
  defaultParameterName,
  parameterRecords,
  setNodeParameter,
  writeParameter,
} from './parameters';

function graphOf(nodes: GraphNode[], edges: Array<[string, string, string, string]> = []): ShaderGraph {
  return { version: 2, nodes, edges: edges.map(([from, socket, to, input], index) => ({ id: `e${index}`, from: { node: from, socket }, to: { node: to, socket: input } })) };
}

function docWithLayer(): GxMaterialDoc {
  const doc = createDefaultMaterialDoc('m');
  doc.konstColors[1] = { r: 0.5, g: 0.25, b: 1, a: 1 };
  return { ...doc, samplers: doc.samplers.length > 0 ? doc.samplers.map((layer) => ({ ...layer, texture: 'road' })) : doc.samplers };
}

const at = { x: 0, y: 0 };

describe('parameters', () => {
  it('lists named nodes flat, ungrouped first, then by group, priority and name', () => {
    const graph = graphOf([
      { id: 'k', type: 'constant', slot: 1, ...at, parameter: { name: 'Glow colour', group: 'Glow' } },
      { id: 'p', type: 'panner', speedU: 0.5, speedV: 0, ...at, parameter: { name: 'Scroll speed' } },
      { id: 'r', type: 'rotator', speed: 30, ...at, parameter: { name: 'Spin', group: 'Glow', priority: -1 } },
      { id: 'm', type: 'multiply', ...at },
      { id: 'unnamed', type: 'constant', slot: 0, ...at },
    ]);
    const groups = collectParameters(graph, docWithLayer());
    expect(groups.map((group) => group.name)).toEqual(['', 'Glow']);
    expect(groups[0].parameters.map((parameter) => parameter.name)).toEqual(['Scroll speed']);
    expect(groups[1].parameters.map((parameter) => parameter.name)).toEqual(['Spin', 'Glow colour']);
    expect(groups[1].parameters[1]).toMatchObject({ kind: 'colour', value: { kind: 'colour', color: { r: 0.5, g: 0.25, b: 1, a: 1 } } });
    expect(groups[0].parameters[0].value).toEqual({ kind: 'vector2', x: 0.5, y: 0 });
  });

  it('shares one row between nodes of one name, and writes them all', () => {
    const graph = graphOf([
      { id: 'a', type: 'panner', speedU: 0.1, speedV: 0, ...at, parameter: { name: 'Flow' } },
      { id: 'b', type: 'panner', speedU: 0.2, speedV: 0, ...at, parameter: { name: 'Flow' } },
    ]);
    const [group] = collectParameters(graph, docWithLayer());
    expect(group.parameters).toHaveLength(1);
    expect(group.parameters[0].nodeIds).toEqual(['a', 'b']);
    const result = writeParameter(graph, docWithLayer(), group.parameters[0], { kind: 'vector2', x: 1, y: 2 });
    expect(result.graph.nodes.map((node) => node.type === 'panner' && [node.speedU, node.speedV])).toEqual([[1, 2], [1, 2]]);
  });

  it('writes a colour or a texture into the material, and leaves the graph alone', () => {
    const graph = graphOf([
      { id: 'k', type: 'constant', slot: 1, ...at, parameter: { name: 'Tint' } },
      { id: 't', type: 'texture', sampler: 0, texCoord: 0, ...at, parameter: { name: 'Base' } },
    ]);
    const doc = docWithLayer();
    const [group] = collectParameters(graph, doc);
    const tint = group.parameters.find((parameter) => parameter.name === 'Tint')!;
    const written = writeParameter(graph, doc, tint, { kind: 'colour', color: { r: 1, g: 2, b: -1, a: 1 } });
    expect(written.graph).toBe(graph);
    expect(written.doc.konstColors[1]).toEqual({ r: 1, g: 1, b: 0, a: 1 });
    if (doc.samplers.length > 0) {
      const base = group.parameters.find((parameter) => parameter.name === 'Base')!;
      expect(writeParameter(graph, doc, base, { kind: 'texture', texture: 'grass' }).doc.samplers[0].texture).toBe('grass');
    }
  });

  it('only exposes nodes whose type has a value to expose', () => {
    expect(canExposeParameter({ id: 'k', type: 'constant', slot: 0, ...at })).toBe(true);
    expect(canExposeParameter({ id: 'm', type: 'multiply', ...at })).toBe(false);
    const graph = graphOf([{ id: 'k', type: 'constant', slot: 2, ...at }]);
    expect(defaultParameterName(graph, graph.nodes[0])).toBe('Colour 3');
    const named = setNodeParameter(graph, 'k', { name: 'Colour 3' });
    expect(named.nodes[0].parameter).toEqual({ name: 'Colour 3' });
    expect(defaultParameterName(named, { id: 'k2', type: 'constant', slot: 2, ...at })).toBe('Colour 3 2');
    expect(setNodeParameter(named, 'k', null).nodes[0].parameter).toBeUndefined();
  });

  it('survives a rebuild of the graph, by what each node stands for', () => {
    const authored = graphOf(
      [
        { id: 'k', type: 'constant', slot: 1, ...at, parameter: { name: 'Tint' } },
        { id: 'uv', type: 'texCoord', source: { kind: 'uvSet', set: 0 }, tilingU: 1, tilingV: 1, offsetU: 0, offsetV: 0, rotation: 0, ...at },
        { id: 'p', type: 'panner', speedU: 0.1, speedV: 0, ...at, parameter: { name: 'Flow' } },
        { id: 't', type: 'texture', sampler: 0, texCoord: 0, ...at },
      ],
      [['uv', 'uv', 'p', 'uv'], ['p', 'uv', 't', 'uv']],
    );
    const records = parameterRecords(authored);
    expect(records.map((record) => record.identity).sort()).toEqual(['konst:1', 'panner@sampler:0']);
    // The same material read again: new ids, no names.
    const rebuilt = graphOf(
      [
        { id: 's0k', type: 'constant', slot: 1, ...at },
        { id: 'c0', type: 'panner', speedU: 0.1, speedV: 0, ...at },
        { id: 's0t', type: 'texture', sampler: 0, texCoord: 0, ...at },
      ],
      [['c0', 'uv', 's0t', 'uv']],
    );
    const restored = applyParameterRecords(rebuilt, records);
    expect(restored.nodes.map((node) => node.parameter?.name)).toEqual(['Tint', 'Flow', undefined]);
    expect(applyParameterRecords(rebuilt, [])).toBe(rebuilt);
  });
});
