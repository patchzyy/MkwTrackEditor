// Evaluating graph maths on the CPU, two ways.
//
// 1. `FOLD_EVAL`: what each maths node computes, in plain real numbers — the meaning the author
//    sees, which the lowering then has to reproduce on the hardware. Constant folding uses it (a
//    One minus of a Constant is just another Constant), and so does the texture area's wave fold,
//    which evaluates a subtree of Wave, Colour, values and maths once per frame and bakes the
//    result into a colour animation. Values are 1-lane (a single number or an alpha), 3-lane (a
//    colour) or 4-lane (a source's colour and alpha, for Break out / Swizzle); a 1-lane value
//    broadcasts against a colour. Every step's result is clamped to 0..1, as every authored stage
//    clamps; compare-style conditions are decided on the 8-bit values, as the hardware decides them.
//
// 2. `tevCombine8` / `runTevProgram8`: the TEV itself, integer for integer, following Dolphin's
//    software renderer — A, B and C read as unsigned 8-bit (wrapped), D as signed 10-bit, the lerp
//    weight `c + (c >> 7)`, the rounding constant (127 for subtract, 128 otherwise, none when
//    halving), bias before scale, clamp to 0..255 or -1024..1023. Tests run a lowering through it
//    to prove a macro is bit-exact (Min, Max, Clamp) or within a stated error (Screen, Soft light).
//
// Pure, no dependencies beyond the GX enum and the contract's types.

import * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import { KONST_FRACTION_U8, quantiseU8 } from './graphConstants';
import type { GxColor, GxColorS10, GxSwapTableDoc, GxTevStageDoc } from './types';

// =============================================================================== 1. FOLD_EVAL

/** A folded value: 1 lane (number / alpha), 3 (colour) or 4 (colour and alpha of a source). */
export type FoldValue = readonly number[];

/** The node as the evaluator sees it: its type and whatever parameters it carries. */
export interface FoldNode {
  type: string;
  [param: string]: unknown;
}

/**
 * Evaluates one node for one output socket. `inputs` holds a value for every input socket that
 * is wired or has a value typed in (unwired sockets with no value are filled from the socket's
 * default by the caller). Returns null when the node cannot be folded with these inputs (a Divide
 * by zero, a channel the input does not carry).
 */
export type FoldEvaluator = (inputs: Readonly<Record<string, FoldValue | undefined>>, node: FoldNode, socket: string) => FoldValue | null;

export const clamp01 = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value);

/** Lane `i` of a value, broadcasting a single number. */
export function foldLane(value: FoldValue, lane: number): number {
  return value.length === 1 ? value[0] : value[Math.min(lane, value.length - 1)];
}

/** Colour lanes only: a 4-lane source value contributes its R, G, B. */
function colorPart(value: FoldValue): FoldValue {
  return value.length === 4 ? value.slice(0, 3) : value;
}

/** Applies `fn` lane by lane over colour-or-number values, broadcasting single numbers. */
export function foldMap(values: readonly FoldValue[], fn: (...lanes: number[]) => number): FoldValue {
  const parts = values.map(colorPart);
  const width = parts.some((value) => value.length === 3) ? 3 : 1;
  const out: number[] = [];
  for (let lane = 0; lane < width; lane++) out.push(fn(...parts.map((value) => foldLane(value, lane))));
  return out;
}

// A function, not an alias: graphConstants imports this module too, so nothing here may read an import at load time.
const q = (value: number): number => quantiseU8(value);

function need(inputs: Readonly<Record<string, FoldValue | undefined>>, ...names: string[]): FoldValue[] | null {
  const out: FoldValue[] = [];
  for (const name of names) {
    const value = inputs[name];
    if (!value || value.length === 0) return null;
    out.push(value);
  }
  return out;
}

function num(node: FoldNode, key: string, fallback: number): number {
  const value = node[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function smoothstep01(t: number): number {
  return t * t * (3 - 2 * t);
}

export type FoldBlendMode = 'multiply' | 'screen' | 'overlay' | 'softLight' | 'hardLight' | 'darken' | 'lighten'
  | 'difference' | 'exclusion' | 'linearDodge' | 'linearBurn' | 'linearLight' | 'subtract';

/** One blend mode on one lane: `a` is the base, `b` the blend layer, both 0..1. Result unclamped. */
export function blendLane(mode: FoldBlendMode, a: number, b: number): number {
  switch (mode) {
    case 'multiply': return a * b;
    case 'screen': return 1 - (1 - a) * (1 - b);
    // The hardware lowering splits at the 8-bit midpoint: 127 and below multiply, 128 and up screen.
    case 'overlay': return q(a) < 128 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b);
    case 'hardLight': return q(b) < 128 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b);
    // Pegtop's soft light: smooth, no branch, and three stages on the hardware.
    case 'softLight': return (1 - 2 * b) * a * a + 2 * b * a;
    case 'darken': return Math.min(a, b);
    case 'lighten': return Math.max(a, b);
    case 'difference': return Math.abs(a - b);
    case 'exclusion': return a + b - 2 * a * b;
    case 'linearDodge': return a + b;
    case 'linearBurn': return a + b - 1;
    case 'linearLight': return a + 2 * b - 1;
    case 'subtract': return a - b;
    default: return a;
  }
}

/** A channel pick for Break out / Swizzle, read out of a 4-lane (or 3-lane, for R/G/B) source value. */
function pickChannel(value: FoldValue, channel: unknown): number | null {
  const index = channel === 'r' ? 0 : channel === 'g' ? 1 : channel === 'b' ? 2 : channel === 'a' ? 3 : -1;
  if (index < 0) return null;
  if (value.length === 1) return value[0];
  if (index === 3) return value.length === 4 ? value[3] : null;
  return value[index];
}

/** The 8-bit test a TEV compare op makes, on colour lanes (or on the one alpha lane for `A8`). */
function compareMask(op: number, a: FoldValue, b: FoldValue): number[] | null {
  const ac = colorPart(a);
  const bc = colorPart(b);
  const lanesA = [0, 1, 2].map((lane) => q(foldLane(ac, lane)));
  const lanesB = [0, 1, 2].map((lane) => q(foldLane(bc, lane)));
  const packed = (lanes: number[], count: number) => lanes.slice(0, count).reduceRight((acc, value) => acc * 256 + value, 0);
  const whole = (test: boolean) => [test ? 1 : 0];
  switch (op) {
    case GX.TevOp.COMP_R8_GT: return whole(lanesA[0] > lanesB[0]);
    case GX.TevOp.COMP_R8_EQ: return whole(lanesA[0] === lanesB[0]);
    case GX.TevOp.COMP_GR16_GT: return whole(packed(lanesA, 2) > packed(lanesB, 2));
    case GX.TevOp.COMP_GR16_EQ: return whole(packed(lanesA, 2) === packed(lanesB, 2));
    case GX.TevOp.COMP_BGR24_GT: return whole(packed(lanesA, 3) > packed(lanesB, 3));
    case GX.TevOp.COMP_BGR24_EQ: return whole(packed(lanesA, 3) === packed(lanesB, 3));
    case GX.TevOp.COMP_RGB8_GT:
    case GX.TevOp.COMP_RGB8_EQ: {
      const width = ac.length === 3 || bc.length === 3 ? 3 : 1;
      const out: number[] = [];
      for (let lane = 0; lane < width; lane++) {
        const left = q(foldLane(ac, lane));
        const right = q(foldLane(bc, lane));
        out.push((op === GX.TevOp.COMP_RGB8_GT ? left > right : left === right) ? 1 : 0);
      }
      return out;
    }
    default: return null;
  }
}

/**
 * The CPU meaning of every foldable node, by node type: the primitive maths steps the TEV runs
 * directly, and the maths area's macros. Sources (textures, vertex colours, a konst slot's
 * "Colour" node) are not here: their value is not known at compile time.
 */
export const FOLD_EVAL: Readonly<Record<string, FoldEvaluator>> = Object.freeze({
  // --- literals
  value: (_inputs, node) => [num(node, 'value', 0)],
  colorValue: (_inputs, node, socket) => {
    const color = node.color as Partial<GxColor> | undefined;
    if (!color) return null;
    return socket === 'alpha' ? [color.a ?? 1] : [color.r ?? 0, color.g ?? 0, color.b ?? 0];
  },

  // --- the primitive steps
  multiply: (inputs) => {
    const values = need(inputs, 'a', 'b');
    return values && foldMap(values, (a, b) => clamp01(a * b));
  },
  add: (inputs) => {
    const values = need(inputs, 'a', 'b');
    return values && foldMap(values, (a, b) => clamp01(a + b));
  },
  subtract: (inputs) => {
    const values = need(inputs, 'a', 'b');
    return values && foldMap(values, (a, b) => clamp01(a - b));
  },
  lerp: (inputs) => {
    const values = need(inputs, 'a', 'b', 't');
    return values && foldMap(values, (a, b, t) => clamp01(a + (b - a) * t));
  },
  scale: (inputs, node) => {
    const values = need(inputs, 'x');
    if (!values) return null;
    const scale = num(node, 'scale', 1);
    const bias = num(node, 'bias', 0);
    const clamp = node.clamp !== false;
    return foldMap(values, (x) => {
      const out = (x + bias) * scale;
      return clamp ? clamp01(out) : Math.max(-4, Math.min(4, out));
    });
  },
  compare: (inputs, node) => {
    const values = need(inputs, 'a', 'b', 'c', 'd');
    if (!values) return null;
    const mask = compareMask(num(node, 'op', -1), values[0], values[1]);
    if (!mask) return null;
    return foldMap([mask, values[2], values[3]], (m, c, d) => clamp01(d + (m ? c : 0)));
  },

  // --- maths macros
  oneMinus: (inputs) => {
    const values = need(inputs, 'x');
    return values && foldMap(values, (x) => clamp01(1 - x));
  },
  saturate: (inputs) => {
    const values = need(inputs, 'x');
    return values && foldMap(values, clamp01);
  },
  clamp: (inputs) => {
    const values = need(inputs, 'x', 'min', 'max');
    return values && foldMap(values, (x, lo, hi) => clamp01(Math.min(Math.max(x, lo), hi)));
  },
  min: (inputs) => {
    const values = need(inputs, 'a', 'b');
    return values && foldMap(values, (a, b) => clamp01(Math.min(a, b)));
  },
  max: (inputs) => {
    const values = need(inputs, 'a', 'b');
    return values && foldMap(values, (a, b) => clamp01(Math.max(a, b)));
  },
  power: (inputs, node) => {
    const values = need(inputs, 'x');
    if (!values) return null;
    const exponent = Math.max(1, Math.min(8, Math.round(num(node, 'exponent', 2))));
    return foldMap(values, (x) => clamp01(Math.pow(clamp01(x), exponent)));
  },
  divide: (inputs) => {
    const values = need(inputs, 'a', 'b');
    if (!values) return null;
    if (colorPart(values[1]).some((lane) => !(lane > 0))) return null;
    return foldMap(values, (a, b) => clamp01(a / b));
  },
  difference: (inputs) => {
    const values = need(inputs, 'a', 'b');
    return values && foldMap(values, (a, b) => clamp01(Math.abs(a - b)));
  },
  if: (inputs) => {
    const values = need(inputs, 'a', 'b', 'above', 'below');
    if (!values) return null;
    const [a, b, above, below] = values;
    const equal = inputs.equal ?? above;
    return foldMap([a, b, above, equal, below], (left, right, gt, eq, lt) => {
      const l = q(left);
      const r = q(right);
      return clamp01(l > r ? gt : l === r ? eq : lt);
    });
  },
  step: (inputs) => {
    const values = need(inputs, 'x', 'edge');
    return values && foldMap(values, (x, edge) => (q(x) >= q(edge) ? 1 : 0));
  },
  smoothstep: (inputs) => {
    const values = need(inputs, 'x', 'min', 'max');
    return values && foldMap(values, (x, lo, hi) => {
      if (hi === lo) return x >= lo ? 1 : 0;
      return clamp01(smoothstep01(clamp01((x - lo) / (hi - lo))));
    });
  },
  remap: (inputs, node) => {
    const values = need(inputs, 'x');
    if (!values) return null;
    const inMin = num(node, 'inMin', 0);
    const inMax = num(node, 'inMax', 1);
    const outMin = num(node, 'outMin', 0);
    const outMax = num(node, 'outMax', 1);
    return foldMap(values, (x) => {
      const t = inMax === inMin ? (x >= inMin ? 1 : 0) : clamp01((x - inMin) / (inMax - inMin));
      return clamp01(outMin + (outMax - outMin) * t);
    });
  },
  cheapContrast: (inputs, node) => {
    const values = need(inputs, 'x');
    if (!values) return null;
    const k = num(node, 'contrast', 0);
    // Unreal's CheapContrast: saturate(lerp(-k, 1 + k, x)).
    return foldMap(values, (x) => clamp01(-k + (1 + 2 * k) * x));
  },
  blend: (inputs, node) => {
    const values = need(inputs, 'base', 'blend', 'opacity');
    if (!values) return null;
    const mode = (node.mode as FoldBlendMode | undefined) ?? 'multiply';
    return foldMap(values, (a, b, opacity) => clamp01(a + (clamp01(blendLane(mode, a, b)) - a) * opacity));
  },
  desaturate: (inputs, node) => {
    const values = need(inputs, 'in', 'fraction');
    if (!values) return null;
    const color = colorPart(values[0]);
    const weights = Array.isArray(node.luminance) && node.luminance.length === 3 ? (node.luminance as number[]) : [0.3, 0.59, 0.11];
    const grey = clamp01(weights[0] * foldLane(color, 0) + weights[1] * foldLane(color, 1) + weights[2] * foldLane(color, 2));
    const fraction = foldLane(values[1], 0);
    return [0, 1, 2].map((lane) => clamp01(foldLane(color, lane) + (grey - foldLane(color, lane)) * fraction));
  },
  breakOut: (inputs, _node, socket) => {
    const source = inputs.in;
    if (!source) return null;
    const value = pickChannel(source, socket);
    return value === null ? null : [value];
  },
  swizzle: (inputs, node, socket) => {
    const source = inputs.in;
    if (!source) return null;
    if (socket === 'alpha') {
      const value = pickChannel(source, node.alpha ?? 'a');
      return value === null ? null : [value];
    }
    const channels = Array.isArray(node.channels) ? node.channels : ['r', 'g', 'b'];
    const out = channels.map((channel) => pickChannel(source, channel));
    return out.some((value) => value === null) ? null : (out as number[]);
  },
  makeColor: (inputs, _node, socket) => {
    if (socket === 'alpha') {
      const values = need(inputs, 'a');
      return values && [clamp01(foldLane(values[0], 3))];
    }
    const values = need(inputs, 'r', 'g', 'b');
    if (!values) return null;
    // Lane by lane, exactly as the lowering's two mask lerps take them: R from `r`, G from `g`, B from `b`.
    return [foldLane(colorPart(values[0]), 0), foldLane(colorPart(values[1]), 1), foldLane(colorPart(values[2]), 2)].map(clamp01);
  },
});

/** `FOLD_EVAL[node.type]`, or null for a node that does not fold. */
export function foldNode(node: FoldNode, inputs: Readonly<Record<string, FoldValue | undefined>>, socket = 'out'): FoldValue | null {
  const evaluate = FOLD_EVAL[node.type];
  return evaluate ? evaluate(inputs, node, socket) : null;
}

// ========================================================================= 2. the 8-bit TEV

/** An RGBA value in hardware units: 0..255 for sources, -1024..1023 in a register. */
export type Rgba8 = [number, number, number, number];

export interface Tev8HalfParams {
  op: GX.TevOp;
  bias: GX.TevBias;
  scale: GX.TevScale;
  clamp: boolean;
}

const BIAS_LUT = [0, 128, -128, 0];
const SCALE_LSHIFT = [0, 1, 2, 0];
const SCALE_RSHIFT = [0, 0, 0, 1];

const wrapU8 = (value: number): number => value & 255;
const clampS10 = (value: number): number => (value < -1024 ? -1024 : value > 1023 ? 1023 : value);
const clampU8 = (value: number): number => (value < 0 ? 0 : value > 255 ? 255 : value);

/**
 * One half of one TEV stage, lane by lane, as Dolphin computes it. `a`, `b`, `c` are wrapped to
 * unsigned 8 bits (what the hardware reads from a wider register), `d` is used as given (signed
 * 10-bit). For a compare op on the *alpha* half with an R8 / GR16 / BGR24 width the test reads the
 * colour lanes of A and B — pass them as `compareA` / `compareB`; otherwise they default to `a` / `b`.
 */
export function tevCombine8(
  a: readonly number[],
  b: readonly number[],
  c: readonly number[],
  d: readonly number[],
  params: Tev8HalfParams,
  compareA?: readonly number[],
  compareB?: readonly number[],
): number[] {
  const lanes = a.length;
  const out: number[] = [];
  if (params.op === GX.TevOp.ADD || params.op === GX.TevOp.SUB) {
    const lshift = SCALE_LSHIFT[params.scale] ?? 0;
    const rshift = SCALE_RSHIFT[params.scale] ?? 0;
    const sub = params.op === GX.TevOp.SUB;
    for (let lane = 0; lane < lanes; lane++) {
      const av = wrapU8(a[lane]);
      const bv = wrapU8(b[lane]);
      const cv = wrapU8(c[lane]);
      const weight = cv + (cv >> 7);
      let temp = av * (256 - weight) + bv * weight;
      temp <<= lshift;
      temp += params.scale === GX.TevScale.DIVIDE_2 ? 0 : sub ? 127 : 128;
      temp >>= 8;
      if (sub) temp = -temp;
      let result = ((d[lane] + (BIAS_LUT[params.bias] ?? 0)) << lshift) + temp;
      result >>= rshift;
      out.push(params.clamp ? clampU8(result) : clampS10(result));
    }
    return out;
  }
  const ca = (compareA ?? a).map(wrapU8);
  const cb = (compareB ?? b).map(wrapU8);
  const packed = (lanesIn: number[], count: number) => lanesIn.slice(0, count).reduceRight((acc, value) => acc * 256 + value, 0);
  for (let lane = 0; lane < lanes; lane++) {
    let test: boolean;
    switch (params.op) {
      case GX.TevOp.COMP_R8_GT: test = ca[0] > cb[0]; break;
      case GX.TevOp.COMP_R8_EQ: test = ca[0] === cb[0]; break;
      case GX.TevOp.COMP_GR16_GT: test = packed(ca, 2) > packed(cb, 2); break;
      case GX.TevOp.COMP_GR16_EQ: test = packed(ca, 2) === packed(cb, 2); break;
      case GX.TevOp.COMP_BGR24_GT: test = packed(ca, 3) > packed(cb, 3); break;
      case GX.TevOp.COMP_BGR24_EQ: test = packed(ca, 3) === packed(cb, 3); break;
      case GX.TevOp.COMP_RGB8_GT: test = wrapU8(a[lane]) > wrapU8(b[lane]); break;
      case GX.TevOp.COMP_RGB8_EQ: test = wrapU8(a[lane]) === wrapU8(b[lane]); break;
      default: test = false;
    }
    const result = d[lane] + (test ? wrapU8(c[lane]) : 0);
    out.push(params.clamp ? clampU8(result) : clampS10(result));
  }
  return out;
}

/** What the stages read besides their own registers. Every function may be omitted (reads white). */
export interface Tev8Environment {
  /** The texel a stage samples (`texMap`, `texCoordId`, stage index), before any swap table. */
  texture?: (texMap: number, texCoord: number, stage: number) => Rgba8;
  /** The rasterised colour of a channel (`channelId`), before any swap table. */
  raster?: (channelId: number) => Rgba8;
}

export interface Tev8Material {
  tevStages: readonly GxTevStageDoc[];
  konstColors: readonly GxColor[];
  colorRegisters: readonly GxColorS10[];
  swapTables: readonly GxSwapTableDoc[];
}

export interface Tev8Registers {
  prev: Rgba8;
  c0: Rgba8;
  c1: Rgba8;
  c2: Rgba8;
}

const WHITE8: Rgba8 = [255, 255, 255, 255];

function konstColor8(material: Tev8Material, slot: number): Rgba8 {
  const color = material.konstColors[slot] ?? { r: 1, g: 1, b: 1, a: 1 };
  return [quantiseU8(color.r), quantiseU8(color.g), quantiseU8(color.b), quantiseU8(color.a)];
}

function konstColorInput(material: Tev8Material, sel: number): number[] {
  if (sel < 8) return [KONST_FRACTION_U8[sel], KONST_FRACTION_U8[sel], KONST_FRACTION_U8[sel]];
  if (sel >= 0x0c && sel <= 0x0f) return konstColor8(material, sel - 0x0c).slice(0, 3);
  if (sel >= 0x10) {
    const value = konstColor8(material, (sel - 0x10) & 3)[(sel - 0x10) >> 2];
    return [value, value, value];
  }
  return [0, 0, 0];
}

function konstAlphaInput(material: Tev8Material, sel: number): number {
  if (sel < 8) return KONST_FRACTION_U8[sel];
  if (sel >= 0x10) return konstColor8(material, (sel - 0x10) & 3)[(sel - 0x10) >> 2];
  return 0;
}

function swizzle(value: Rgba8, table: GxSwapTableDoc | undefined): Rgba8 {
  const lanes = table ?? [0, 1, 2, 3];
  return [value[lanes[0]], value[lanes[1]], value[lanes[2]], value[lanes[3]]];
}

/**
 * Runs a material's TEV stages for one pixel and returns the four registers afterwards. `prev`
 * starts at `initialPrev` (zero by default); C0..C2 start at the material's start colours.
 */
export function runTevProgram8(material: Tev8Material, env: Tev8Environment = {}, initialPrev: Rgba8 = [0, 0, 0, 0]): Tev8Registers {
  const fromS10 = (color: GxColorS10 | undefined): Rgba8 => (color ? [color.r, color.g, color.b, color.a] : [0, 0, 0, 0]);
  const regs: Rgba8[] = [
    [...initialPrev] as Rgba8,
    fromS10(material.colorRegisters[0]),
    fromS10(material.colorRegisters[1]),
    fromS10(material.colorRegisters[2]),
  ];

  material.tevStages.forEach((stage, index) => {
    const tex = swizzle(
      stage.texMap === GX.TexMapID.TEXMAP_NULL ? WHITE8 : env.texture?.(stage.texMap, stage.texCoordId, index) ?? WHITE8,
      material.swapTables[stage.texSwapTable],
    );
    const ras = swizzle(env.raster?.(stage.channelId) ?? WHITE8, material.swapTables[stage.rasSwapTable]);
    const reg = (register: number) => regs[register];

    const colorIn = (cc: GX.CC): number[] => {
      switch (cc) {
        case GX.CC.CPREV: return reg(0).slice(0, 3);
        case GX.CC.APREV: return [reg(0)[3], reg(0)[3], reg(0)[3]];
        case GX.CC.C0: return reg(1).slice(0, 3);
        case GX.CC.A0: return [reg(1)[3], reg(1)[3], reg(1)[3]];
        case GX.CC.C1: return reg(2).slice(0, 3);
        case GX.CC.A1: return [reg(2)[3], reg(2)[3], reg(2)[3]];
        case GX.CC.C2: return reg(3).slice(0, 3);
        case GX.CC.A2: return [reg(3)[3], reg(3)[3], reg(3)[3]];
        case GX.CC.TEXC: return tex.slice(0, 3);
        case GX.CC.TEXA: return [tex[3], tex[3], tex[3]];
        case GX.CC.RASC: return ras.slice(0, 3);
        case GX.CC.RASA: return [ras[3], ras[3], ras[3]];
        case GX.CC.ONE: return [255, 255, 255];
        case GX.CC.HALF: return [128, 128, 128];
        case GX.CC.KONST: return konstColorInput(material, stage.konstColorSel);
        default: return [0, 0, 0];
      }
    };
    const alphaIn = (ca: GX.CA): number => {
      switch (ca) {
        case GX.CA.APREV: return reg(0)[3];
        case GX.CA.A0: return reg(1)[3];
        case GX.CA.A1: return reg(2)[3];
        case GX.CA.A2: return reg(3)[3];
        case GX.CA.TEXA: return tex[3];
        case GX.CA.RASA: return ras[3];
        case GX.CA.KONST: return konstAlphaInput(material, stage.konstAlphaSel);
        default: return 0;
      }
    };

    const ca = colorIn(stage.colorInA);
    const cb = colorIn(stage.colorInB);
    const color = tevCombine8(ca, cb, colorIn(stage.colorInC), colorIn(stage.colorInD), {
      op: stage.colorOp, bias: stage.colorBias, scale: stage.colorScale, clamp: stage.colorClamp,
    });
    // An alpha compare narrower than A8 tests the colour lanes of the stage's A and B.
    const alpha = tevCombine8(
      [alphaIn(stage.alphaInA)], [alphaIn(stage.alphaInB)], [alphaIn(stage.alphaInC)], [alphaIn(stage.alphaInD)],
      { op: stage.alphaOp, bias: stage.alphaBias, scale: stage.alphaScale, clamp: stage.alphaClamp },
      stage.alphaOp >= GX.TevOp.COMP_R8_GT && stage.alphaOp < GX.TevOp.COMP_RGB8_GT ? ca : undefined,
      stage.alphaOp >= GX.TevOp.COMP_R8_GT && stage.alphaOp < GX.TevOp.COMP_RGB8_GT ? cb : undefined,
    );
    const colorTarget = regs[stage.colorRegId];
    colorTarget[0] = color[0];
    colorTarget[1] = color[1];
    colorTarget[2] = color[2];
    regs[stage.alphaRegId][3] = alpha[0];
  });

  return { prev: regs[0], c0: regs[1], c1: regs[2], c2: regs[3] };
}
