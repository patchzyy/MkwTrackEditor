// Maths and colour operations, compiler half: Unreal's One minus, Clamp, Min / Max, Power, Divide,
// If, Step, Smoothstep, Remap, Cheap contrast, Blend (thirteen modes), Desaturation, Break out
// channels, Swizzle, Make colour, and the Constant colour.
//
// Every one of these is authoring-only: the decompiler never emits them, so they cannot disturb the
// retail round trip. Nearly all are macros — `expand` rewrites the node into the built-in steps
// (multiply / add / subtract / lerp / scale / compare) and the existing lowering does the rest:
// fusing, spilling, zipping. The lowerings were measured through an 8-bit model of the TEV
// (`graphEval.test.ts`): Min, Max, Clamp and Step are bit-exact; the blend modes are within a few
// steps of the textbook formula.
//
// Two are not macros. Break out channels and Swizzle read a texture's or a vertex colour's channels
// *as the hardware reads them*, through a swap table, so they are lowered by the compiler itself
// (`shaderGraph.ts`) and need their input wired straight from a source. The Constant colour is
// placed on a konst colour by the `allocateConstants` pass (`graphConstants.ts`), as are numbers
// typed into an input. Constant folding, the peepholes that make a One minus free, and the Make
// colour → Swizzle shortcut also run in that pass, after every macro is expanded.

import type * as GX from '../../../../vendor/noclip.website/src/gx/gx_enum';
import type { GraphEdge, GraphInlineLiteral, GraphNode, GraphNodeBase, GraphNodeType, GraphOutputRegister, GraphSocketSpec, GxColor } from '../types';
import { defineNodeCore, type ExpandContext, type GraphExpansion, type NodeCoreDef } from './registry';

// ---------------------------------------------------------------------------------- node types

/** A maths node whose only settings are its inputs (and where its result is stored). */
export interface GraphSimpleMathNode<T extends GraphNodeType> extends GraphNodeBase {
  type: T;
  outputRegister?: GraphOutputRegister;
}

/** Constant3Vector / Constant4Vector: a colour and its alpha, placed on a konst colour by the compiler. */
export interface GraphColorValueNode extends GraphNodeBase {
  type: 'colorValue';
  color: GxColor;
}

export interface GraphPowerNode extends GraphSimpleMathNode<'power'> {
  /** A whole number, 1..8. */
  exponent: number;
}

export interface GraphRemapNode extends GraphSimpleMathNode<'remap'> {
  inMin: number;
  inMax: number;
  outMin: number;
  outMax: number;
}

export interface GraphCheapContrastNode extends GraphSimpleMathNode<'cheapContrast'> {
  /** Unreal's CheapContrast amount: 0 leaves it alone, 1 triples the contrast. -0.5..1.5. */
  contrast: number;
}

export type GraphBlendMode = 'multiply' | 'screen' | 'overlay' | 'softLight' | 'hardLight' | 'darken' | 'lighten'
  | 'difference' | 'exclusion' | 'linearDodge' | 'linearBurn' | 'linearLight' | 'subtract';

export const GRAPH_BLEND_MODES: readonly GraphBlendMode[] = ['multiply', 'screen', 'overlay', 'softLight', 'hardLight', 'darken', 'lighten',
  'difference', 'exclusion', 'linearDodge', 'linearBurn', 'linearLight', 'subtract'];

export interface GraphBlendNode extends GraphSimpleMathNode<'blend'> {
  mode: GraphBlendMode;
}

export interface GraphDesaturateNode extends GraphSimpleMathNode<'desaturate'> {
  /** How much red, green and blue count towards the grey. Unreal's default: 0.3, 0.59, 0.11. */
  luminance: [number, number, number];
}

export type GraphChannel = 'r' | 'g' | 'b' | 'a';

export interface GraphBreakOutNode extends GraphNodeBase {
  type: 'breakOut';
  /**
   * Expansion-internal: read R/G/B through the alpha lane (`TEXA` as a colour) instead of the
   * colour lanes, so one step can read two different channels of one texture. Never set by hand.
   */
  lane?: 'color' | 'alpha';
}

export interface GraphSwizzleNode extends GraphNodeBase {
  type: 'swizzle';
  /** Which channel each of the colour output's R, G and B reads. */
  channels: [GraphChannel, GraphChannel, GraphChannel];
  /** Which channel the alpha output reads. */
  alpha: GraphChannel;
}

declare module '../types' {
  interface GraphNodeTypeMap {
    colorValue: GraphColorValueNode;
    oneMinus: GraphSimpleMathNode<'oneMinus'>;
    saturate: GraphSimpleMathNode<'saturate'>;
    clamp: GraphSimpleMathNode<'clamp'>;
    min: GraphSimpleMathNode<'min'>;
    max: GraphSimpleMathNode<'max'>;
    power: GraphPowerNode;
    divide: GraphSimpleMathNode<'divide'>;
    difference: GraphSimpleMathNode<'difference'>;
    if: GraphSimpleMathNode<'if'>;
    step: GraphSimpleMathNode<'step'>;
    smoothstep: GraphSimpleMathNode<'smoothstep'>;
    remap: GraphRemapNode;
    cheapContrast: GraphCheapContrastNode;
    blend: GraphBlendNode;
    desaturate: GraphDesaturateNode;
    breakOut: GraphBreakOutNode;
    swizzle: GraphSwizzleNode;
    makeColor: GraphSimpleMathNode<'makeColor'>;
  }
}

// ---------------------------------------------------------------------------------- expansion kit

/** An operand inside an expansion: an outer input, an inner node's output, or a literal. */
type Ref = { input: string } | { node: string; socket: string } | { value: GraphInlineLiteral };

const COMPARE_GT = 14 as GX.TevOp; // RGB8_GT: per channel in colour, A8 in alpha.
const COMPARE_EQ = 15 as GX.TevOp;

/**
 * Builds one expansion. Inner nodes get ids from `ctx.id`; an outer input used several times maps
 * to several inner sockets (the compiler reads a source twice for free and keeps a computed value
 * alive for its second read).
 */
class Kit {
  readonly nodes: GraphNode[] = [];
  readonly edges: GraphEdge[] = [];
  readonly inputs: Record<string, Array<{ node: string; socket: string }>> = {};
  private serial = 0;

  constructor(private readonly ctx: ExpandContext) {}

  /** Adds an inner node and feeds its inputs. Returns a ref to its `out` socket. */
  step(type: string, fields: Record<string, unknown>, feeds: Record<string, Ref>): { node: string; socket: string } {
    const id = this.ctx.id(`${type}${this.serial++}`);
    const node = { id, type, x: 0, y: 0, ...fields } as GraphNode;
    this.nodes.push(node);
    for (const [socket, ref] of Object.entries(feeds)) this.feed(node, socket, ref);
    return { node: id, socket: 'out' };
  }

  feed(node: GraphNode, socket: string, ref: Ref): void {
    if ('input' in ref) {
      (this.inputs[ref.input] ??= []).push({ node: node.id, socket });
    } else if ('node' in ref) {
      this.edges.push({ id: this.ctx.id(`w${this.edges.length}`), from: { node: ref.node, socket: ref.socket }, to: { node: node.id, socket } });
    } else {
      node.inputValues = { ...node.inputValues, [socket]: ref.value };
    }
  }

  multiply(a: Ref, b: Ref) { return this.step('multiply', {}, { a, b }); }
  add(a: Ref, b: Ref) { return this.step('add', {}, { a, b }); }
  subtract(a: Ref, b: Ref) { return this.step('subtract', {}, { a, b }); }
  lerp(a: Ref, b: Ref, t: Ref) { return this.step('lerp', {}, { a, b, t }); }
  scale(x: Ref, scale: 0.5 | 1 | 2 | 4, bias: -0.5 | 0 | 0.5 = 0) { return this.step('scale', { scale, bias, clamp: true }, { x }); }
  compare(op: GX.TevOp, a: Ref, b: Ref, c: Ref, d: Ref) { return this.step('compare', { op }, { a, b, c, d }); }

  /** The expansion, its `out` the given ref, with the macro's "Store result in" on that step. */
  done(out: { node: string; socket: string }, outputRegister?: GraphOutputRegister, extra: GraphExpansion['outputs'] = {}): GraphExpansion {
    if (outputRegister !== undefined) {
      const root = this.nodes.find((node) => node.id === out.node);
      if (root) (root as { outputRegister?: GraphOutputRegister }).outputRegister = outputRegister;
    }
    return { nodes: this.nodes, edges: this.edges, inputs: this.inputs, outputs: { out, ...extra } };
  }
}

/** The number an unwired input holds (a colour reads its red), or null when something is wired. */
function constantInput(ctx: ExpandContext, socket: string): number | null {
  if (ctx.isWired(socket)) return null;
  const value = ctx.inlineValue(socket);
  return typeof value === 'number' ? value : value.r;
}

/** An unwired input's literal, lane by lane, as a colour or a number. */
function literalLanes(value: GraphInlineLiteral): [number, number, number] {
  return typeof value === 'number' ? [value, value, value] : [value.r, value.g, value.b];
}

function lanesToLiteral(lanes: readonly number[]): GraphInlineLiteral {
  return lanes[0] === lanes[1] && lanes[1] === lanes[2] ? lanes[0] : { r: lanes[0], g: lanes[1], b: lanes[2] };
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const u8 = (value: number) => Math.max(0, Math.min(255, Math.round(value * 255)));

/**
 * `(x - lo) / (hi - lo)`, clamped, for constant `lo` and `hi`: a subtract when `lo` is above 0, then
 * the step's own ×2 / ×4 when the range allows it, else a multiply by the reciprocal. Returns the
 * ref to read `t` from (the input itself when the range is 0..1).
 */
function normalise(kit: Kit, x: Ref, lo: number, hi: number): Ref {
  if (!(hi > lo)) throw new Error('Max has to be above Min.');
  let t: Ref = x;
  if (lo > 0) t = kit.subtract(t, { value: lo });
  const gain = 1 / (hi - lo);
  if (Math.abs(gain - 1) < 1e-9) return t;
  if (Math.abs(gain - 2) < 1e-9) return kit.scale(t, 2);
  if (Math.abs(gain - 4) < 1e-9) return kit.scale(t, 4);
  return kit.multiply(t, { value: gain });
}

/** Max = b + clamp(a - b), Min = b - clamp(b - a): bit-exact. The operand read twice is the unwired one when there is one. */
function minMax(kit: Kit, kind: 'min' | 'max', a: Ref, b: Ref, ctx: ExpandContext | null) {
  // Reading a literal or a texture twice is free; reading a computed value twice may cost a copy.
  const swap = ctx !== null && !ctx.isWired('a') && ctx.isWired('b');
  const [once, twice] = swap ? [b, a] : [a, b];
  if (kind === 'max') return kit.add(kit.subtract(once, twice), twice);
  return kit.subtract(twice, kit.subtract(twice, once));
}

/** |a - b| = clamp(a - b) + clamp(b - a): bit-exact. */
function difference(kit: Kit, a: Ref, b: Ref) {
  return kit.add(kit.subtract(a, b), kit.subtract(b, a));
}

/** Screen: a + b(1 - a), one stage. */
function screen(kit: Kit, a: Ref, b: Ref) {
  return kit.add(a, kit.lerp(b, { value: 0 }, a));
}

/** Overlay with the test on `test` (base for Overlay, blend layer for Hard light). */
function overlay(kit: Kit, a: Ref, b: Ref, test: Ref) {
  const multiplied = kit.scale(kit.multiply(a, b), 2);
  const screened = kit.scale(kit.add(a, kit.lerp(b, { value: 0 }, a)), 2, -0.5);
  // 128 and up screen, 127 and below multiply: two compares split exactly at the midpoint.
  const upper = kit.compare(COMPARE_GT, test, { value: 127 / 255 }, screened, { value: 0 });
  return kit.compare(COMPARE_GT, { value: 0.5 }, test, multiplied, upper);
}

function blendResult(kit: Kit, mode: GraphBlendMode, a: Ref, b: Ref, ctx: ExpandContext) {
  switch (mode) {
    case 'multiply': return kit.multiply(a, b);
    case 'linearDodge': return kit.add(a, b);
    case 'subtract': return kit.subtract(a, b);
    case 'screen': return screen(kit, a, b);
    case 'linearBurn': return kit.subtract(a, kit.lerp({ value: 1 }, { value: 0 }, b));
    case 'linearLight': return kit.scale(kit.add(b, kit.lerp({ value: 0 }, a, { value: 0.5 })), 2, -0.5);
    case 'darken': return minMax(kit, 'min', a, b, null);
    case 'lighten': return minMax(kit, 'max', a, b, null);
    case 'difference': return difference(kit, a, b);
    case 'exclusion': return kit.lerp(a, kit.subtract({ value: 1 }, a), b);
    case 'softLight': {
      // Pegtop: a² + 2b·a(1 - a).
      const spread = kit.scale(kit.multiply(kit.lerp(a, { value: 0 }, a), b), 2);
      return kit.add(spread, kit.multiply(a, a));
    }
    case 'overlay': return overlay(kit, a, b, a);
    case 'hardLight': return overlay(kit, a, b, b);
    default: {
      void ctx;
      return kit.multiply(a, b);
    }
  }
}

// ---------------------------------------------------------------------------------- sockets

const S = (name: string, fallback?: 0 | 0.5 | 1): GraphSocketSpec => ({ name, type: 'rgb', ...(fallback === undefined ? {} : { default: fallback }) });
const OUT: GraphSocketSpec[] = [{ name: 'out', type: 'rgb' }];

/** The maths macros: polymorphic like the built-in steps, inline values on unwired inputs. */
const MACRO = { polymorphic: true, inlineValues: true, emitsStage: true } as const;

// ---------------------------------------------------------------------------------- registry

export const MATH_NODE_CORES: readonly NodeCoreDef[] = [
  defineNodeCore({
    type: 'colorValue',
    sockets: { title: 'Constant colour', inputs: [], outputs: [{ name: 'rgb', type: 'rgb' }, { name: 'alpha', type: 'alpha' }] },
  }),

  defineNodeCore({
    type: 'oneMinus',
    ...MACRO,
    sockets: { title: 'One minus', inputs: [S('x', 0)], outputs: OUT },
    expand(node, ctx) {
      const kit = new Kit(ctx);
      return kit.done(kit.subtract({ value: 1 }, { input: 'x' }), node.outputRegister);
    },
  }),

  defineNodeCore({
    type: 'saturate',
    ...MACRO,
    sockets: { title: 'Saturate', inputs: [S('x', 0)], outputs: OUT },
    // Every step clamps already; this folds into the step before it, or disappears.
    expand(node, ctx) {
      const kit = new Kit(ctx);
      return kit.done(kit.scale({ input: 'x' }, 1), node.outputRegister);
    },
  }),

  defineNodeCore({
    type: 'clamp',
    ...MACRO,
    sockets: { title: 'Clamp', inputs: [S('x', 0), S('min', 0), S('max', 1)], outputs: OUT },
    expand(node, ctx) {
      const kit = new Kit(ctx);
      const x: Ref = { input: 'x' };
      if (ctx.isWired('min') || ctx.isWired('max')) {
        // Wired bounds: Max with min, then Min with max.
        const low = kit.add(kit.subtract(x, { input: 'min' }), { input: 'min' });
        return kit.done(kit.subtract({ input: 'max' }, kit.subtract({ input: 'max' }, low)), node.outputRegister);
      }
      const lo = literalLanes(ctx.inlineValue('min')).map(clamp01);
      const hi = literalLanes(ctx.inlineValue('max')).map(clamp01);
      const noLow = lo.every((lane) => u8(lane) === 0);
      const noHigh = hi.every((lane) => u8(lane) === 255);
      if (noLow && noHigh) return kit.done(kit.scale(x, 1), node.outputRegister);
      if (noLow) {
        // Min(x, hi) = hi - clamp(hi - x).
        const hiLit: Ref = { value: lanesToLiteral(hi) };
        return kit.done(kit.subtract(hiLit, kit.subtract(hiLit, x)), node.outputRegister);
      }
      if (noHigh) {
        // Max(x, lo) = lo + clamp(x - lo).
        const loLit: Ref = { value: lanesToLiteral(lo) };
        return kit.done(kit.add(kit.subtract(x, loLit), loLit), node.outputRegister);
      }
      // clamp(x - lo), then clamp((hi - lo) - P), then hi - P: three steps, no stored slot.
      const width = lanesToLiteral(hi.map((lane, index) => Math.max(0, lane - lo[index])));
      const first = kit.subtract(x, { value: lanesToLiteral(lo) });
      const second = kit.subtract({ value: width }, first);
      return kit.done(kit.subtract({ value: lanesToLiteral(hi) }, second), node.outputRegister);
    },
  }),

  defineNodeCore({
    type: 'min',
    ...MACRO,
    sockets: { title: 'Min', inputs: [S('a', 0), S('b', 1)], outputs: OUT },
    expand(node, ctx) {
      const kit = new Kit(ctx);
      return kit.done(minMax(kit, 'min', { input: 'a' }, { input: 'b' }, ctx), node.outputRegister);
    },
  }),

  defineNodeCore({
    type: 'max',
    ...MACRO,
    sockets: { title: 'Max', inputs: [S('a', 0), S('b', 0)], outputs: OUT },
    expand(node, ctx) {
      const kit = new Kit(ctx);
      return kit.done(minMax(kit, 'max', { input: 'a' }, { input: 'b' }, ctx), node.outputRegister);
    },
  }),

  defineNodeCore({
    type: 'power',
    ...MACRO,
    sockets: { title: 'Power', inputs: [S('x', 0)], outputs: OUT },
    expand(node, ctx) {
      const kit = new Kit(ctx);
      const exponent = Math.max(1, Math.min(8, Math.round(Number.isFinite(node.exponent) ? node.exponent : 2)));
      if (exponent === 1) return kit.done(kit.scale({ input: 'x' }, 1), node.outputRegister);
      // Square and multiply: x², x⁴, x⁸ by squaring, the odd factors multiplied in.
      let result: Ref | null = null;
      let square: Ref = { input: 'x' };
      let remaining = exponent;
      while (remaining > 0) {
        if (remaining & 1) result = result === null ? square : kit.multiply(result, square);
        remaining >>= 1;
        if (remaining > 0) square = kit.multiply(square, square);
      }
      return kit.done(result as { node: string; socket: string }, node.outputRegister);
    },
  }),

  defineNodeCore({
    type: 'divide',
    ...MACRO,
    sockets: { title: 'Divide', inputs: [S('a', 0), S('b', 1)], outputs: OUT },
    expand(node, ctx) {
      if (ctx.isWired('b')) {
        throw new Error('it can only divide by a fixed number. Type the number into B instead of wiring it: the hardware cannot divide by a texture or another result.');
      }
      const lanes = literalLanes(ctx.inlineValue('b'));
      if (lanes.some((lane) => !(lane > 0))) throw new Error('it cannot divide by zero.');
      const kit = new Kit(ctx);
      // Multiplying by the reciprocal; a factor above 1 is carried by the step's ×2 / ×4 scale.
      return kit.done(kit.multiply({ input: 'a' }, { value: lanesToLiteral(lanes.map((lane) => 1 / lane)) }), node.outputRegister);
    },
  }),

  defineNodeCore({
    type: 'difference',
    ...MACRO,
    sockets: { title: 'Difference', inputs: [S('a', 0), S('b', 0)], outputs: OUT },
    expand(node, ctx) {
      const kit = new Kit(ctx);
      return kit.done(difference(kit, { input: 'a' }, { input: 'b' }), node.outputRegister);
    },
  }),

  defineNodeCore({
    type: 'if',
    ...MACRO,
    sockets: { title: 'If', inputs: [S('a', 0), S('b', 0.5), S('above', 1), S('equal'), S('below', 0)], outputs: OUT },
    expand(node, ctx) {
      const kit = new Kit(ctx);
      const a: Ref = { input: 'a' };
      const b: Ref = { input: 'b' };
      if (ctx.isWired('equal')) {
        // Three answers: three compares, each adding its answer when its test holds.
        const above = kit.compare(COMPARE_GT, a, b, { input: 'above' }, { value: 0 });
        const equal = kit.compare(COMPARE_EQ, a, b, { input: 'equal' }, above);
        return kit.done(kit.compare(COMPARE_GT, b, a, { input: 'below' }, equal), node.outputRegister);
      }
      // "A = B" unwired follows "A > B", as in Unreal: pick below where B > A, above otherwise.
      const belowMask = kit.compare(COMPARE_GT, b, a, { value: 1 }, { value: 0 });
      return kit.done(kit.lerp({ input: 'above' }, { input: 'below' }, belowMask), node.outputRegister);
    },
  }),

  defineNodeCore({
    type: 'step',
    ...MACRO,
    sockets: { title: 'Step', inputs: [S('x', 0), S('edge', 0.5)], outputs: OUT },
    expand(node, ctx) {
      const kit = new Kit(ctx);
      const x: Ref = { input: 'x' };
      const edge = constantInput(ctx, 'edge');
      if (edge === null) {
        // x >= edge is "not edge > x".
        const below = kit.compare(COMPARE_GT, { input: 'edge' }, x, { value: 1 }, { value: 0 });
        return kit.done(kit.subtract({ value: 1 }, below), node.outputRegister);
      }
      const level = u8(edge);
      if (level === 0) return kit.done(kit.scale({ value: 1 }, 1), node.outputRegister);
      // x >= edge, exactly, as x > (edge - one step).
      return kit.done(kit.compare(COMPARE_GT, x, { value: (level - 1) / 255 }, { value: 1 }, { value: 0 }), node.outputRegister);
    },
  }),

  defineNodeCore({
    type: 'smoothstep',
    ...MACRO,
    sockets: { title: 'Smoothstep', inputs: [S('x', 0), S('min', 0), S('max', 1)], outputs: OUT },
    expand(node, ctx) {
      const lo = constantInput(ctx, 'min');
      const hi = constantInput(ctx, 'max');
      if (lo === null || hi === null) throw new Error('Min and Max have to be numbers typed into the node: the hardware cannot divide by a wired value.');
      const kit = new Kit(ctx);
      const t = normalise(kit, { input: 'x' }, lo, hi);
      // 3t² - 2t³ = 2 · lerp(t², t/2, t).
      const half = kit.scale(t, 0.5);
      const squared = kit.multiply(t, t);
      return kit.done(kit.scale(kit.lerp(squared, half, t), 2), node.outputRegister);
    },
  }),

  defineNodeCore({
    type: 'remap',
    ...MACRO,
    sockets: { title: 'Remap', inputs: [S('x', 0)], outputs: OUT },
    expand(node, ctx) {
      const kit = new Kit(ctx);
      const t = normalise(kit, { input: 'x' }, node.inMin, node.inMax);
      const outMin = clamp01(node.outMin);
      const outMax = clamp01(node.outMax);
      let out: Ref = t;
      if (u8(outMin) !== 0 || u8(outMax) !== 255) {
        out = u8(outMin) === 0 ? kit.multiply(t, { value: outMax }) : kit.lerp({ value: outMin }, { value: outMax }, t);
      }
      if (!('node' in out)) out = kit.scale(out, 1);
      return kit.done(out, node.outputRegister);
    },
  }),

  defineNodeCore({
    type: 'cheapContrast',
    ...MACRO,
    sockets: { title: 'Cheap contrast', inputs: [S('x', 0)], outputs: OUT },
    expand(node, ctx) {
      const kit = new Kit(ctx);
      const x: Ref = { input: 'x' };
      const factor = Math.max(0, Math.min(4, 1 + 2 * (Number.isFinite(node.contrast) ? node.contrast : 0)));
      if (Math.abs(factor - 1) < 1e-9) return kit.done(kit.scale(x, 1), node.outputRegister);
      // Contrast about the middle grey: (x - ½)·f + ½.
      if (factor <= 1) return kit.done(kit.lerp({ value: 0.5 }, x, { value: factor }), node.outputRegister);
      if (Math.abs(factor - 2) < 1e-9) return kit.done(kit.scale(kit.subtract(x, { value: 0.25 }), 2), node.outputRegister);
      if (Math.abs(factor - 4) < 1e-9) return kit.done(kit.scale(kit.subtract(x, { value: 0.375 }), 4), node.outputRegister);
      const scale = factor <= 2 ? 2 : 4;
      const narrowed = kit.lerp({ value: 0.5 }, x, { value: factor / scale });
      return kit.done(kit.scale(kit.subtract(narrowed, { value: scale === 2 ? 0.25 : 0.375 }), scale), node.outputRegister);
    },
  }),

  defineNodeCore({
    type: 'blend',
    ...MACRO,
    sockets: { title: 'Blend', inputs: [S('base', 0), S('blend', 0), S('opacity', 1)], outputs: OUT },
    expand(node, ctx) {
      const kit = new Kit(ctx);
      const base: Ref = { input: 'base' };
      const result = blendResult(kit, node.mode, base, { input: 'blend' }, ctx);
      const opacity = constantInput(ctx, 'opacity');
      if (opacity !== null && u8(opacity) === 255) return kit.done(result, node.outputRegister);
      return kit.done(kit.lerp(base, result, { input: 'opacity' }), node.outputRegister);
    },
  }),

  defineNodeCore({
    type: 'desaturate',
    ...MACRO,
    polymorphic: false,
    sockets: { title: 'Desaturation', inputs: [{ name: 'in', type: 'rgb' }, S('fraction', 1)], outputs: OUT },
    expand(node, ctx) {
      const kit = new Kit(ctx);
      const [wr, wg, wb] = (Array.isArray(node.luminance) && node.luminance.length === 3 ? node.luminance : [0.3, 0.59, 0.11]).map((value) => Math.max(0, value));
      const total = wr + wg + wb;
      if (!(total > 0)) throw new Error('the luminance weights add up to nothing.');
      // The channels as the hardware reads them: R and G in one step (R through the colour lanes,
      // G through the alpha lane), then B, weighted so the grey comes out exact.
      const channel = (socket: GraphChannel, lane: 'color' | 'alpha') => {
        const id = kit.step('breakOut', lane === 'alpha' ? { lane } : {}, { in: { input: 'in' } }).node;
        return { node: id, socket };
      };
      const redGreen = kit.lerp(channel('r', 'color'), channel('g', 'alpha'), { value: wr + wg > 0 ? wg / (wr + wg) : 0 });
      let grey: { node: string; socket: string } = kit.lerp(redGreen, channel('b', 'color'), { value: wb / total });
      if (Math.abs(total - 1) > 1e-6) grey = kit.multiply(grey, { value: Math.min(4, total) });
      const fraction = constantInput(ctx, 'fraction');
      if (fraction !== null && u8(fraction) === 255) return kit.done(grey, node.outputRegister);
      return kit.done(kit.lerp({ input: 'in' }, grey, { input: 'fraction' }), node.outputRegister);
    },
  }),

  defineNodeCore({
    type: 'breakOut',
    sockets: {
      title: 'Break out channels',
      inputs: [{ name: 'in', type: 'rgb' }],
      outputs: (['r', 'g', 'b', 'a'] as const).map((name) => ({ name, type: 'rgb' as const, adapts: true })),
    },
  }),

  defineNodeCore({
    type: 'swizzle',
    sockets: { title: 'Swizzle', inputs: [{ name: 'in', type: 'rgb' }], outputs: [{ name: 'rgb', type: 'rgb' }, { name: 'alpha', type: 'alpha' }] },
  }),

  defineNodeCore({
    type: 'makeColor',
    inlineValues: true,
    emitsStage: true,
    sockets: {
      title: 'Make colour',
      inputs: [S('r', 0), S('g', 0), S('b', 0), { name: 'a', type: 'alpha', default: 1 }],
      outputs: [{ name: 'rgb', type: 'rgb' }, { name: 'alpha', type: 'alpha' }],
    },
    expand(node, ctx) {
      const kit = new Kit(ctx);
      // Lane by lane: G replaces R's green, then B replaces the blue. (Three channels of one
      // source's Break out become a free Swizzle instead; see `graphConstants.ts`.)
      const redGreen = kit.lerp({ input: 'r' }, { input: 'g' }, { value: { r: 0, g: 1, b: 0 } });
      const colour = kit.lerp(redGreen, { input: 'b' }, { value: { r: 0, g: 0, b: 1 } });
      const alpha = kit.scale({ input: 'a' }, 1);
      const expansion = kit.done(colour, node.outputRegister, { rgb: colour, alpha });
      delete (expansion.outputs as Record<string, unknown>).out;
      return expansion;
    },
  }),
];
