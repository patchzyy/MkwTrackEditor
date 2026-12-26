import { describe, expect, it } from 'vitest';
import * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import { createPassThroughStage } from './defaults';
import {
  DISTORTION_REACH,
  distortionIndStage,
  distortionMatrix,
  distortionStageFields,
  encodeIndMatrix,
  isDistortionIndStage,
  isDistortionMatrix,
  noDistortionStageFields,
  readDistortionMatrix,
  readDistortionStage,
} from './graphDistortion';
import type { GxIndMatrixDoc, GxTevStageDoc } from './types';

/** A coefficient exactly as the hardware stores it: an 11-bit integer times 2^exp. */
function hw(integer: number, exp: number): number {
  return integer * 2 ** exp;
}

describe('encodeIndMatrix', () => {
  it('writes all zeros as the reset matrix', () => {
    expect(encodeIndMatrix([0, 0, 0, 0, 0, 0])).toEqual({ m: [0, 0, 0, 0, 0, 0], scaleExp: -27 });
  });

  it('keeps the most precision the 11-bit coefficients allow', () => {
    const matrix = encodeIndMatrix([0.025, 0, 0, 0, 0.025, 0]);
    // The retail value: 819 x 2^-15.
    expect(matrix.scaleExp).toBe(-15);
    expect(matrix.m[0]).toBe(hw(819, -15));
    expect(matrix.m[4]).toBe(hw(819, -15));
    for (const value of matrix.m) {
      const integer = value / 2 ** matrix.scaleExp;
      expect(Number.isInteger(integer)).toBe(true);
      expect(integer).toBeGreaterThanOrEqual(-1024);
      expect(integer).toBeLessThanOrEqual(1023);
    }
  });

  it('uses the full negative range and never overflows', () => {
    expect(encodeIndMatrix([-1, 0, 0, 0, 0, 0])).toEqual({ m: [-1, 0, 0, 0, 0, 0], scaleExp: -10 });
    const big = encodeIndMatrix([1.999, -0.5, 0, 0, 1, 0]);
    expect(big.scaleExp).toBe(-9);
    expect(big.m.every((value) => Math.abs(value / 2 ** big.scaleExp) <= 1024)).toBe(true);
  });

  it('gives a retail matrix back unchanged when its exponent is already the tightest', () => {
    const retail: GxIndMatrixDoc = { m: [hw(742, -12), hw(-346, -12), 0, hw(346, -12), hw(742, -12), 0], scaleExp: -12 };
    expect(encodeIndMatrix(retail.m)).toEqual(retail);
    // Spelled with a looser exponent, the values survive but the exponent tightens; the node's
    // template is what keeps such a file byte-exact.
    const loose: GxIndMatrixDoc = { m: [hw(371, -11), hw(-173, -11), 0, hw(173, -11), hw(371, -11), 0], scaleExp: -11 };
    expect(encodeIndMatrix(loose.m)).toEqual({ m: loose.m, scaleExp: -12 });
  });
});

describe('distortionMatrix and readDistortionMatrix', () => {
  it.each([
    { strengthU: 3.2, strengthV: 3.2, angle: 0 },
    { strengthU: 8, strengthV: 2, angle: 30 },
    { strengthU: -11.5, strengthV: 11.5, angle: 0 },
    { strengthU: 0, strengthV: 2.8, angle: 0 },
    { strengthU: 5, strengthV: -5, angle: -45 },
    { strengthU: 100, strengthV: 60, angle: 90 },
  ])('round trips a push of $strengthU / $strengthV px at $angle°', (strength) => {
    const matrix = distortionMatrix(strength);
    expect(matrix.m[2]).toBe(0);
    expect(matrix.m[5]).toBe(0);
    const read = readDistortionMatrix(matrix);
    // Within the 11-bit rounding of the coefficients.
    const precision = 2 ** matrix.scaleExp * DISTORTION_REACH * 2;
    expect(Math.abs(read.strengthU - strength.strengthU)).toBeLessThanOrEqual(precision);
    expect(Math.abs(read.strengthV - strength.strengthV)).toBeLessThanOrEqual(precision);
    expect(Math.abs(read.angle - strength.angle)).toBeLessThan(0.2);
    expect(isDistortionMatrix(matrix)).toBe(true);
    expect(distortionMatrix(read)).toEqual(matrix);
  });

  it('reads the commonest retail matrices in pixels', () => {
    expect(readDistortionMatrix({ m: [hw(819, -15), 0, 0, 0, hw(819, -15), 0], scaleExp: -15 })).toEqual({ strengthU: 3.19921875, strengthV: 3.19921875, angle: 0 });
    // Only the map's t channel pushes, straight down.
    const down = readDistortionMatrix({ m: [0, 0, 0, 0, hw(721, -15), 0], scaleExp: -15 });
    expect(down.strengthU).toBe(0);
    expect(down.strengthV).toBeCloseTo(2.816, 3);
    expect(down.angle).toBe(0);
    // A mirrored push reads as a negative strength, not a half turn.
    const mirrored = readDistortionMatrix({ m: [hw(-737, -13), 0, 0, 0, hw(737, -13), 0], scaleExp: -13 });
    expect(mirrored.angle).toBe(0);
    expect(mirrored.strengthU).toBeCloseTo(-11.52, 2);
    expect(mirrored.strengthV).toBeCloseTo(11.52, 2);
    // A turned one: [0.1812 -0.0845; 0.0845 0.1812].
    const turned = readDistortionMatrix({ m: [hw(742, -12), hw(-346, -12), 0, hw(346, -12), hw(742, -12), 0], scaleExp: -12 });
    expect(turned.angle).toBeCloseTo(25, 0);
    expect(turned.strengthU).toBeCloseTo(turned.strengthV, 6);
  });

  it('says when a matrix is more than a push', () => {
    expect(isDistortionMatrix({ m: [hw(100, -12), 0, hw(50, -12), 0, hw(100, -12), 0], scaleExp: -12 })).toBe(false);
    expect(isDistortionMatrix({ m: [0, 0, 0, 0, 0, 0], scaleExp: -27 })).toBe(true);
  });
});

describe('stage fields', () => {
  function stage(patch: Partial<GxTevStageDoc>): GxTevStageDoc {
    return { ...createPassThroughStage(), texMap: GX.TexMapID.TEXMAP0, ...patch };
  }
  const material = { indTexStages: [distortionIndStage(1, 1)] };

  it('writes the canonical retail shape', () => {
    // 1147 of 1262 corpus stages: matrix 0, 8-bit, bias STU, no wrap, no accumulate.
    expect(distortionStageFields(0, 0, true)).toEqual({
      indTexStage: GX.IndTexStageID.STAGE0,
      indTexFormat: GX.IndTexFormat._8,
      indTexBiasSel: GX.IndTexBiasSel.STU,
      indTexMatrix: GX.IndTexMtxID._0,
      indTexWrapS: GX.IndTexWrap.OFF,
      indTexWrapT: GX.IndTexWrap.OFF,
      indTexAddPrev: false,
    });
    expect(distortionStageFields(2, 1, false)).toMatchObject({ indTexStage: 2, indTexMatrix: GX.IndTexMtxID._1, indTexBiasSel: GX.IndTexBiasSel.NONE });
  });

  it('reads the stages a Distortion can stand for', () => {
    const canonical = stage(distortionStageFields(0, 0, true));
    expect(readDistortionStage(canonical, material)).toEqual({ indStage: 0, matrixSlot: 0, centered: true });
    expect(readDistortionStage(stage(distortionStageFields(0, 2, false)), material)).toEqual({ indStage: 0, matrixSlot: 2, centered: false });
  });

  it('refuses everything else', () => {
    const base = distortionStageFields(0, 0, true);
    expect(readDistortionStage(stage({ ...base, indTexMatrix: GX.IndTexMtxID.OFF }), material)).toBeNull();
    expect(readDistortionStage(stage({ ...base, indTexMatrix: GX.IndTexMtxID.S0 }), material)).toBeNull();
    expect(readDistortionStage(stage({ ...base, indTexStage: 1 }), material)).toBeNull();
    expect(readDistortionStage(stage({ ...base, indTexWrapS: GX.IndTexWrap._64 }), material)).toBeNull();
    expect(readDistortionStage(stage({ ...base, indTexAddPrev: true }), material)).toBeNull();
    expect(readDistortionStage(stage({ ...base, indTexAlphaSel: GX.IndTexAlphaSel.U }), material)).toBeNull();
    expect(readDistortionStage(stage({ ...base, indTexBiasSel: GX.IndTexBiasSel.ST }), material)).toBeNull();
    expect(readDistortionStage(stage({ ...base, indTexFormat: GX.IndTexFormat._3 }), material)).toBeNull();
    expect(readDistortionStage(stage({ ...base, texMap: GX.TexMapID.TEXMAP_NULL }), material)).toBeNull();
  });

  it('clears a stage back to no distortion', () => {
    expect(readDistortionStage(stage(noDistortionStageFields()), material)).toBeNull();
    expect(noDistortionStageFields()).toMatchObject({ indTexMatrix: GX.IndTexMtxID.OFF, indTexBiasSel: GX.IndTexBiasSel.NONE });
  });

  it('owns only unscaled indirect stages', () => {
    expect(distortionIndStage(3, 2)).toEqual({ texCoordId: 2, texMap: 3, scaleS: GX.IndTexScale._1, scaleT: GX.IndTexScale._1 });
    expect(isDistortionIndStage(distortionIndStage(0, 0))).toBe(true);
    expect(isDistortionIndStage({ ...distortionIndStage(0, 0), scaleS: GX.IndTexScale._2 })).toBe(false);
  });
});
