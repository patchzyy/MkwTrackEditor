import { describe, expect, it } from 'vitest';
import * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import { createDefaultMaterialDoc, createPassThroughStage, DEFAULT_SWAP_TABLES } from './defaults';
import { FOLD_EVAL, blendLane, foldNode, runTevProgram8, tevCombine8, type FoldBlendMode, type Rgba8 } from './graphEval';
import type { GxSwapTableDoc, GxTevStageDoc } from './types';

/** One lane of one stage half: `(d ± lerp(a, b, c) + bias) * scale`, clamped unless told otherwise. */
function half(
  a: number, b: number, c: number, d: number,
  options: { op?: GX.TevOp; bias?: GX.TevBias; scale?: GX.TevScale; clamp?: boolean } = {},
): number {
  return tevCombine8([a], [b], [c], [d], {
    op: options.op ?? GX.TevOp.ADD,
    bias: options.bias ?? GX.TevBias.ZERO,
    scale: options.scale ?? GX.TevScale.SCALE_1,
    clamp: options.clamp ?? true,
  })[0];
}
const SUB = { op: GX.TevOp.SUB };

/** Largest |hardware - ideal| over every (a, b) byte pair. */
function worstPairError(hardware: (a: number, b: number) => number, ideal: (a: number, b: number) => number): number {
  let worst = 0;
  for (let a = 0; a < 256; a++) {
    for (let b = 0; b < 256; b++) worst = Math.max(worst, Math.abs(hardware(a, b) - ideal(a, b)));
  }
  return worst;
}

const clampU8 = (value: number) => Math.max(0, Math.min(255, value));
const idealBlend = (mode: FoldBlendMode) => (a: number, b: number) => clampU8(blendLane(mode, a / 255, b / 255) * 255);

describe('tevCombine8: the TEV as Dolphin computes it', () => {
  it('passes a value through `d + lerp(a, 0, 0)` exactly, and multiplies by ONE exactly', () => {
    for (let x = 0; x < 256; x++) {
      expect(half(0, 0, 0, x)).toBe(x);
      expect(half(x, 0, 0, 0)).toBe(x);
      expect(half(0, x, 255, 0)).toBe(x);
      expect(half(0, 255, x, 0)).toBe(x);
    }
  });

  it('reads A, B and C as unsigned bytes and D as a signed register', () => {
    expect(half(-1, 0, 0, 0)).toBe(255); // -1 wraps to 255 in A
    expect(half(0, 0, 0, -20, { clamp: false })).toBe(-20);
    expect(half(0, 0, 0, 2000, { clamp: false })).toBe(1023);
  });

  it('applies bias before scale, and halves without the rounding constant', () => {
    expect(half(0, 0, 0, 200, { bias: GX.TevBias.SUBHALF, scale: GX.TevScale.SCALE_2 })).toBe(144);
    expect(half(0, 0, 0, 201, { scale: GX.TevScale.DIVIDE_2 })).toBe(100);
  });

  it('compares per channel for RGB8, on red only for R8, and packs G:R for GR16', () => {
    const params = (op: GX.TevOp) => ({ op, bias: GX.TevBias.$HWB_COMPARE, scale: GX.TevScale.SCALE_1, clamp: true });
    expect(tevCombine8([10, 200, 5], [20, 100, 5], [255, 255, 255], [0, 0, 0], params(GX.TevOp.COMP_RGB8_GT))).toEqual([0, 255, 0]);
    expect(tevCombine8([10, 200, 5], [20, 100, 5], [255, 255, 255], [0, 0, 0], params(GX.TevOp.COMP_RGB8_EQ))).toEqual([0, 0, 255]);
    expect(tevCombine8([30, 0, 0], [20, 99, 99], [7, 8, 9], [1, 1, 1], params(GX.TevOp.COMP_R8_GT))).toEqual([8, 9, 10]);
    expect(tevCombine8([0, 2, 0], [255, 1, 0], [1, 1, 1], [0, 0, 0], params(GX.TevOp.COMP_GR16_GT))).toEqual([1, 1, 1]);
    // The alpha half's R8 compare reads the colour lanes it is handed.
    expect(tevCombine8([0], [0], [77], [0], params(GX.TevOp.COMP_R8_GT), [9, 0, 0], [3, 0, 0])).toEqual([77]);
  });
});

describe('the maths lowerings, swept over every byte pair', () => {
  it('Max = b + clamp(a - b) and Min = b - clamp(b - a) are bit-exact', () => {
    expect(worstPairError((a, b) => half(half(b, 0, 0, a, SUB), 0, 0, b), Math.max)).toBe(0);
    expect(worstPairError((a, b) => half(half(a, 0, 0, b, SUB), 0, 0, b, SUB), Math.min)).toBe(0);
  });

  it('Clamp(x, lo, hi) in three stages (clamp(x - lo), clamp((hi - lo) - P), hi - P) is bit-exact', () => {
    for (let lo = 0; lo < 256; lo += 15) {
      for (let hi = lo; hi < 256; hi += 15) {
        for (let x = 0; x < 256; x++) {
          const p1 = half(lo, 0, 0, x, SUB);
          const p2 = half(p1, 0, 0, hi - lo, SUB);
          expect(half(p2, 0, 0, hi, SUB)).toBe(Math.min(Math.max(x, lo), hi));
        }
      }
    }
  });

  it('Difference (three stages through a stored slot) is bit-exact', () => {
    expect(worstPairError((a, b) => {
      const stored = half(b, 0, 0, a, SUB);
      const p = half(a, 0, 0, b, SUB);
      return half(stored, 0, 0, p);
    }, (a, b) => Math.abs(a - b))).toBe(0);
  });

  it('Step (x >= edge as x > edge - 1) is exact', () => {
    const compare = { op: GX.TevOp.COMP_RGB8_GT, bias: GX.TevBias.$HWB_COMPARE };
    for (let edge = 1; edge < 256; edge++) {
      for (let x = 0; x < 256; x++) expect(half(x, edge - 1, 255, 0, compare)).toBe(x >= edge ? 255 : 0);
    }
  });

  it('one-stage blend modes stay within a step of the ideal', () => {
    // Screen: a + lerp(b, 0, a).
    expect(worstPairError((a, b) => half(b, 0, a, a), idealBlend('screen'))).toBeLessThanOrEqual(1);
    // Linear burn: a - lerp(1, 0, b).
    expect(worstPairError((a, b) => half(255, 0, b, a, SUB), idealBlend('linearBurn'))).toBeLessThanOrEqual(1);
    // Linear light: (b + a/2 - 1/2) * 2.
    expect(worstPairError(
      (a, b) => half(0, a, 128, b, { bias: GX.TevBias.SUBHALF, scale: GX.TevScale.SCALE_2 }),
      (a, b) => clampU8(a + 2 * b - 255),
    )).toBeLessThanOrEqual(2);
    // Linear dodge and multiply.
    expect(worstPairError((a, b) => half(b, 0, 0, a), idealBlend('linearDodge'))).toBeLessThan(1e-9);
    expect(worstPairError((a, b) => half(0, a, b, 0), idealBlend('multiply'))).toBeLessThanOrEqual(1);
  });

  it('two- to four-stage blend modes stay close to the ideal', () => {
    // Exclusion: lerp(a, 1 - a, b).
    expect(worstPairError((a, b) => half(a, half(a, 0, 0, 255, SUB), b, 0), idealBlend('exclusion'))).toBeLessThanOrEqual(1);
    // Soft light (Pegtop): a(1 - a), times 2b, plus a².
    expect(worstPairError((a, b) => {
      const p = half(a, 0, a, 0);
      const q = half(0, p, b, 0, { scale: GX.TevScale.SCALE_2 });
      return half(0, a, a, q);
    }, idealBlend('softLight'))).toBeLessThanOrEqual(3);
    // Overlay: 2ab stored, screen-twice in the working slot, two compares pick per channel.
    const compare = { op: GX.TevOp.COMP_RGB8_GT, bias: GX.TevBias.$HWB_COMPARE };
    expect(worstPairError((a, b) => {
      const multiplied = half(0, a, b, 0, { scale: GX.TevScale.SCALE_2 });
      const screened = half(b, 0, a, a, { bias: GX.TevBias.SUBHALF, scale: GX.TevScale.SCALE_2 });
      const upper = half(a, 127, screened, 0, compare);
      return half(128, a, multiplied, upper, compare);
    }, idealBlend('overlay'))).toBeLessThanOrEqual(3); // measured 2.41: two rounded stages, then doubled
  });

  it('Smoothstep as 2 * lerp(t², t/2, t) stays within a few steps', () => {
    let worst = 0;
    for (let t = 0; t < 256; t++) {
      const halfT = half(0, 0, 0, t, { scale: GX.TevScale.DIVIDE_2 });
      const squared = half(0, t, t, 0);
      const out = half(squared, halfT, t, 0, { scale: GX.TevScale.SCALE_2 });
      const x = t / 255;
      worst = Math.max(worst, Math.abs(out - x * x * (3 - 2 * x) * 255));
    }
    expect(worst).toBeLessThanOrEqual(3);
  });

  it('Cheap contrast at factor 2 is one stage: (x - 2/8) * 2', () => {
    let worst = 0;
    for (let x = 0; x < 256; x++) {
      worst = Math.max(worst, Math.abs(half(64, 0, 0, x, { op: GX.TevOp.SUB, scale: GX.TevScale.SCALE_2 }) - clampU8(2 * x - 127.5)));
    }
    expect(worst).toBeLessThanOrEqual(1);
  });
});

describe('runTevProgram8', () => {
  const texel: Rgba8 = [200, 100, 50, 180];
  const vertex: Rgba8 = [128, 255, 64, 255];

  it('runs the stock stage: texture times vertex colour', () => {
    const material = createDefaultMaterialDoc('m');
    const out = runTevProgram8(material, { texture: () => texel, raster: () => vertex });
    expect(out.prev).toEqual([half(0, 200, 128, 0), half(0, 100, 255, 0), half(0, 50, 64, 0), half(0, 180, 255, 0)]);
  });

  it('reads through swap tables and konst lane selections', () => {
    const material = createDefaultMaterialDoc('m');
    const stage: GxTevStageDoc = {
      ...createPassThroughStage(),
      colorInA: GX.CC.ZERO, colorInB: GX.CC.TEXC, colorInC: GX.CC.KONST, colorInD: GX.CC.ZERO,
      alphaInA: GX.CA.ZERO, alphaInB: GX.CA.ZERO, alphaInC: GX.CA.ZERO, alphaInD: GX.CA.KONST,
      texMap: 0, texSwapTable: 2, // GGGA
      konstColorSel: GX.KonstColorSel.KCSEL_K3_B, konstAlphaSel: GX.KonstAlphaSel.KASEL_6_8,
    };
    material.tevStages = [stage];
    material.konstColors[3] = { r: 0, g: 0, b: 1, a: 0 };
    const out = runTevProgram8(material, { texture: () => texel });
    expect(out.prev).toEqual([100, 100, 100, 191]);
  });

  it('computes a texture\'s luminance in two stages with one claimed swap table', () => {
    // Stage 0: lerp(R, G, 0.6625) through [R, R, R, G]: TEXC reads RRR and TEXA reads G.
    // Stage 1: lerp(previous, B, 0.114) through the stock BBBA table.
    const material = createDefaultMaterialDoc('m');
    const rrrg: GxSwapTableDoc = [GX.TevColorChan.R, GX.TevColorChan.R, GX.TevColorChan.R, GX.TevColorChan.G];
    material.swapTables = [DEFAULT_SWAP_TABLES[0], rrrg, DEFAULT_SWAP_TABLES[2], DEFAULT_SWAP_TABLES[3]];
    material.konstColors[3] = { r: 0.6625, g: 0.114, b: 0, a: 1 };
    const base = { ...createPassThroughStage(), texMap: 0 };
    material.tevStages = [
      { ...base, colorInA: GX.CC.TEXC, colorInB: GX.CC.TEXA, colorInC: GX.CC.KONST, colorInD: GX.CC.ZERO, texSwapTable: 1, konstColorSel: GX.KonstColorSel.KCSEL_K3_R },
      { ...base, colorInA: GX.CC.CPREV, colorInB: GX.CC.TEXC, colorInC: GX.CC.KONST, colorInD: GX.CC.ZERO, texSwapTable: 3, konstColorSel: GX.KonstColorSel.KCSEL_K3_G },
    ];
    let worst = 0;
    for (const [r, g, b] of [[200, 100, 50], [0, 255, 0], [255, 255, 255], [12, 34, 250], [90, 90, 90]]) {
      const out = runTevProgram8(material, { texture: () => [r, g, b, 255] });
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      for (const lane of out.prev.slice(0, 3)) worst = Math.max(worst, Math.abs(lane - luma));
    }
    expect(worst).toBeLessThanOrEqual(2);
  });
});

describe('FOLD_EVAL', () => {
  const v = (...lanes: number[]) => lanes;

  it('evaluates the primitive steps, broadcasting a number against a colour', () => {
    expect(FOLD_EVAL.multiply({ a: v(0.5), b: v(0.2, 0.4, 1) }, { type: 'multiply' }, 'out')).toEqual([0.1, 0.2, 0.5]);
    expect(FOLD_EVAL.add({ a: v(0.75), b: v(0.5) }, { type: 'add' }, 'out')).toEqual([1]);
    expect(FOLD_EVAL.subtract({ a: v(0.25), b: v(0.5) }, { type: 'subtract' }, 'out')).toEqual([0]);
    expect(FOLD_EVAL.lerp({ a: v(0), b: v(1), t: v(0.25) }, { type: 'lerp' }, 'out')).toEqual([0.25]);
    expect(FOLD_EVAL.scale({ x: v(0.75) }, { type: 'scale', scale: 2, bias: -0.5, clamp: true }, 'out')).toEqual([0.5]);
    expect(FOLD_EVAL.scale({ x: v(0) }, { type: 'scale', scale: 2, bias: -0.5, clamp: false }, 'out')).toEqual([-1]);
  });

  it('decides compares on the 8-bit values', () => {
    const node = { type: 'compare', op: GX.TevOp.COMP_RGB8_GT };
    expect(FOLD_EVAL.compare({ a: v(0.6, 0.2, 0.5), b: v(0.5), c: v(1), d: v(0) }, node, 'out')).toEqual([1, 0, 0]);
    expect(FOLD_EVAL.compare({ a: v(0.5001), b: v(0.5), c: v(1), d: v(0) }, node, 'out')).toEqual([0]);
  });

  it('evaluates the maths macros', () => {
    expect(foldNode({ type: 'oneMinus' }, { x: v(0.25) })).toEqual([0.75]);
    expect(foldNode({ type: 'clamp' }, { x: v(0.9, 0.1, 0.5), min: v(0.2), max: v(0.8) })).toEqual([0.8, 0.2, 0.5]);
    expect(foldNode({ type: 'min' }, { a: v(0.3), b: v(0.6) })).toEqual([0.3]);
    expect(foldNode({ type: 'max' }, { a: v(0.3), b: v(0.6) })).toEqual([0.6]);
    expect(foldNode({ type: 'power', exponent: 3 }, { x: v(0.5) })).toEqual([0.125]);
    expect(foldNode({ type: 'divide' }, { a: v(0.3), b: v(0.5) })).toEqual([0.6]);
    expect(foldNode({ type: 'divide' }, { a: v(0.3), b: v(0) })).toBeNull();
    expect(foldNode({ type: 'difference' }, { a: v(0.2), b: v(0.7) })![0]).toBeCloseTo(0.5);
    expect(foldNode({ type: 'step' }, { x: v(0.5), edge: v(0.5) })).toEqual([1]);
    expect(foldNode({ type: 'smoothstep' }, { x: v(0.5), min: v(0), max: v(1) })).toEqual([0.5]);
    expect(foldNode({ type: 'remap', inMin: 0.5, inMax: 1, outMin: 0, outMax: 0.5 }, { x: v(0.75) })).toEqual([0.25]);
    expect(foldNode({ type: 'cheapContrast', contrast: 0.5 }, { x: v(0.75) })).toEqual([1]);
    expect(foldNode({ type: 'saturate' }, { x: v(0.4) })).toEqual([0.4]);
  });

  it('If falls back to the "A > B" value when "A = B" is not wired, as Unreal does', () => {
    const inputs = { a: v(0.5), b: v(0.5), above: v(1), below: v(0) };
    expect(foldNode({ type: 'if' }, inputs)).toEqual([1]);
    expect(foldNode({ type: 'if' }, { ...inputs, equal: v(0.25) })).toEqual([0.25]);
    expect(foldNode({ type: 'if' }, { ...inputs, a: v(0.2) })).toEqual([0]);
  });

  it('evaluates every blend mode, and fades it in by the opacity', () => {
    const modes: FoldBlendMode[] = ['multiply', 'screen', 'overlay', 'softLight', 'hardLight', 'darken', 'lighten',
      'difference', 'exclusion', 'linearDodge', 'linearBurn', 'linearLight', 'subtract'];
    for (const mode of modes) {
      const out = foldNode({ type: 'blend', mode }, { base: v(0.25), blend: v(0.75), opacity: v(1) })!;
      expect(out[0]).toBeGreaterThanOrEqual(0);
      expect(out[0]).toBeLessThanOrEqual(1);
    }
    expect(foldNode({ type: 'blend', mode: 'screen' }, { base: v(0.5), blend: v(0.5), opacity: v(1) })).toEqual([0.75]);
    expect(foldNode({ type: 'blend', mode: 'screen' }, { base: v(0.5), blend: v(0.5), opacity: v(0.5) })).toEqual([0.625]);
    expect(blendLane('overlay', 0.25, 0.5)).toBeCloseTo(0.25);
    expect(blendLane('overlay', 0.75, 0.5)).toBeCloseTo(0.75);
  });

  it('reads channels for Break out, Swizzle and Make colour', () => {
    const source = v(0.1, 0.2, 0.3, 0.4);
    expect(foldNode({ type: 'breakOut' }, { in: source }, 'g')).toEqual([0.2]);
    expect(foldNode({ type: 'breakOut' }, { in: source }, 'a')).toEqual([0.4]);
    expect(foldNode({ type: 'breakOut' }, { in: v(0.1, 0.2, 0.3) }, 'a')).toBeNull();
    expect(foldNode({ type: 'swizzle', channels: ['b', 'g', 'r'], alpha: 'r' }, { in: source }, 'rgb')).toEqual([0.3, 0.2, 0.1]);
    expect(foldNode({ type: 'swizzle', channels: ['b', 'g', 'r'], alpha: 'r' }, { in: source }, 'alpha')).toEqual([0.1]);
    expect(foldNode({ type: 'makeColor' }, { r: v(0.1), g: v(0.5, 0.6, 0.7), b: v(0.9), a: v(1) }, 'rgb')).toEqual([0.1, 0.6, 0.9]);
    expect(foldNode({ type: 'makeColor' }, { r: v(0), g: v(0), b: v(0), a: v(0.3) }, 'alpha')).toEqual([0.3]);
  });

  it('desaturates with Unreal\'s default weights, faded by the fraction', () => {
    const grey = foldNode({ type: 'desaturate' }, { in: v(1, 0, 0), fraction: v(1) })!;
    expect(grey.map((lane) => Number(lane.toFixed(4)))).toEqual([0.3, 0.3, 0.3]);
    const half = foldNode({ type: 'desaturate', luminance: [0.3, 0.59, 0.11] }, { in: v(1, 0, 0), fraction: v(0.5) })!;
    expect(half[0]).toBeCloseTo(0.65);
    expect(half[1]).toBeCloseTo(0.15);
  });

  it('folds literals and refuses nodes it has no meaning for', () => {
    expect(foldNode({ type: 'value', value: 0.3 }, {})).toEqual([0.3]);
    expect(foldNode({ type: 'colorValue', color: { r: 1, g: 0.5, b: 0, a: 0.25 } }, {}, 'rgb')).toEqual([1, 0.5, 0]);
    expect(foldNode({ type: 'colorValue', color: { r: 1, g: 0.5, b: 0, a: 0.25 } }, {}, 'alpha')).toEqual([0.25]);
    expect(foldNode({ type: 'texture' }, {})).toBeNull();
    expect(foldNode({ type: 'multiply' }, { a: v(1) })).toBeNull();
  });
});
