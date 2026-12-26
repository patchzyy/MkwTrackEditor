// The registry's two compile hooks, exercised with test-only node types: the math area's file is
// replaced by one that registers a macro (`expand`) and a directly lowered node (`lower`). This is
// the path every area's new node takes, so it is tested here once, without any real area's nodes.

import { describe, expect, it, vi } from 'vitest';
import type { NodeCoreDef } from './nodes/registry';

vi.mock('./nodes/math', () => {
  const cores: NodeCoreDef[] = [
    {
      // One minus as a macro: lerp(1, 0, x), one stage.
      type: 'testOneMinus' as never,
      sockets: { title: 'One minus', inputs: [{ name: 'x', type: 'rgb', default: 0 }], outputs: [{ name: 'out', type: 'rgb' }] },
      polymorphic: true,
      inlineValues: true,
      expand: (node, ctx) => ({
        nodes: [{ id: ctx.id('lerp'), type: 'lerp', x: node.x, y: node.y, inputValues: { a: 1, b: 0 } }],
        edges: [],
        inputs: { x: [{ node: ctx.id('lerp'), socket: 't' }] },
        outputs: { out: { node: ctx.id('lerp'), socket: 'out' } },
      }),
    },
    {
      // A macro whose expansion is another macro.
      type: 'testDoubleMacro' as never,
      sockets: { title: 'Wrapped one minus', inputs: [{ name: 'x', type: 'rgb', default: 0 }], outputs: [{ name: 'out', type: 'rgb' }] },
      polymorphic: true,
      inlineValues: true,
      expand: (node, ctx) => ({
        nodes: [{ id: ctx.id('inner'), type: 'testOneMinus' as never, x: node.x, y: node.y } as never],
        edges: [],
        inputs: { x: [{ node: ctx.id('inner'), socket: 'x' }] },
        outputs: { out: { node: ctx.id('inner'), socket: 'out' } },
      }),
    },
    {
      // Multiply, lowered by hand through the api.
      type: 'testHandMultiply' as never,
      sockets: { title: 'Hand multiply', inputs: [{ name: 'a', type: 'rgb', default: 1 }, { name: 'b', type: 'rgb', default: 1 }], outputs: [{ name: 'out', type: 'rgb' }] },
      polymorphic: true,
      inlineValues: true,
      emitsStage: true,
      lower: (_node, _socket, api) => api.stage(api.literal(0), api.input('a'), api.input('b'), api.literal(0)),
    },
    {
      type: 'testRunaway' as never,
      sockets: { title: 'Runaway', inputs: [], outputs: [{ name: 'out', type: 'rgb' }] },
      expand: (node, ctx) => ({
        nodes: [{ ...node, id: ctx.id('again') }],
        edges: [],
        inputs: {},
        outputs: { out: { node: ctx.id('again'), socket: 'out' } },
      }),
    },
  ];
  return { MATH_NODE_CORES: cores };
});

const { compileShaderGraph } = await import('./shaderGraph');
const { createDefaultMaterialDoc } = await import('./defaults');
type Graph = import('./types').ShaderGraph;
type Node = import('./types').GraphNode;

const at = { x: 0, y: 0 };
const doc = createDefaultMaterialDoc('m');

function graphOf(nodes: Array<Record<string, unknown>>, edges: Array<[string, string, string, string]>): Graph {
  return {
    version: 2,
    nodes: nodes as unknown as Node[],
    edges: edges.map(([from, socket, to, input], index) => ({ id: `e${index}`, from: { node: from, socket }, to: { node: to, socket: input } })),
  };
}

const sources = [
  { id: 'o', type: 'output', ...at },
  { id: 't', type: 'texture', sampler: 0, texCoord: 0, ...at },
  { id: 'k', type: 'constant', slot: 0, ...at },
];

describe('expand', () => {
  it('compiles a macro exactly like the nodes it stands for, and charges its stage to it', () => {
    const macro = compileShaderGraph(graphOf([...sources, { id: 'om', type: 'testOneMinus', ...at }], [['t', 'rgb', 'om', 'x'], ['om', 'out', 'o', 'color']]), doc);
    const direct = compileShaderGraph(graphOf([...sources, { id: 'l', type: 'lerp', inputValues: { a: 1, b: 0 }, ...at }], [['t', 'rgb', 'l', 't'], ['l', 'out', 'o', 'color']]), doc);
    expect(macro.ok).toBe(true);
    expect(macro.tevStages).toEqual(direct.tevStages);
    expect(macro.nodeStages).toEqual({ om: [0] });
  });

  it('expands macros inside macros, and passes an unwired input\'s value through', () => {
    const nested = compileShaderGraph(graphOf([...sources, { id: 'w', type: 'testDoubleMacro', inputValues: { x: 0.5 }, ...at }], [['w', 'out', 'o', 'color']]), doc);
    const direct = compileShaderGraph(graphOf([...sources, { id: 'l', type: 'lerp', inputValues: { a: 1, b: 0, t: 0.5 }, ...at }], [['l', 'out', 'o', 'color']]), doc);
    expect(nested.ok).toBe(true);
    expect(nested.tevStages).toEqual(direct.tevStages);
    expect(Object.keys(nested.nodeStages ?? {})).toEqual(['w']);
  });

  it('reports a problem inside a macro on the macro, in its own name', () => {
    const compiled = compileShaderGraph(graphOf([...sources, { id: 'om', type: 'testOneMinus', ...at }], [['t', 'rgb', 'om', 'x'], ['t', 'rgb', 'o', 'color']]), doc);
    const note = compiled.diagnostics.find((entry) => entry.nodeId === 'om');
    expect(note?.message).toContain('One minus');
    expect(compiled.diagnostics.some((entry) => entry.nodeId?.includes('::'))).toBe(false);
  });

  it('refuses a macro that never stops expanding', () => {
    const compiled = compileShaderGraph(graphOf([...sources, { id: 'r', type: 'testRunaway', ...at }], [['r', 'out', 'o', 'color']]), doc);
    expect(compiled.ok).toBe(false);
    expect(compiled.diagnostics).toContainEqual(expect.objectContaining({ severity: 'error', nodeId: 'r' }));
  });
});

describe('lower', () => {
  it('lowers through the api exactly like the built-in step it imitates', () => {
    const hand = compileShaderGraph(graphOf([...sources, { id: 'h', type: 'testHandMultiply', ...at }], [['t', 'rgb', 'h', 'a'], ['k', 'rgb', 'h', 'b'], ['h', 'out', 'o', 'color']]), doc);
    const builtin = compileShaderGraph(graphOf([...sources, { id: 'm', type: 'multiply', ...at }], [['t', 'rgb', 'm', 'a'], ['k', 'rgb', 'm', 'b'], ['m', 'out', 'o', 'color']]), doc);
    expect(hand.ok).toBe(true);
    expect(hand.tevStages).toEqual(builtin.tevStages);
    expect(hand.nodeStages).toEqual({ h: [0] });
  });
});
