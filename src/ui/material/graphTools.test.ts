import { describe, expect, it } from 'vitest';
import { createDefaultMaterialDoc, createDefaultSampler } from '../../lib/gxMaterial/defaults';
import type { GraphNode, GxMaterialDoc, ShaderGraph } from '../../lib/gxMaterial/types';
import { nodeRect, socketPosition } from './graphModel';
import {
  alignNodes,
  copySelection,
  distributeNodes,
  downstreamNodes,
  dragSet,
  findNodes,
  nodesInsideComment,
  pasteSelection,
  straightenWires,
  upstreamNodes,
  wrapInComment,
} from './graphTools';
import { costLabel, nodesOfStage, shaderStats, sortedDiagnostics, stagesOfNodes } from './graphStats';
import { pushRecent, scoreEntry, searchPalette, type PaletteEntry } from './paletteSearch';
import { addSnippet, loadSnippets, removeSnippet, saveSnippets, snippetName } from './snippets';

function graphOf(nodes: GraphNode[], edges: Array<[string, string, string, string]> = []): ShaderGraph {
  return { version: 2, nodes, edges: edges.map(([from, socket, to, input], index) => ({ id: `e${index}`, from: { node: from, socket }, to: { node: to, socket: input } })) };
}
const tex = (id: string, x = 0, y = 0, sampler = 0): GraphNode => ({ id, type: 'texture', sampler, texCoord: 0, x, y });
const mul = (id: string, x = 0, y = 0): GraphNode => ({ id, type: 'multiply', x, y });

describe('align, distribute, straighten', () => {
  it('aligns on an edge of the combined bounds', () => {
    const graph = graphOf([tex('a', 0, 0), tex('b', 50, 200), mul('c', 300, 90)]);
    const left = alignNodes(graph, ['a', 'b', 'c'], 'left');
    expect(left.nodes.map((node) => node.x)).toEqual([0, 0, 0]);
    const top = alignNodes(graph, ['a', 'b'], 'top');
    expect(top.nodes.find((node) => node.id === 'b')!.y).toBe(0);
    expect(top.nodes.find((node) => node.id === 'c')!.y).toBe(90);
    expect(alignNodes(graph, ['a'], 'left')).toBe(graph);
  });

  it('spaces nodes evenly between the outermost two', () => {
    const graph = graphOf([mul('a', 0, 0), mul('b', 40, 0), mul('c', 1000, 0)]);
    const spread = distributeNodes(graph, ['a', 'b', 'c'], 'horizontal');
    const xs = spread.nodes.map((node) => node.x);
    const width = nodeRect(graph.nodes[0]).width;
    expect(xs[0]).toBe(0);
    expect(xs[2]).toBe(1000);
    expect(xs[1] - (xs[0] + width)).toBeCloseTo(xs[2] - (xs[1] + width), 0);
  });

  it('straightens the wire into each selected node', () => {
    const graph = graphOf([tex('t', 0, 0), mul('m', 300, 140)], [['t', 'rgb', 'm', 'a']]);
    const next = straightenWires(graph, ['m']);
    const m = next.nodes.find((node) => node.id === 'm')!;
    expect(socketPosition(m, 'a', 'input')!.y).toBe(socketPosition(graph.nodes[0], 'rgb', 'output')!.y);
    expect(m.x).toBe(300);
  });
});

describe('selection helpers', () => {
  const graph = graphOf(
    [tex('t'), mul('m'), { id: 'o', type: 'output', x: 0, y: 0 }, { id: 'd', type: 'namedReroute', name: 'N', x: 0, y: 0 }, { id: 'u', type: 'namedRerouteUsage', declaration: 'd', x: 0, y: 0 }, mul('late')],
    [['t', 'rgb', 'm', 'a'], ['m', 'out', 'd', 'in'], ['u', 'out', 'late', 'a'], ['late', 'out', 'o', 'color']],
  );

  it('walks upstream and downstream, through named reroutes', () => {
    expect(upstreamNodes(graph, ['o']).sort()).toEqual(['d', 'late', 'm', 't', 'u']);
    expect(downstreamNodes(graph, ['t']).sort()).toEqual(['d', 'late', 'm', 'o', 'u']);
  });

  it('finds nodes by title, caption, note or parameter name', () => {
    const doc: GxMaterialDoc = { ...createDefaultMaterialDoc('m'), samplers: [{ ...createDefaultSampler(), texture: 'road_tex' }] };
    const named = { ...graph, nodes: graph.nodes.map((node) => (node.id === 'late' ? { ...node, parameter: { name: 'Glow tint' } } : node)) };
    expect(findNodes(named, 'road', doc)).toEqual(['t']);
    expect(findNodes(named, 'glow', doc)).toEqual(['late']);
    expect(findNodes(named, 'texture 1', doc)).toEqual(['t']);
    expect(findNodes(named, '   ', doc)).toEqual([]);
  });
});

describe('comment boxes', () => {
  it('wraps a selection, behind it, and carries what is inside when dragged', () => {
    const graph = graphOf([tex('a', 100, 100), mul('b', 400, 120), mul('far', 2000, 2000)]);
    const { graph: wrapped, commentId } = wrapInComment(graph, ['a', 'b'], 'Base');
    expect(wrapped.nodes[0].id).toBe(commentId);
    expect(wrapped.nodes[0]).toMatchObject({ type: 'comment', text: 'Base' });
    expect(nodesInsideComment(wrapped, commentId!).sort()).toEqual(['a', 'b']);
    expect(dragSet(wrapped, [commentId!]).sort()).toEqual(['a', 'b', commentId].sort());
    expect(dragSet(wrapped, ['far'])).toEqual(['far']);
  });
});

describe('copy and paste between materials', () => {
  const source = createDefaultMaterialDoc('source');
  source.konstColors[0] = { r: 1, g: 0, b: 0, a: 1 };
  const graph = graphOf([{ id: 'k', type: 'constant', slot: 0, x: 0, y: 0 }, tex('t')]);

  it('carries the colour along, into the same slot when it is free', () => {
    const clipboard = copySelection(graph, ['k'], source);
    expect(clipboard.values?.konstColors?.[0]).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    const target = createDefaultMaterialDoc('target');
    const result = pasteSelection(graphOf([]), clipboard, 0, 0, target);
    expect(result.doc?.konstColors[0]).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(result.graph.nodes[0]).toMatchObject({ type: 'constant', slot: 0 });
  });

  it('moves to a free slot when the target already uses that one', () => {
    const clipboard = copySelection(graph, ['k'], source);
    const target = createDefaultMaterialDoc('target');
    target.konstColors[0] = { r: 0, g: 0, b: 1, a: 1 };
    const result = pasteSelection(graphOf([{ id: 'mine', type: 'constant', slot: 0, x: 0, y: 0 }]), clipboard, 0, 0, target);
    const pasted = result.graph.nodes.find((node) => node.id !== 'mine')!;
    expect(pasted).toMatchObject({ type: 'constant', slot: 1 });
    expect(result.doc?.konstColors[1]).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(result.doc?.konstColors[0]).toEqual({ r: 0, g: 0, b: 1, a: 1 });
    expect(result.notes[0]).toContain('Colour 2');
  });

  it('changes nothing in the same material', () => {
    const clipboard = copySelection(graph, ['k', 't'], source);
    expect(pasteSelection(graph, clipboard, 10, 10, source).doc).toBeNull();
  });

  it('points a texture node at a layer that already shows its image', () => {
    const withLayers = { ...source, samplers: [{ ...source.samplers[0], texture: 'road' }] } as GxMaterialDoc;
    const clipboard = copySelection(graph, ['t'], withLayers);
    const target = { ...withLayers, samplers: [{ ...withLayers.samplers[0], texture: 'grass' }, { ...withLayers.samplers[0], texture: 'road' }] } as GxMaterialDoc;
    const result = pasteSelection(graphOf([]), clipboard, 0, 0, target);
    expect(result.graph.nodes[0]).toMatchObject({ type: 'texture', sampler: 1 });
  });
});

describe('stats', () => {
  const doc = createDefaultMaterialDoc('m');
  it('counts against the hardware budgets and warns near them', () => {
    const compiled = {
      ok: true,
      tevStages: new Array(13).fill(doc.tevStages[0]),
      diagnostics: [],
      usage: { samplers: [0], texCoords: [0], channels: [], konstColors: [0, 1, 2], registers: [0], indTexStages: [] },
      konstOwners: [{ slot: 3, lanes: ['r' as const], nodeIds: ['x'] }],
      nodeStages: { a: [0, 1], b: [2] },
    };
    const stats = shaderStats(compiled, doc);
    expect(stats.find((entry) => entry.id === 'steps')).toMatchObject({ used: 13, limit: 16, tone: 'warn' });
    expect(stats.find((entry) => entry.id === 'colours')).toMatchObject({ used: 4, tone: 'warn' });
    expect(stats.find((entry) => entry.id === 'textures')).toMatchObject({ used: 1, tone: 'ok' });
    expect(costLabel(compiled.nodeStages.a)).toBe('2 steps');
    expect(costLabel(undefined)).toBeNull();
    expect([...stagesOfNodes(compiled, ['a', 'b'])].sort()).toEqual([0, 1, 2]);
    expect(nodesOfStage(compiled, 1)).toEqual(['a']);
  });

  it('shows the material\'s own stages while the graph is only being looked at', () => {
    const stats = shaderStats(null, doc, false);
    expect(stats.find((entry) => entry.id === 'steps')!.used).toBe(doc.tevStages.length);
  });

  it('lists errors before warnings', () => {
    expect(sortedDiagnostics([{ severity: 'warning', message: 'w' }, { severity: 'error', message: 'e' }]).map((entry) => entry.message)).toEqual(['e', 'w']);
  });
});

describe('palette search', () => {
  const entry = (key: string, title: string, keywords: string[] = [], summary = ''): PaletteEntry => ({
    key, kind: 'node', title, summary, keywords, group: 'maths', groupTitle: 'Maths', order: 0, ref: key,
  });
  const entries = [
    entry('lerp', 'Lerp', ['mix', 'blend', 'linear interpolate']),
    entry('oneMinus', 'One minus', ['1-x', 'invert', 'OneMinus']),
    entry('multiply', 'Multiply', ['times', '*']),
    entry('constColour', 'Constant colour', ['Constant3Vector']),
    entry('add', 'Add', [], 'Adds two things together.'),
  ];

  it('finds a node by its Unreal name or symbol', () => {
    expect(searchPalette(entries, '1-x')[0].entries[0].key).toBe('oneMinus');
    expect(searchPalette(entries, 'oneminus')[0].entries[0].key).toBe('oneMinus');
    expect(searchPalette(entries, 'constant3vector')[0].entries[0].key).toBe('constColour');
    expect(searchPalette(entries, 'mix')[0].entries[0].key).toBe('lerp');
  });

  it('ranks a title match above a summary match', () => {
    expect(scoreEntry(entries[4], 'add')).toBeGreaterThan(scoreEntry(entries[4], 'things'));
    expect(scoreEntry(entries[2], 'mult')).toBeGreaterThan(0);
    expect(scoreEntry(entries[2], 'zzz')).toBe(0);
    expect(searchPalette(entries, 'zzz')).toEqual([]);
  });

  it('matches several words when each one matches', () => {
    expect(searchPalette(entries, 'constant colour')[0].entries[0].key).toBe('constColour');
    expect(searchPalette(entries, 'colour constant')[0].entries[0].key).toBe('constColour');
  });

  it('shows Recent first when nothing is typed, and keeps it short', () => {
    const sections = searchPalette(entries, '', ['add', 'gone']);
    expect(sections[0]).toMatchObject({ title: 'Recent' });
    expect(sections[0].entries.map((item) => item.key)).toEqual(['add']);
    let recent: string[] = [];
    for (const key of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'a']) recent = pushRecent(recent, key);
    expect(recent).toEqual(['a', 'g', 'f', 'e', 'd', 'c']);
  });
});

describe('snippets', () => {
  it('saves, names, replaces and removes', () => {
    const memory = new Map<string, string>();
    const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => void memory.set(key, value) };
    const clipboard = { kind: 'mkw-shader-graph' as const, nodes: [tex('t')], edges: [] };
    let list = addSnippet([], 'Road', clipboard, 1);
    list = addSnippet(list, 'Water', clipboard, 2);
    list = addSnippet(list, 'Road', clipboard, 3);
    expect(list.map((entry) => entry.name)).toEqual(['Road', 'Water']);
    saveSnippets(list, storage);
    expect(loadSnippets(storage).map((entry) => entry.name)).toEqual(['Road', 'Water']);
    expect(removeSnippet(list, list[1].id).map((entry) => entry.name)).toEqual(['Road']);
    expect(snippetName(['Texture 1', 'Multiply', 'Colour 1'], list)).toBe('Texture 1 + 2 nodes');
    expect(snippetName(['Road'], list)).toBe('Road (2)');
    expect(loadSnippets({ getItem: () => 'not json' })).toEqual([]);
  });
});
