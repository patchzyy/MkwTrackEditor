import { describe, expect, it } from 'vitest';
import { BRRES_MODELS_GROUP, makeSubFileNameReader, readBrresRaw } from '../brres/brresRaw';
import { Mdl0Editor } from '../brres/mdl0Raw';
import { COMPILE_PASSES } from './compilePipeline';
import { decompileShader } from './decompile';
import { createDefaultMaterialDoc } from './defaults';
import { flattenGraph, needsFlatten } from './graphFlatten';
import { listObjectArchives } from './materialFixtures.testdata';
import { MATERIAL_FIELDS as MAT, TEV_BLOCK_SIZE, decodeMaterialBlock } from './materialCodec';
import { allNodeCores, graphNodeSpec, nodeCore } from './nodes';
import { compileShaderGraph } from './shaderGraph';
import { GRAPH_NODE_SOCKETS, type GraphEdge, type GraphNode, type GxMaterialDoc, type ShaderGraph } from './types';

function wire(nodes: GraphNode[], edges: Array<[string, string, string, string]>): ShaderGraph {
  return {
    version: 2,
    nodes,
    edges: edges.map(([from, socket, to, input], index): GraphEdge => ({ id: `e${index}`, from: { node: from, socket }, to: { node: to, socket: input } })),
  };
}

const at = { x: 0, y: 0 };
const material = (): GxMaterialDoc => {
  const doc = createDefaultMaterialDoc('m');
  return { ...doc, samplers: doc.samplers.length > 0 ? doc.samplers : [] };
};

/** texture.rgb x constant.rgb -> output.color; texture.alpha -> output.alpha. */
function plainGraph(): ShaderGraph {
  return wire(
    [
      { id: 'o', type: 'output', ...at },
      { id: 't', type: 'texture', sampler: 0, texCoord: 0, ...at },
      { id: 'k', type: 'constant', slot: 0, ...at },
      { id: 'm', type: 'multiply', ...at },
    ],
    [
      ['t', 'rgb', 'm', 'a'],
      ['k', 'rgb', 'm', 'b'],
      ['m', 'out', 'o', 'color'],
      ['t', 'alpha', 'o', 'alpha'],
    ],
  );
}

/** Every wire of `graph` split by a chain of `count` reroutes. The consumer side keeps its id. */
function rerouteEverything(graph: ShaderGraph, count = 1): ShaderGraph {
  const nodes = [...graph.nodes];
  const edges: GraphEdge[] = [];
  for (const edge of graph.edges) {
    let from = edge.from;
    for (let index = 0; index < count; index++) {
      const id = `${edge.id}:r${index}`;
      nodes.push({ id, type: 'reroute', ...at });
      edges.push({ id: `${edge.id}:in${index}`, from, to: { node: id, socket: 'in' } });
      from = { node: id, socket: 'out' };
    }
    edges.push({ ...edge, from });
  }
  return { ...graph, nodes, edges };
}

describe('the node registry, compiler half', () => {
  it('registers every built-in type with the sockets the contract declares', () => {
    for (const type of Object.keys(GRAPH_NODE_SOCKETS) as Array<keyof typeof GRAPH_NODE_SOCKETS>) {
      expect(nodeCore(type), type).toBeDefined();
      expect(graphNodeSpec(type)).toBe(GRAPH_NODE_SOCKETS[type]);
    }
    expect(new Set(allNodeCores().map((def) => def.type)).size).toBe(allNodeCores().length);
  });

  it('keeps the flags the compiler used to hard-code', () => {
    for (const type of ['multiply', 'add', 'subtract', 'lerp', 'scale', 'compare'] as const) {
      expect(nodeCore(type)).toMatchObject({ polymorphic: true, inlineValues: true, emitsStage: true });
    }
    expect(nodeCore('rawStage')).toMatchObject({ emitsStage: true });
    expect(nodeCore('rawStage')?.polymorphic).toBeFalsy();
    expect(nodeCore('comment')?.inert).toBe(true);
    expect(nodeCore('reroute')).toMatchObject({ polymorphic: true, carriesUv: true });
  });

  it('answers an unknown type with no sockets instead of throwing', () => {
    expect(graphNodeSpec('fromANewerBuild')).toMatchObject({ inputs: [], outputs: [] });
    expect(nodeCore('fromANewerBuild')).toBeUndefined();
  });

  it('runs the passes in the order the brief fixes', () => {
    expect(COMPILE_PASSES.map((pass) => pass.name)).toEqual(['flattenReroutes', 'expandOutput', 'expandMacros', 'foldWaves', 'allocateConstants']);
  });
});

describe('flattening', () => {
  it('returns the very same graph when there is nothing to flatten', () => {
    const graph = plainGraph();
    expect(needsFlatten(graph)).toBe(false);
    const result = flattenGraph(graph, material());
    expect(result.graph).toBe(graph);
    expect(result.diagnostics).toEqual([]);
  });

  it('splices reroute chains out, keeping the consumer-side wire id', () => {
    const graph = rerouteEverything(plainGraph(), 3);
    expect(needsFlatten(graph)).toBe(true);
    const flat = flattenGraph(graph, material()).graph;
    expect(flat.nodes.some((node) => node.type === 'reroute')).toBe(false);
    expect(flat.edges.map((edge) => `${edge.id}:${edge.from.node}.${edge.from.socket}>${edge.to.node}.${edge.to.socket}`).sort())
      .toEqual(plainGraph().edges.map((edge) => `${edge.id}:${edge.from.node}.${edge.from.socket}>${edge.to.node}.${edge.to.socket}`).sort());
  });

  it('compiles a rerouted graph to exactly the stages of the direct one', () => {
    const doc = material();
    const direct = compileShaderGraph(plainGraph(), doc);
    const rerouted = compileShaderGraph(rerouteEverything(plainGraph(), 2), doc);
    expect(direct.ok).toBe(true);
    expect(rerouted.tevStages).toEqual(direct.tevStages);
    expect(rerouted.usage).toEqual(direct.usage);
    expect(rerouted.nodeStages).toEqual(direct.nodeStages);
  });

  it('treats a dangling reroute as nothing, and an unfed one as an unwired input', () => {
    const graph = plainGraph();
    graph.nodes.push({ id: 'lonely', type: 'reroute', ...at }, { id: 'empty', type: 'reroute', ...at });
    // The multiply's `b` now reads an empty reroute: it falls back to its inline value (1).
    graph.edges = graph.edges.filter((edge) => !(edge.to.node === 'm' && edge.to.socket === 'b'));
    graph.edges.push({ id: 'eb', from: { node: 'empty', socket: 'out' }, to: { node: 'm', socket: 'b' } });
    const compiled = compileShaderGraph(graph, material());
    expect(compiled.ok).toBe(true);
    expect(compiled.diagnostics.some((entry) => entry.nodeId === 'lonely' || entry.nodeId === 'empty')).toBe(false);
    const unwired = wire(plainGraph().nodes, [['t', 'rgb', 'm', 'a'], ['m', 'out', 'o', 'color'], ['t', 'alpha', 'o', 'alpha']]);
    expect(compiled.tevStages).toEqual(compileShaderGraph(unwired, material()).tevStages);
  });

  it('reads a named reroute through its usages, and says when one is broken', () => {
    const graph = wire(
      [...plainGraph().nodes, { id: 'decl', type: 'namedReroute', name: 'Base', ...at }, { id: 'use', type: 'namedRerouteUsage', declaration: 'decl', ...at }],
      [
        ['t', 'rgb', 'decl', 'in'],
        ['use', 'out', 'm', 'a'],
        ['k', 'rgb', 'm', 'b'],
        ['m', 'out', 'o', 'color'],
        ['t', 'alpha', 'o', 'alpha'],
      ],
    );
    const compiled = compileShaderGraph(graph, material());
    expect(compiled.ok).toBe(true);
    expect(compiled.tevStages).toEqual(compileShaderGraph(plainGraph(), material()).tevStages);

    const broken = { ...graph, nodes: graph.nodes.map((node) => (node.id === 'use' ? { ...node, declaration: 'gone' } : node)) };
    const report = compileShaderGraph(broken, material());
    expect(report.diagnostics).toContainEqual(expect.objectContaining({ severity: 'warning', nodeId: 'use' }));

    const unfed = { ...graph, edges: graph.edges.filter((edge) => edge.to.node !== 'decl') };
    expect(compileShaderGraph(unfed, material()).diagnostics).toContainEqual(expect.objectContaining({ severity: 'warning', nodeId: 'decl' }));
  });

  it('refuses reroutes that feed each other', () => {
    const graph = wire(
      [...plainGraph().nodes, { id: 'r1', type: 'reroute', ...at }, { id: 'r2', type: 'reroute', ...at }],
      [['r1', 'out', 'r2', 'in'], ['r2', 'out', 'r1', 'in'], ['r2', 'out', 'm', 'a'], ['m', 'out', 'o', 'color']],
    );
    const compiled = compileShaderGraph(graph, material());
    expect(compiled.ok).toBe(false);
    expect(compiled.diagnostics).toContainEqual(expect.objectContaining({ severity: 'error', nodeId: 'r2' }));
  });
});

describe('nodeStages', () => {
  it('says which stage each step landed on, and leaves the free sources out', () => {
    const graph = wire(plainGraph().nodes, [['t', 'rgb', 'm', 'a'], ['k', 'rgb', 'm', 'b'], ['m', 'out', 'o', 'color']]);
    const compiled = compileShaderGraph(graph, material());
    expect(compiled.ok).toBe(true);
    expect(compiled.nodeStages?.m).toEqual([0]);
    expect(compiled.nodeStages?.t).toBeUndefined();
    expect(compiled.nodeStages?.k).toBeUndefined();
  });

  it('charges a fused lerp to both nodes, and a source wired straight out to its copy stage', () => {
    const graph = wire(
      [
        { id: 'o', type: 'output', ...at },
        { id: 't', type: 'texture', sampler: 0, texCoord: 0, ...at },
        { id: 'k', type: 'constant', slot: 0, ...at },
        { id: 'l', type: 'lerp', ...at },
        { id: 'a', type: 'add', ...at },
      ],
      [
        ['t', 'rgb', 'l', 'a'],
        ['k', 'rgb', 'l', 'b'],
        ['t', 'rgb', 'a', 'a'],
        ['l', 'out', 'a', 'b'],
        ['a', 'out', 'o', 'color'],
        ['t', 'alpha', 'o', 'alpha'],
      ],
    );
    const compiled = compileShaderGraph(graph, material());
    expect(compiled.ok).toBe(true);
    expect(compiled.tevStages).toHaveLength(1);
    expect(compiled.nodeStages?.a).toEqual([0]);
    expect(compiled.nodeStages?.l).toEqual([0]);
    // The texture's alpha is a source wired straight to the output: it costs a copy stage.
    expect(compiled.nodeStages?.t).toEqual([0]);
  });
});

// ------------------------------------------------------------------------------ retail

function commonMaterials(): Array<{ label: string; doc: GxMaterialDoc }> {
  const out: Array<{ label: string; doc: GxMaterialDoc }> = [];
  for (const archive of listObjectArchives(8)) {
    const raw = readBrresRaw(archive.data);
    for (const subFile of raw.groups.find((group) => group.name === BRRES_MODELS_GROUP)?.entries ?? []) {
      let editor: Mdl0Editor;
      try {
        editor = new Mdl0Editor(subFile.data, makeSubFileNameReader(raw, subFile));
      } catch {
        continue;
      }
      if (editor.version !== 0x0b) continue;
      const view = new DataView(editor.data.buffer, editor.data.byteOffset, editor.data.byteLength);
      for (const entry of editor.getDic('material')?.entries ?? []) {
        const size = view.getUint32(entry.offset + MAT.size);
        const tevOffset = entry.offset + view.getUint32(entry.offset + MAT.tevOffset);
        out.push({
          label: `${archive.label}/${subFile.name}/${entry.name}`,
          doc: decodeMaterialBlock({
            block: editor.data.slice(entry.offset, entry.offset + size),
            tev: editor.data.slice(tevOffset, tevOffset + TEV_BLOCK_SIZE),
            name: entry.name,
            readName: (offset) => editor.readNameAt(entry.offset + offset),
          }),
        });
      }
    }
  }
  return out;
}

const retail = commonMaterials();

describe.skipIf(retail.length === 0)('reroutes on retail materials', () => {
  it('a reroute on every wire of every decompiled material changes nothing', () => {
    const failures: string[] = [];
    for (const { label, doc } of retail) {
      const graph = decompileShader(doc);
      const plain = compileShaderGraph(graph, doc);
      const rerouted = compileShaderGraph(rerouteEverything(graph), doc);
      if (JSON.stringify(rerouted.tevStages) !== JSON.stringify(plain.tevStages) || rerouted.ok !== plain.ok) failures.push(label);
      else if (JSON.stringify(rerouted.nodeStages) !== JSON.stringify(plain.nodeStages)) failures.push(`${label} (nodeStages)`);
    }
    expect(failures).toEqual([]);
    expect(retail.length).toBeGreaterThan(5);
  });

  it('the untouched decompiled graph still takes the fast path (same stages as the material)', () => {
    for (const { doc } of retail) {
      const graph = decompileShader(doc);
      expect(needsFlatten(graph)).toBe(false);
      expect(compileShaderGraph(graph, doc).tevStages).toEqual(doc.tevStages);
    }
  });
});
