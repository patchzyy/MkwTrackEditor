// Wave subtrees (Wave, Colour, values and maths over time) folded into baked per-frame values.
// Owned by the texture / time area; compile pipeline pass 4 (see `compilePipeline.ts`).
//
// The TEV has no clock, so a Wave cannot be a stage operand. What it *can* be is a konst colour that
// a colour animation (CLR0) changes every frame. This pass finds every subtree whose value depends
// on a Wave and on nothing the hardware has to compute per pixel — Waves, Colours, plain numbers and
// the maths between them, Unreal's `Time → Sine → Lerp(A, B)` — evaluates it on the CPU once per
// frame (`FOLD_EVAL`, the maths area's evaluator), and replaces it with one konst read of a slot the
// konst allocator hands out for the animation. A finisher then writes the frames into that slot's
// CLR0 entry and records the bake in `CompiledShader.bakedValues`.
//
//     Wave ─┐
//   Colour1 ─ Lerp ─ Multiply(Texture) ─ Material      becomes      Konst slot n ─ Multiply(Texture) ─ Material
//   Colour2 ─┘                                                       (+ CLR0 on Colour n+1)
//
// The folded subtree costs no stage at all. A Wave wired into a Panner's or Rotator's `time` is not
// this pass's: the coordinate pass bakes that into the SRT0 track (graphAnimation.ts).
//
// Retail fast path: a graph with no Wave feeding a colour or alpha input comes back as the same
// object.

import type { CompilePass } from './compilePass';
import { originOf } from './compilePass';
import { chooseLoopLength, LOOP_SPEED_LIMIT, LOOP_SPEED_TOLERANCE, MAX_ANIMATION_FRAMES } from './graphAnimation';
import { konstAllocatorFor, quantiseU8, type KonstAnimatedHalf } from './graphConstants';
import { FOLD_EVAL, foldNode, type FoldValue } from './graphEval';
import { waveLoopAxis, waveValue, WAVE_FRAMES_PER_SECOND, type WaveParams } from './graphWave';
import { graphNodeSpec, isPolymorphicNodeType } from './nodes';
import type { GraphWaveNode } from './nodes/texture';
import type { GraphEdge, GraphNode, GxColor, GxColorAnimDoc, GxMaterialDoc } from './types';

/** A baked colour table longer than this (frames) earns a warning: it is 4 bytes a frame in the file. */
export const WAVE_BAKE_WARN_FRAMES = 1200;

type Domain = 'rgb' | 'alpha';

/** One subtree folded into one konst read. */
interface FoldRoot {
  node: GraphNode;
  socket: string;
  /** The wires out of the subtree, retargeted to the konst read. */
  edges: GraphEdge[];
  domains: Set<Domain>;
  /** Every node folded into it, the root included. */
  members: Set<string>;
  waves: GraphWaveNode[];
}

/** Compile pipeline pass 4. See the file comment. */
export const foldWaves: CompilePass = (graph, ctx) => {
  if (!graph.nodes.some((node) => node.type === 'wave')) return graph;
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const into = new Map<string, GraphEdge>();
  const out = new Map<string, GraphEdge[]>();
  for (const edge of graph.edges) {
    into.set(`${edge.to.node}|${edge.to.socket}`, edge);
    const list = out.get(edge.from.node) ?? [];
    list.push(edge);
    out.set(edge.from.node, list);
  }
  const inputSpec = (node: GraphNode, socket: string) => graphNodeSpec(node.type).inputs.find((entry) => entry.name === socket);

  // --- which nodes fold, and which depend on a wave ------------------------------------------
  const foldable = new Map<string, boolean>();
  const isFoldable = (id: string, stack = new Set<string>()): boolean => {
    const known = foldable.get(id);
    if (known !== undefined) return known;
    const node = byId.get(id);
    if (!node || stack.has(id)) return false;
    stack.add(id);
    let result: boolean;
    if (node.type === 'wave' || node.type === 'constant' || node.type === 'value') result = true;
    else if (FOLD_EVAL[node.type] === undefined) result = false;
    else {
      result = graphNodeSpec(node.type).inputs.every((socket) => {
        const edge = into.get(`${node.id}|${socket.name}`);
        return !edge || isFoldable(edge.from.node, stack);
      });
    }
    stack.delete(id);
    foldable.set(id, result);
    return result;
  };
  const varying = new Map<string, boolean>();
  const isVarying = (id: string, stack = new Set<string>()): boolean => {
    const known = varying.get(id);
    if (known !== undefined) return known;
    const node = byId.get(id);
    if (!node || stack.has(id)) return false;
    stack.add(id);
    const result = node.type === 'wave'
      || graphNodeSpec(node.type).inputs.some((socket) => {
        const edge = into.get(`${node.id}|${socket.name}`);
        return edge !== undefined && inputSpec(node, socket.name)?.type !== 'curve' && inputSpec(node, socket.name)?.type !== 'uv' && isVarying(edge.from.node, stack);
      });
    stack.delete(id);
    varying.set(id, result);
    return result;
  };
  const folds = (id: string) => isFoldable(id) && isVarying(id);

  // --- which pipeline a wire ends up in ------------------------------------------------------
  const domainMemo = new Map<string, Set<Domain>>();
  const domainsOfInput = (node: GraphNode, socket: string, stack: Set<string>): Set<Domain> => {
    if (!isPolymorphicNodeType(node.type)) {
      const type = inputSpec(node, socket)?.type;
      return new Set(type === 'rgb' || type === 'alpha' ? [type] : []);
    }
    return domainsOfOutputs(node, stack);
  };
  const domainsOfOutputs = (node: GraphNode, stack: Set<string>): Set<Domain> => {
    const known = domainMemo.get(node.id);
    if (known) return known;
    if (stack.has(node.id)) return new Set();
    stack.add(node.id);
    const result = new Set<Domain>();
    for (const edge of out.get(node.id) ?? []) {
      const to = byId.get(edge.to.node);
      if (to) for (const domain of domainsOfInput(to, edge.to.socket, stack)) result.add(domain);
    }
    stack.delete(node.id);
    domainMemo.set(node.id, result);
    return result;
  };

  // --- the roots: folding nodes read by something that does not fold -------------------------
  const roots = new Map<string, FoldRoot>();
  for (const node of graph.nodes) {
    if (!folds(node.id)) continue;
    for (const edge of out.get(node.id) ?? []) {
      const to = byId.get(edge.to.node);
      if (!to) continue;
      const type = inputSpec(to, edge.to.socket)?.type;
      if (type === 'curve' || type === 'uv') continue; // a Panner's clock, or a mistake the compiler reports
      if (folds(to.id)) continue; // absorbed into a bigger fold
      const key = `${node.id}|${edge.from.socket}`;
      const root = roots.get(key) ?? { node, socket: edge.from.socket, edges: [], domains: new Set<Domain>(), members: new Set<string>(), waves: [] };
      root.edges.push(edge);
      for (const domain of domainsOfInput(to, edge.to.socket, new Set())) root.domains.add(domain);
      roots.set(key, root);
    }
  }
  if (roots.size === 0) return graph;

  for (const root of roots.values()) {
    const stack = [root.node.id];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (root.members.has(id)) continue;
      root.members.add(id);
      const node = byId.get(id)!;
      if (node.type === 'wave') root.waves.push(node);
      for (const socket of graphNodeSpec(node.type).inputs) {
        const edge = into.get(`${id}|${socket.name}`);
        if (edge && isFoldable(edge.from.node)) stack.push(edge.from.node);
      }
    }
  }

  // --- slots -------------------------------------------------------------------------------
  const allocator = konstAllocatorFor(ctx, graph);
  const placed: Array<FoldRoot & { slot: number; half: KonstAnimatedHalf }> = [];
  for (const root of roots.values()) {
    if (root.domains.size === 0) continue; // reaches no output: the compiler says it is not wired
    const half: KonstAnimatedHalf = root.domains.size === 2 ? 'rgba' : root.domains.has('alpha') ? 'alpha' : 'rgb';
    const slot = allocator.requestAnimatedSlot(originOf(ctx, root.node.id), half);
    if (slot === null) {
      ctx.diagnostics.push({
        severity: 'error',
        message: 'Every one of the material\'s four colour slots is already in use, so this wave has nowhere to go. Free a Colour node, or bake fewer waves.',
        nodeId: root.node.id,
      });
      continue;
    }
    placed.push({ ...root, slot, half });
  }
  if (placed.length === 0) return graph;

  // --- the rewritten graph -----------------------------------------------------------------
  const retarget = new Map<string, { node: string; socket: string }>();
  const added: GraphNode[] = [];
  for (const root of placed) {
    const id = `${root.node.id}::wave${root.socket === 'out' ? '' : `.${root.socket}`}`;
    ctx.origin.set(id, root.node.id);
    added.push({ id, type: 'constant', slot: root.slot, x: root.node.x, y: root.node.y } as GraphNode);
    for (const edge of root.edges) {
      const to = byId.get(edge.to.node)!;
      const domain = [...domainsOfInput(to, edge.to.socket, new Set())][0] ?? 'rgb';
      retarget.set(edge.id, { node: id, socket: domain === 'alpha' ? 'alpha' : 'rgb' });
    }
  }
  let edges = graph.edges.map((edge) => {
    const from = retarget.get(edge.id);
    return from ? { ...edge, from } : edge;
  });
  let nodes = [...graph.nodes, ...added];
  // What only the folded subtrees read is gone: no stage for it, and no "not wired" message.
  const folded = new Set(placed.flatMap((root) => [...root.members]));
  for (let changed = true; changed;) {
    changed = false;
    const reads = new Set(edges.map((edge) => edge.from.node));
    const dead = nodes.filter((node) => folded.has(node.id) && !reads.has(node.id));
    if (dead.length === 0) break;
    const gone = new Set(dead.map((node) => node.id));
    nodes = nodes.filter((node) => !gone.has(node.id));
    edges = edges.filter((edge) => !gone.has(edge.to.node) && !gone.has(edge.from.node));
    changed = true;
  }

  // --- the bake ------------------------------------------------------------------------------
  const bySlot = new Map<number, typeof placed>();
  for (const root of placed) bySlot.set(root.slot, [...(bySlot.get(root.slot) ?? []), root]);
  const timebase = ctx.compileContext?.timebase ?? { canCreateFiles: true, files: [] };
  const bakes: Array<{ slot: number; entry: GxColorAnimDoc; first: GxColor; lanes: boolean[]; members: Set<string> }> = [];
  for (const [slot, group] of bySlot) {
    const waves = [...new Set(group.flatMap((root) => root.waves))];
    const axes = waves.map((wave) => waveLoopAxis(wave));
    const pins = waves.map((wave) => wave.loopFrames).filter((value): value is number => typeof value === 'number' && value >= 1);
    const lengths = timebase.files.filter((file) => file.kind === 'clr0' && file.loop).map((file) => file.duration);
    const choice = chooseLoopLength(axes, lengths, { fixed: pins.length > 0 ? pins[pins.length - 1] : undefined, canCreate: timebase.canCreateFiles });
    const frames = Math.max(1, Math.min(MAX_ANIMATION_FRAMES, choice.frames));
    const periods = new Map<string, WaveParams>();
    waves.forEach((wave, index) => {
      const count = Math.abs(choice.counts[index] ?? 0);
      const exact = axes[index].rate * frames;
      const seamless = count >= 1 && Math.abs(count - exact) <= LOOP_SPEED_LIMIT * Math.abs(exact);
      const period = seamless ? frames / count / WAVE_FRAMES_PER_SECOND : wave.period;
      const params: WaveParams = { shape: wave.shape, period, phase: wave.phase };
      if (wave.duty !== undefined) params.duty = wave.duty;
      periods.set(wave.id, params);
      if (!seamless) {
        ctx.diagnostics.push({ severity: 'warning', message: `This wave does not fit a whole number of times into the ${frames}-frame loop, so it jumps when the loop restarts.`, nodeId: wave.id });
      } else if (Math.abs(period - wave.period) > 1e-9 * wave.period && !(timebase.canCreateFiles && wave.loopFrames === undefined && choice.error <= LOOP_SPEED_TOLERANCE)) {
        ctx.diagnostics.push({ severity: 'warning', message: `The wave's period was rounded to ${Number(period.toFixed(3))} s to loop seamlessly in ${frames} frames.`, nodeId: wave.id });
      }
    });
    if (frames > WAVE_BAKE_WARN_FRAMES && ctx.compileContext) {
      ctx.diagnostics.push({
        severity: 'warning',
        message: `These waves only line up again after ${(frames / WAVE_FRAMES_PER_SECOND).toFixed(1)} s, so their colour animation is ${frames} frames long. Periods that divide each other keep it short.`,
        nodeId: waves[0]?.id,
      });
    }
    const base = ctx.material.konstColors[slot] ?? { r: 1, g: 1, b: 1, a: 1 };
    const lanes = [false, false, false, false];
    const table: number[][] = Array.from({ length: frames + 1 }, () => [quantiseU8(base.r), quantiseU8(base.g), quantiseU8(base.b), quantiseU8(base.a)]);
    const members = new Set<string>();
    for (const root of group) {
      for (const id of root.members) members.add(id);
      const rgb = root.half !== 'alpha';
      const alpha = root.half !== 'rgb';
      if (rgb) lanes[0] = lanes[1] = lanes[2] = true;
      if (alpha) lanes[3] = true;
      for (let frame = 0; frame <= frames; frame++) {
        const memo = new Map<string, FoldValue | null>();
        const value = evaluate(root.node, root.socket, frame, byId, into, periods, ctx.material, memo, new Set());
        if (!value) continue;
        if (rgb) for (let lane = 0; lane < 3; lane++) table[frame][lane] = quantiseU8(laneOf(value, lane));
        if (alpha) table[frame][3] = quantiseU8(value.length === 4 ? value[3] : value[0]);
      }
    }
    const packed = table.map(([r, g, b, a]) => ((r << 24) | (g << 16) | (b << 8) | a) >>> 0);
    const mask = ((lanes[0] ? 0 : 0xffffff00) | (lanes[3] ? 0 : 0xff)) >>> 0;
    const entry: GxColorAnimDoc = { duration: frames, loop: true, mask, frames: packed, constant: false };
    const file = timebase.files.find((candidate) => candidate.kind === 'clr0' && candidate.loop && candidate.duration === frames);
    if (file) entry.file = file.name;
    const first = { r: table[0][0] / 255, g: table[0][1] / 255, b: table[0][2] / 255, a: table[0][3] / 255 };
    bakes.push({ slot, entry, first, lanes, members });
  }

  ctx.finishers.push((compiled, finishCtx) => {
    const next = { ...compiled };
    const baked: NonNullable<typeof next.bakedValues> = { ...(next.bakedValues ?? {}) };
    let animations = next.animations;
    if (animations) animations = { ...animations, color: [...animations.color] };
    for (const bake of bakes) {
      if (animations) {
        while (animations.color.length <= 7 + bake.slot) animations.color.push(null);
        animations.color[7 + bake.slot] = { ...bake.entry, frames: [...bake.entry.frames] };
      }
      for (const id of bake.members) baked[originOf(finishCtx, id)] = { konstSlot: bake.slot, frames: bake.entry.duration };
    }
    next.bakedValues = baked;
    if (animations) next.animations = animations;
    // The colour the material holds while the animation is not playing is its first frame. That is
    // written last of all — the finisher list is read as it grows — because `allocateConstants`
    // (pushed after this pass) writes the static konst colours from the material.
    finishCtx.finishers.push((done) => {
      const konst = (done.konstColors ?? finishCtx.material.konstColors).map((color) => ({ ...color })) as GxMaterialDoc['konstColors'];
      for (const bake of bakes) {
        const color = { ...konst[bake.slot] };
        if (bake.lanes[0]) Object.assign(color, { r: bake.first.r, g: bake.first.g, b: bake.first.b });
        if (bake.lanes[3]) color.a = bake.first.a;
        konst[bake.slot] = color;
      }
      return { ...done, konstColors: konst };
    });
    return next;
  });

  return { ...graph, nodes, edges };
};

function laneOf(value: FoldValue, lane: number): number {
  return value.length === 1 ? value[0] : value[Math.min(lane, value.length - 1)];
}

/** A node's value at one frame, folded on the CPU. */
function evaluate(
  node: GraphNode,
  socket: string,
  frame: number,
  byId: Map<string, GraphNode>,
  into: Map<string, GraphEdge>,
  periods: Map<string, WaveParams>,
  material: GxMaterialDoc,
  memo: Map<string, FoldValue | null>,
  stack: Set<string>,
): FoldValue | null {
  const key = `${node.id}|${socket}`;
  if (memo.has(key)) return memo.get(key)!;
  if (stack.has(key)) return null;
  stack.add(key);
  let result: FoldValue | null = null;
  if (node.type === 'wave') {
    const params = periods.get(node.id) ?? { shape: node.shape, period: node.period, phase: node.phase, duty: node.duty };
    result = [waveValue(params, { min: node.min, max: node.max }, frame)];
  } else if (node.type === 'constant') {
    result = konstValue(node, socket, material);
  } else {
    const inputs: Record<string, FoldValue | undefined> = {};
    for (const spec of graphNodeSpec(node.type).inputs) {
      const edge = into.get(`${node.id}|${spec.name}`);
      if (edge) {
        const source = byId.get(edge.from.node);
        inputs[spec.name] = source ? evaluate(source, edge.from.socket, frame, byId, into, periods, material, memo, stack) ?? undefined : undefined;
      } else {
        inputs[spec.name] = literalValue(node.inputValues?.[spec.name] as unknown, socket === 'alpha', spec.default);
      }
    }
    result = foldNode(node as unknown as Parameters<typeof foldNode>[0], inputs, socket);
  }
  stack.delete(key);
  memo.set(key, result);
  return result;
}

/** What a typed-in value (a number, or a colour once inline colours exist) reads as. */
function literalValue(value: unknown, alpha: boolean, fallback: number | undefined): FoldValue | undefined {
  if (typeof value === 'number') return [value];
  if (value && typeof value === 'object') {
    const color = value as Partial<GxColor>;
    return alpha ? [color.a ?? 1] : [color.r ?? 0, color.g ?? 0, color.b ?? 0];
  }
  return fallback === undefined ? undefined : [fallback];
}

/** A Colour node's value: the konst colour (or one lane of it, or a hardware fraction) it reads. */
function konstValue(node: Extract<GraphNode, { type: 'constant' }>, socket: string, material: GxMaterialDoc): FoldValue {
  const slot = Math.max(0, Math.min(3, node.slot));
  const color = material.konstColors[slot] ?? { r: 1, g: 1, b: 1, a: 1 };
  const byte = (value: number) => quantiseU8(value) / 255;
  const lanes = [byte(color.r), byte(color.g), byte(color.b), byte(color.a)];
  const fraction = (sel: number) => [255, 223, 191, 159, 128, 96, 64, 32][sel] / 255;
  if (socket === 'alpha') {
    const sel = node.alphaSel ?? 0x1c + slot;
    if (sel < 0x08) return [fraction(sel)];
    return [lanes[(sel - 0x10) >> 2] ?? lanes[3]];
  }
  const sel = node.colorSel ?? 0x0c + slot;
  if (sel < 0x08) return [fraction(sel)];
  if (sel <= 0x0f) return lanes.slice(0, 3);
  return [lanes[(sel - 0x10) >> 2] ?? lanes[3]];
}
