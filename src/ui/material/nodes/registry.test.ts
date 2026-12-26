import { describe, expect, it } from 'vitest';
import { allNodeCores } from '../../../lib/gxMaterial/nodes';
import type { GraphNode, ShaderGraph } from '../../../lib/gxMaterial/types';
import {
  canConnect,
  createNode,
  insertRecipe,
  insertReroute,
  measureCard,
  nodeSize,
  nodeSocketLabel,
  paletteGroups,
  socketPosition,
  socketType,
  wouldCycle,
} from '../graphModel';
import { PALETTE_GROUP_ORDER, RESERVED_HOTKEYS, SOCKET_TYPE_STYLES, allNodeUis, allRecipes, defineRecipe, nodeUi, nodeUiArea, socketTypeStyle } from './index';
import { REROUTE_SIZE } from './organisation';
import { nodeViews } from './views';

const at = { x: 0, y: 0 };

function graphOf(nodes: GraphNode[], edges: Array<[string, string, string, string]> = []): ShaderGraph {
  return {
    version: 2,
    nodes,
    edges: edges.map(([from, socket, to, input], index) => ({ id: `e${index}`, from: { node: from, socket }, to: { node: to, socket: input } })),
  };
}

describe('the node registry, editor half', () => {
  it('describes every node type the compiler knows, and nothing it does not', () => {
    const core = allNodeCores().map((def) => def.type).sort();
    const ui = allNodeUis().map((def) => def.type).sort();
    expect(ui).toEqual(core);
  });

  it('can make every node it lists, as the type it lists', () => {
    const groups = new Set(PALETTE_GROUP_ORDER.map((group) => group.id));
    for (const def of allNodeUis()) {
      if (!def.palette) continue;
      expect(groups.has(def.palette.group), def.type).toBe(true);
      expect(def.create, def.type).toBeDefined();
      const node = createNode(def.type, 10, 20);
      expect(node.type).toBe(def.type);
      expect(node).toMatchObject({ x: 10, y: 20 });
    }
  });

  it('names nodes in words, without hardware jargon', () => {
    for (const def of allNodeUis()) {
      expect(def.title.length, def.type).toBeGreaterThanOrEqual(2); // "If", as Unreal calls it
      expect(def.summary.length, def.type).toBeGreaterThan(20);
      for (const jargon of ['TEV', 'TEXMAP', 'KONST', 'CPREV', 'RASA']) {
        expect(def.title).not.toContain(jargon);
        expect(def.summary).not.toContain(jargon);
      }
    }
  });

  it('gives each hotkey to one node, from the area that reserved it', () => {
    const seen = new Map<string, string>();
    for (const def of allNodeUis()) {
      if (!def.hotkey) continue;
      expect(seen.has(def.hotkey), `${def.hotkey}: ${seen.get(def.hotkey)} and ${def.type}`).toBe(false);
      seen.set(def.hotkey, def.type);
      const reserved = RESERVED_HOTKEYS[def.hotkey];
      expect(reserved, `${def.type} uses an unreserved key ${def.hotkey}`).toBeDefined();
      expect(reserved.area, `${def.hotkey} is reserved for ${reserved.area}, not ${nodeUiArea(def.type)}`).toBe(nodeUiArea(def.type));
    }
    for (const key of ['F', 'Q']) expect(RESERVED_HOTKEYS[key]).toBeUndefined();
  });

  it('keeps recipe ids unique and their palette groups real', () => {
    const ids = allRecipes().map((recipe) => recipe.id);
    expect(new Set(ids).size).toBe(ids.length);
    const groups = new Set(PALETTE_GROUP_ORDER.map((group) => group.id));
    for (const recipe of allRecipes()) expect(groups.has(recipe.palette.group)).toBe(true);
  });

  it('has a colour for every socket type, and room for curves', () => {
    for (const type of ['rgb', 'alpha', 'uv', 'curve']) expect(SOCKET_TYPE_STYLES[type]?.colour).toBeTruthy();
    expect(socketTypeStyle('somethingNew')).toBe(SOCKET_TYPE_STYLES.rgb);
    expect(socketTypeStyle('alpha').words).toBe('an alpha');
  });

  it('draws the built-ins it used to draw by hand', () => {
    for (const type of ['texture', 'constant', 'register', 'value', 'rawStage', 'texCoord', 'panner', 'rotator', 'uvAnimation', 'flipbook', 'animatedColor', 'output']) {
      expect(nodeViews(type)?.Card, type).toBeDefined();
    }
    expect(nodeViews('comment')?.Shell).toBeDefined();
    expect(nodeViews('reroute')?.Shell).toBeDefined();
    expect(nodeUi('multiply')?.stepResult).toBe(true);
  });

  it('lists the reroutes under Utility', () => {
    const utility = paletteGroups().find((group) => group.id === 'utility');
    expect(utility?.types).toEqual(['reroute', 'namedReroute', 'namedRerouteUsage']);
    expect(utility?.title).toBe('Utility');
  });

  it('lets socket labels follow the node', () => {
    expect(nodeSocketLabel(createNode('lerp', 0, 0), 't')).toBe('Mix');
    expect(nodeSocketLabel(createNode('texture', 0, 0), 'rgb')).toBe('Colour');
  });
});

describe('reroutes', () => {
  it('is a small dot with both pins at its middle', () => {
    const reroute = createNode('reroute', 100, 50);
    expect(nodeSize(reroute)).toEqual({ width: REROUTE_SIZE, height: REROUTE_SIZE });
    expect(socketPosition(reroute, 'in', 'input')).toEqual({ x: 100, y: 50 + REROUTE_SIZE / 2 });
    expect(socketPosition(reroute, 'out', 'output')).toEqual({ x: 100 + REROUTE_SIZE, y: 50 + REROUTE_SIZE / 2 });
    expect(measureCard(reroute).inputs.in).toBe(REROUTE_SIZE / 2);
  });

  it('splits a wire on a double-click, and the consumer keeps its wire', () => {
    const graph = graphOf([{ id: 't', type: 'texture', sampler: 0, texCoord: 0, ...at }, { id: 'o', type: 'output', ...at }], [['t', 'alpha', 'o', 'alpha']]);
    const { graph: next, rerouteId } = insertReroute(graph, 'e0', 200, 100);
    expect(rerouteId).toBeTruthy();
    const reroute = next.nodes.find((node) => node.id === rerouteId)!;
    expect(reroute).toMatchObject({ type: 'reroute', x: 200 - REROUTE_SIZE / 2, y: 100 - REROUTE_SIZE / 2 });
    expect(next.edges.find((edge) => edge.id === 'e0')).toMatchObject({ from: { node: rerouteId, socket: 'out' }, to: { node: 'o', socket: 'alpha' } });
    expect(next.edges.some((edge) => edge.from.node === 't' && edge.to.node === rerouteId)).toBe(true);
    // It takes the colour of what flows through it.
    expect(socketType(next, rerouteId!, 'out', 'output')).toBe('alpha');
    expect(insertReroute(graph, 'missing', 0, 0).rerouteId).toBeNull();
  });

  it('carries texture coordinates, which a maths node never does', () => {
    const graph = graphOf([{ id: 'uv', type: 'texCoord', source: { kind: 'uvSet', set: 0 }, tilingU: 1, tilingV: 1, offsetU: 0, offsetV: 0, rotation: 0, ...at }, { id: 'r', type: 'reroute', ...at }, { id: 'm', type: 'multiply', ...at }]);
    expect(canConnect(graph, { node: 'uv', socket: 'uv', side: 'output' }, { node: 'r', socket: 'in', side: 'input' }).ok).toBe(true);
    expect(canConnect(graph, { node: 'uv', socket: 'uv', side: 'output' }, { node: 'm', socket: 'a', side: 'input' }).ok).toBe(false);
  });

  it('follows types through chains of reroutes and through named reroutes', () => {
    const graph = graphOf(
      [
        { id: 't', type: 'texture', sampler: 0, texCoord: 0, ...at },
        { id: 'r1', type: 'reroute', ...at },
        { id: 'r2', type: 'reroute', ...at },
        { id: 'd', type: 'namedReroute', name: 'Mask', ...at },
        { id: 'u', type: 'namedRerouteUsage', declaration: 'd', ...at },
      ],
      [['t', 'alpha', 'r1', 'in'], ['r1', 'out', 'r2', 'in'], ['r2', 'out', 'd', 'in']],
    );
    expect(socketType(graph, 'r2', 'out', 'output')).toBe('alpha');
    expect(socketType(graph, 'u', 'out', 'output')).toBe('alpha');
  });

  it('sees a loop through a named reroute', () => {
    const graph = graphOf(
      [
        { id: 'm', type: 'multiply', ...at },
        { id: 'd', type: 'namedReroute', name: 'Loop', ...at },
        { id: 'u', type: 'namedRerouteUsage', declaration: 'd', ...at },
      ],
      [['m', 'out', 'd', 'in']],
    );
    expect(wouldCycle(graph, 'u', 'm')).toBe(true);
  });

  it('names a usage after the declaration it reads, and starts it on the newest one', () => {
    const declaration = createNode('namedReroute', 0, 0, { graph: graphOf([]) });
    expect(declaration).toMatchObject({ type: 'namedReroute', name: 'Named reroute 1' });
    const graph = graphOf([declaration]);
    const usage = createNode('namedRerouteUsage', 0, 0, { graph });
    expect(usage).toMatchObject({ declaration: declaration.id });
    expect(nodeUi('namedRerouteUsage')?.nodeTitle?.(usage, graph)).toBe('Named reroute 1');
    expect(createNode('namedReroute', 0, 0, { graph })).toMatchObject({ name: 'Named reroute 2' });
  });
});

describe('recipes', () => {
  const recipe = defineRecipe({
    id: 'test.tint',
    title: 'Tinted texture',
    summary: 'A texture multiplied by a colour, ready to wire into the Material node.',
    palette: { group: 'inputs', order: 999 },
    build: (base) => ({
      nodes: [
        { ...base('tex', 0, 0), type: 'texture', sampler: 0, texCoord: 0 },
        { ...base('tint', 0, 120), type: 'constant', slot: 1 },
        { ...base('mul', 220, 40), type: 'multiply' },
      ],
      edges: [
        { from: { node: 'tex', socket: 'rgb' }, to: { node: 'mul', socket: 'a' } },
        { from: { node: 'tint', socket: 'rgb' }, to: { node: 'mul', socket: 'b' } },
      ],
      entry: { output: { node: 'mul', socket: 'out' } },
      select: ['mul'],
    }),
  });

  it('inserts several wired nodes with fresh ids at the palette position', () => {
    const { graph, newIds } = insertRecipe(graphOf([{ id: 'o', type: 'output', ...at }]), recipe, 500, 300);
    expect(graph.nodes).toHaveLength(4);
    expect(graph.edges).toHaveLength(2);
    const multiply = graph.nodes.find((node) => node.type === 'multiply')!;
    expect(newIds).toEqual([multiply.id]);
    expect(multiply).toMatchObject({ x: 720, y: 340 });
    expect(graph.edges.every((edge) => edge.to.node === multiply.id)).toBe(true);
    expect(graph.nodes.find((node) => node.type === 'constant')).toMatchObject({ slot: 1, x: 500, y: 420 });
  });

  it('wires its entry to the pin the palette was dragged from', () => {
    const { graph } = insertRecipe(graphOf([{ id: 'o', type: 'output', ...at }]), recipe, 0, 0, {}, { node: 'o', socket: 'color', side: 'input' });
    const multiply = graph.nodes.find((node) => node.type === 'multiply')!;
    expect(graph.edges).toContainEqual(expect.objectContaining({ from: { node: multiply.id, socket: 'out' }, to: { node: 'o', socket: 'color' } }));
  });
});
