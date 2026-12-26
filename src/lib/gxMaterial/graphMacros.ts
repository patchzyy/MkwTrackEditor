// Tidying an expanded graph before its constants are placed: constant folding and the peepholes
// that make the maths nodes cheap. Called by the `allocateConstants` pass (`graphConstants.ts`),
// i.e. after every macro has been expanded (`expandMacros`) and every wave folded (`foldWaves`),
// so it sees only built-in steps, sources and Break out / Swizzle.
//
// Only nodes the *author* made are touched. A decompiled node carries the stage it came from
// (`stageTemplate`) and an `s<n>…` id; folding or rewriting one could change a retail material's
// stages, so they are left exactly as they are, and a decompiled graph passes through untouched
// (the same object comes back).
//
// - **Folding.** A step whose every input is a constant (a Constant, a Constant colour, a value
//   typed into the input) is worked out here, with `FOLD_EVAL`, and its readers get the result
//   typed in instead. One minus of a Constant, a Multiply of two Constants, a Desaturation of a
//   Constant colour: no stage at all.
// - **One minus for free.** `multiply(y, 1 - x)` is `lerp(y, 0, x)`, and `lerp(a, b, 1 - t)` is
//   `lerp(b, a, t)`: one stage either way, so the subtract disappears.
// - **Identity steps.** A Saturate (and a Power of 1, a Clamp to 0..1) is a scale by one with a
//   clamp; every authored step clamps already and a source is 0..1 by nature, so it goes.
// - **Make colour of one source's channels** is a Swizzle: no stage at all.
// - **Multiplying by more than 1** (a Divide by less than 1, a Multiply by 2.5) becomes a multiply
//   by a fraction and the step's own ×2 / ×4 scale.

import { originOf, type CompilePassContext } from './compilePass';
import { FOLD_EVAL, type FoldValue } from './graphEval';
import { acceptsInlineValue, inlineInputValue, isInlineColor } from './graphLiterals';
import { graphNodeSpec, isPolymorphicNodeType, nodeTypeEmitsStage } from './nodes';
import type { GraphChannel } from './nodes/math';
import type { GraphEdge, GraphInlineLiteral, GraphNode, ShaderGraph } from './types';

// ---------------------------------------------------------------------------------- helpers

const DECOMPILED_ID = /^s\d+[a-z]+$/;

/** A node the author placed (or a macro of theirs expanded into), as opposed to one the decompiler made. */
export function isAuthoredNode(node: GraphNode): boolean {
  return node.stageTemplate === undefined && node.unusedResult !== true && !DECOMPILED_ID.test(node.id);
}

/** The colour / alpha pipeline each polymorphic node is lowered in, as far as the wires say. */
export type PipelineMap = ReadonlyMap<string, 'rgb' | 'alpha'>;

/**
 * Which pipeline each polymorphic node belongs to. Polymorphic nodes wired to each other share a
 * type (the editor enforces it), so they are grouped, and a group takes the type of any fixed-type
 * socket it touches: an input it feeds (the Material's alpha) or an output it reads (a texture's
 * alpha). Break out's outputs fit either pipeline, so they say nothing. Nodes nothing types are
 * absent; they are not reached from the output anyway.
 */
export function inferPipelines(graph: ShaderGraph): PipelineMap {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    parent.set(id, root);
    return root;
  };
  for (const node of graph.nodes) if (isPolymorphicNodeType(node.type)) parent.set(node.id, node.id);
  const typed = new Map<string, 'rgb' | 'alpha'>();
  const note = (id: string, type: string | undefined) => {
    if (type !== 'rgb' && type !== 'alpha') return;
    const root = find(id);
    if (!typed.has(root)) typed.set(root, type);
  };
  for (const edge of graph.edges) {
    const from = byId.get(edge.from.node);
    const to = byId.get(edge.to.node);
    if (!from || !to) continue;
    const fromPoly = parent.has(from.id);
    const toPoly = parent.has(to.id);
    if (fromPoly && toPoly) parent.set(find(from.id), find(to.id));
  }
  for (const edge of graph.edges) {
    const from = byId.get(edge.from.node);
    const to = byId.get(edge.to.node);
    if (!from || !to) continue;
    if (parent.has(from.id) && !parent.has(to.id)) note(from.id, graphNodeSpec(to.type).inputs.find((input) => input.name === edge.to.socket)?.type);
    if (parent.has(to.id) && !parent.has(from.id)) {
      const output = graphNodeSpec(from.type).outputs.find((entry) => entry.name === edge.from.socket);
      if (output && !output.adapts) note(to.id, output.type);
    }
  }
  const result = new Map<string, 'rgb' | 'alpha'>();
  for (const id of parent.keys()) {
    const type = typed.get(find(id));
    if (type) result.set(id, type);
  }
  return result;
}

/** A literal as lanes. */
function lanesOf(value: GraphInlineLiteral): number[] {
  return typeof value === 'number' ? [value] : [value.r, value.g, value.b];
}

/** Lanes as a literal: one number when they agree. */
export function literalOfLanes(lanes: FoldValue): GraphInlineLiteral {
  const colour = lanes.length >= 3 ? lanes.slice(0, 3) : [lanes[0], lanes[0], lanes[0]];
  return colour[0] === colour[1] && colour[1] === colour[2] ? colour[0] : { r: colour[0], g: colour[1], b: colour[2] };
}

/** A mutable working copy of a graph with the lookups the rewrites need. */
class Work {
  nodes: GraphNode[];
  edges: GraphEdge[];
  changed = false;
  private serial = 0;

  constructor(graph: ShaderGraph, private readonly ctx: CompilePassContext) {
    this.nodes = graph.nodes;
    this.edges = graph.edges;
  }

  node(id: string): GraphNode | undefined {
    return this.nodes.find((node) => node.id === id);
  }

  incoming(nodeId: string, socket: string): GraphEdge | undefined {
    return this.edges.find((edge) => edge.to.node === nodeId && edge.to.socket === socket);
  }

  outgoing(nodeId: string): GraphEdge[] {
    return this.edges.filter((edge) => edge.from.node === nodeId);
  }

  replaceNode(next: GraphNode): void {
    this.nodes = this.nodes.map((node) => (node.id === next.id ? next : node));
    this.changed = true;
  }

  addNode(node: GraphNode, cameFrom: string): void {
    this.nodes = [...this.nodes, node];
    this.ctx.origin.set(node.id, originOf(this.ctx, cameFrom));
    this.changed = true;
  }

  removeNode(id: string): void {
    this.nodes = this.nodes.filter((node) => node.id !== id);
    this.edges = this.edges.filter((edge) => edge.from.node !== id && edge.to.node !== id);
    this.changed = true;
  }

  removeEdge(edgeId: string): void {
    this.edges = this.edges.filter((edge) => edge.id !== edgeId);
    this.changed = true;
  }

  addEdge(from: { node: string; socket: string }, to: { node: string; socket: string }, cameFrom?: string): void {
    const id = `${to.node}::w${this.serial++}`;
    if (cameFrom) this.ctx.edgeOrigin.set(id, this.ctx.edgeOrigin.get(cameFrom) ?? cameFrom);
    this.edges = [...this.edges, { id, from, to }];
    this.changed = true;
  }

  moveEdgeSource(edgeId: string, from: { node: string; socket: string }): void {
    this.edges = this.edges.map((edge) => (edge.id === edgeId ? { ...edge, from } : edge));
    this.changed = true;
  }

  /** Sets (or removes) an inline value, keeping every other field. */
  setInline(nodeId: string, socket: string, value: GraphInlineLiteral | undefined): void {
    const node = this.node(nodeId);
    if (!node) return;
    const values = { ...node.inputValues };
    if (value === undefined) delete values[socket];
    else values[socket] = value;
    const { inputValues: _old, ...rest } = node;
    this.replaceNode((Object.keys(values).length > 0 ? { ...rest, inputValues: values } : rest) as GraphNode);
  }

  /** What an input reads: its wire, else its literal (typed-in value or the socket's default). */
  operand(nodeId: string, socket: string): { edge: GraphEdge } | { value: GraphInlineLiteral } {
    const edge = this.incoming(nodeId, socket);
    if (edge) return { edge };
    return { value: inlineInputValue(this.node(nodeId)!, socket) };
  }

  /** Points an input at what `operand` described. */
  feed(nodeId: string, socket: string, operand: { edge: GraphEdge } | { value: GraphInlineLiteral }): void {
    const current = this.incoming(nodeId, socket);
    if (current) this.removeEdge(current.id);
    if ('edge' in operand) {
      this.addEdge(operand.edge.from, { node: nodeId, socket }, operand.edge.id);
      this.setInline(nodeId, socket, undefined);
    } else {
      this.setInline(nodeId, socket, operand.value);
    }
  }

  graph(original: ShaderGraph): ShaderGraph {
    return this.changed ? { ...original, nodes: this.nodes, edges: this.edges } : original;
  }
}

// ---------------------------------------------------------------------------------- folding

/** Types folded when every input is a constant. Macros are expanded by now; sources have no inputs. */
const FOLDABLE = new Set(['multiply', 'add', 'subtract', 'lerp', 'scale', 'compare', 'breakOut', 'swizzle']);

/** The constant an input reads, or null when it reads something only the hardware knows. */
function constantInput(work: Work, node: GraphNode, socket: string, wholeSource: boolean): FoldValue | null {
  const edge = work.incoming(node.id, socket);
  if (!edge) {
    if (!acceptsInlineValue(node, socket)) return null;
    return lanesOf(inlineInputValue(node, socket));
  }
  const from = work.node(edge.from.node);
  if (!from) return null;
  if (from.type === 'value') return [from.value];
  if (from.type === 'colorValue') {
    const { r, g, b, a } = from.color;
    if (wholeSource) return [r, g, b, a];
    return edge.from.socket === 'alpha' ? [a] : [r, g, b];
  }
  return null;
}

function foldConstants(work: Work, pipelines: PipelineMap): void {
  for (const node of [...work.nodes]) {
    if (!FOLDABLE.has(node.type) || !isAuthoredNode(node)) continue;
    const register = (node as { outputRegister?: unknown }).outputRegister;
    if (register !== undefined && register !== 'prev') continue;
    const evaluate = FOLD_EVAL[node.type];
    const inputs: Record<string, FoldValue> = {};
    const wholeSource = node.type === 'breakOut' || node.type === 'swizzle';
    let constant = true;
    for (const input of graphNodeSpec(node.type).inputs) {
      const value = constantInput(work, node, input.name, wholeSource);
      if (value === null) {
        // "A = B" on an If and the like: an unwired input with no default simply is not there.
        if (!work.incoming(node.id, input.name) && input.default === undefined && !wholeSource) continue;
        constant = false;
        break;
      }
      inputs[input.name] = value;
    }
    if (!constant) continue;
    const readers = work.outgoing(node.id);
    if (readers.length === 0) continue;
    const results = new Map<string, FoldValue>();
    for (const edge of readers) {
      if (results.has(edge.from.socket)) continue;
      const value = evaluate(inputs, node as never, edge.from.socket);
      if (!value) {
        constant = false;
        break;
      }
      results.set(edge.from.socket, value);
    }
    if (!constant) continue;
    for (const edge of readers) {
      const value = results.get(edge.from.socket)!;
      replaceReader(work, edge, value, node.id, pipelines);
    }
    work.removeNode(node.id);
  }
}

/** Gives one reader of a folded node its value: typed into the input, else from a Constant node. */
function replaceReader(work: Work, edge: GraphEdge, value: FoldValue, cameFrom: string, pipelines: PipelineMap): void {
  const reader = work.node(edge.to.node);
  if (!reader) return;
  work.removeEdge(edge.id);
  if (acceptsInlineValue(reader, edge.to.socket)) {
    work.setInline(reader.id, edge.to.socket, literalOfLanes(value));
    return;
  }
  const declared = graphNodeSpec(reader.type).inputs.find((input) => input.name === edge.to.socket)?.type;
  const wantsAlpha = isPolymorphicNodeType(reader.type) ? pipelines.get(reader.id) === 'alpha' : declared === 'alpha';
  const literal = literalOfLanes(value);
  const id = `${cameFrom}::${edge.from.socket}:${edge.to.node}:${edge.to.socket}`;
  if (typeof literal === 'number' || wantsAlpha) {
    work.addNode({ id, type: 'value', x: 0, y: 0, value: typeof literal === 'number' ? literal : literal.r }, cameFrom);
    work.addEdge({ node: id, socket: wantsAlpha ? 'alpha' : 'rgb' }, { node: reader.id, socket: edge.to.socket }, edge.id);
  } else {
    work.addNode({ id, type: 'colorValue', x: 0, y: 0, color: { ...literal, a: 1 } }, cameFrom);
    work.addEdge({ node: id, socket: 'rgb' }, { node: reader.id, socket: edge.to.socket }, edge.id);
  }
}

// ---------------------------------------------------------------------------------- peepholes

const isOne = (value: GraphInlineLiteral | undefined) => value === 1;

/** A `subtract(1, x)` the author's One minus (or Step, or Exclusion) made, read exactly once. */
function oneMinusFeeding(work: Work, edge: GraphEdge | undefined): { node: GraphNode; x: { edge: GraphEdge } | { value: GraphInlineLiteral } } | null {
  if (!edge) return null;
  const node = work.node(edge.from.node);
  if (!node || node.type !== 'subtract' || !isAuthoredNode(node)) return null;
  if ((node as { outputRegister?: unknown }).outputRegister !== undefined) return null;
  if (work.incoming(node.id, 'a') || !isOne(node.inputValues?.a as GraphInlineLiteral | undefined)) return null;
  if (work.outgoing(node.id).length !== 1) return null;
  return { node, x: work.operand(node.id, 'b') };
}

function foldOneMinus(work: Work): void {
  for (const node of [...work.nodes]) {
    if (!isAuthoredNode(node) || !work.node(node.id)) continue;
    if (node.type === 'multiply') {
      for (const [mine, other] of [['b', 'a'], ['a', 'b']] as const) {
        const found = oneMinusFeeding(work, work.incoming(node.id, mine));
        if (!found) continue;
        // y·(1 - x) = lerp(y, 0, x).
        const y = work.operand(node.id, other);
        const { inputValues: _values, ...rest } = node;
        work.replaceNode({ ...rest, type: 'lerp' } as GraphNode);
        for (const socket of ['a', 'b']) {
          const wire = work.incoming(node.id, socket);
          if (wire) work.removeEdge(wire.id);
        }
        work.removeNode(found.node.id);
        work.feed(node.id, 'a', y);
        work.feed(node.id, 'b', { value: 0 });
        work.feed(node.id, 't', found.x);
        break;
      }
    } else if (node.type === 'lerp') {
      const found = oneMinusFeeding(work, work.incoming(node.id, 't'));
      if (!found) continue;
      // lerp(a, b, 1 - t) = lerp(b, a, t).
      const a = work.operand(node.id, 'a');
      const b = work.operand(node.id, 'b');
      work.removeNode(found.node.id);
      work.feed(node.id, 'a', b);
      work.feed(node.id, 'b', a);
      work.feed(node.id, 't', found.x);
    }
  }
}

/** A scale by one, with a clamp, of something that is 0..1 already. */
function bypassIdentityScales(work: Work): void {
  for (const node of [...work.nodes]) {
    if (node.type !== 'scale' || !isAuthoredNode(node) || !work.node(node.id)) continue;
    if (node.scale !== 1 || node.bias !== 0 || !node.clamp || node.outputRegister !== undefined) continue;
    const input = work.incoming(node.id, 'x');
    if (!input) continue; // a literal: folding handles it
    const producer = work.node(input.from.node);
    if (!producer || producer.type === 'rawStage') continue;
    if (producer.type === 'scale' && !producer.clamp) continue;
    if (nodeTypeEmitsStage(producer.type) && !isAuthoredNode(producer)) continue;
    const readers = work.outgoing(node.id);
    if (readers.length === 0) continue;
    for (const reader of readers) work.moveEdgeSource(reader.id, input.from);
    work.removeNode(node.id);
  }
}

/** Make colour of three channels of one texture (or vertex colour) is a Swizzle. */
function makeColorAsSwizzle(work: Work): void {
  const isMask = (value: GraphInlineLiteral | undefined, lane: 1 | 2) =>
    isInlineColor(value) && value.r === 0 && value.g === (lane === 1 ? 1 : 0) && value.b === (lane === 2 ? 1 : 0);
  const channelOf = (edge: GraphEdge | undefined) => {
    if (!edge) return null;
    const node = work.node(edge.from.node);
    if (!node || node.type !== 'breakOut' || node.lane !== undefined || !isAuthoredNode(node)) return null;
    const source = work.incoming(node.id, 'in');
    if (!source) return null;
    return { node, channel: edge.from.socket as GraphChannel, source: source.from };
  };
  for (const outer of [...work.nodes]) {
    if (outer.type !== 'lerp' || !isAuthoredNode(outer) || !work.node(outer.id)) continue;
    if (work.incoming(outer.id, 't') || !isMask(outer.inputValues?.t as GraphInlineLiteral | undefined, 2)) continue;
    const innerEdge = work.incoming(outer.id, 'a');
    const inner = innerEdge ? work.node(innerEdge.from.node) : undefined;
    if (!inner || inner.type !== 'lerp' || !isAuthoredNode(inner) || work.outgoing(inner.id).length !== 1) continue;
    if (work.incoming(inner.id, 't') || !isMask(inner.inputValues?.t as GraphInlineLiteral | undefined, 1)) continue;
    const red = channelOf(work.incoming(inner.id, 'a'));
    const green = channelOf(work.incoming(inner.id, 'b'));
    const blue = channelOf(work.incoming(outer.id, 'b'));
    if (!red || !green || !blue) continue;
    const same = (a: { node: string; socket: string }, b: { node: string; socket: string }) => a.node === b.node && a.socket === b.socket;
    if (!same(red.source, green.source) || !same(red.source, blue.source)) continue;
    const readers = work.outgoing(outer.id);
    const swizzle: GraphNode = {
      id: outer.id,
      type: 'swizzle',
      x: outer.x,
      y: outer.y,
      channels: [red.channel, green.channel, blue.channel],
      alpha: 'a',
    };
    work.removeNode(inner.id);
    work.removeNode(outer.id);
    work.addNode(swizzle, outer.id);
    work.addEdge(red.source, { node: swizzle.id, socket: 'in' });
    for (const reader of readers) work.addEdge({ node: swizzle.id, socket: 'rgb' }, reader.to, reader.id);
    for (const channel of [red, green, blue]) {
      if (work.node(channel.node.id) && work.outgoing(channel.node.id).length === 0) work.removeNode(channel.node.id);
    }
  }
}

/** A multiply by more than 1: a multiply by a fraction, then the step's own ×2 / ×4. */
function scaleUpMultiplies(work: Work, ctx: CompilePassContext): void {
  for (const node of [...work.nodes]) {
    if (node.type !== 'multiply' || !work.node(node.id)) continue;
    for (const socket of ['a', 'b'] as const) {
      if (work.incoming(node.id, socket)) continue;
      const value = node.inputValues?.[socket] as GraphInlineLiteral | undefined;
      if (value === undefined) continue;
      const lanes = lanesOf(value);
      const largest = Math.max(...lanes);
      if (!(largest > 1 + 1e-9)) continue;
      if (largest > 4 + 1e-9) {
        ctx.diagnostics.push({ severity: 'warning', message: 'A step can multiply by at most 4, so this value is treated as 4.', nodeId: originOf(ctx, node.id) });
      }
      const factor = largest <= 2 ? 2 : 4;
      const scaled = lanes.map((lane) => Math.min(lane, 4) / factor);
      const scale: GraphNode = { id: `${node.id}::up`, type: 'scale', x: node.x, y: node.y, scale: factor, bias: 0, clamp: true };
      const register = (node as { outputRegister?: 'prev' | 0 | 1 | 2 }).outputRegister;
      const readers = work.outgoing(node.id);
      if (scaled.every((lane) => Math.abs(lane - 1) < 1e-9)) {
        // Exactly ×2 or ×4: no multiply at all, the scale reads the other input.
        const other = work.operand(node.id, socket === 'a' ? 'b' : 'a');
        work.removeNode(node.id);
        work.addNode({ ...scale, id: node.id, ...(register !== undefined ? { outputRegister: register } : {}) } as GraphNode, node.id);
        work.feed(node.id, 'x', other);
        for (const reader of readers) work.addEdge({ node: node.id, socket: 'out' }, reader.to, reader.id);
      } else {
        work.setInline(node.id, socket, literalOfLanes(scaled));
        if (register !== undefined) {
          const { outputRegister: _register, ...rest } = work.node(node.id) as GraphNode & { outputRegister?: unknown };
          work.replaceNode(rest as GraphNode);
        }
        work.addNode({ ...scale, ...(register !== undefined ? { outputRegister: register } : {}) } as GraphNode, node.id);
        for (const reader of readers) work.moveEdgeSource(reader.id, { node: scale.id, socket: 'out' });
        work.addEdge({ node: node.id, socket: 'out' }, { node: scale.id, socket: 'x' });
      }
      break;
    }
  }
}

/** Authored nodes that lost every reader during the rewrites go too, so nothing reports itself unwired. */
function dropOrphans(work: Work, hadReaders: ReadonlySet<string>): void {
  for (let round = 0; round < 16; round++) {
    const orphans = work.nodes.filter((node) => hadReaders.has(node.id) && isAuthoredNode(node) && node.type !== 'output'
      && work.outgoing(node.id).length === 0);
    if (orphans.length === 0) return;
    for (const node of orphans) work.removeNode(node.id);
  }
}

/**
 * Runs every rewrite until none applies. Returns `graph` itself when nothing changed, which is
 * always the case for a decompiled graph.
 */
export function simplifyAuthored(graph: ShaderGraph, ctx: CompilePassContext): ShaderGraph {
  if (!graph.nodes.some((node) => isAuthoredNode(node) && node.type !== 'output')) return graph;
  const hadReaders = new Set(graph.edges.map((edge) => edge.from.node));
  const work = new Work(graph, ctx);
  for (let round = 0; round < 8; round++) {
    const before = { nodes: work.nodes, edges: work.edges };
    foldConstants(work, inferPipelines({ ...graph, nodes: work.nodes, edges: work.edges }));
    foldOneMinus(work);
    bypassIdentityScales(work);
    makeColorAsSwizzle(work);
    scaleUpMultiplies(work, ctx);
    for (const edge of work.edges) hadReaders.add(edge.from.node);
    dropOrphans(work, hadReaders);
    if (work.nodes === before.nodes && work.edges === before.edges) break;
  }
  return work.graph(graph);
}
