// Distortion: the maths between the Distortion node's friendly parameters and the indirect texture
// hardware it lowers to, and the test for which retail indirect setups it can stand for.
//
// An indirect stage samples a "distortion map" and the TEV stage after it adds
// `M · (map - bias)` to its own texture coordinate, in texels of the texture it samples. `M` is a
// 2x3 indirect matrix; its columns multiply the map's alpha (s), blue (t) and green (u) channels
// (noclip: `texture(...).abg`). The node says the same thing in author's units:
//
//   - strengthU / strengthV: the largest push, in pixels of the distorted texture, driven by the
//     map's s and t channels (a map imported "normal-map style" carries red in s and green in t);
//   - angle: turns the push direction;
//   - centered: mid-grey means no push (bias STU), otherwise black does (no bias).
//
// so `M = R(angle) · diag(strengthU, strengthV) / 128`, third column zero. The hardware stores each
// coefficient as an 11-bit signed integer times a shared power of two (`GxIndMatrixDoc`).
//
// On the RetroRewind6 corpus 1262 stages use an indirect stage; 1147 are exactly matrix 0..2,
// 8-bit, bias STU, no wrap, no accumulate, and about 60 more the same with no bias. Those are the
// ones `readDistortionStage` accepts; everything else stays in the stage template as before.

import * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import type { GxIndMatrixDoc, GxIndTexStageDoc, GxMaterialDoc, GxTevStageDoc } from './types';

/** How far the 8-bit map value reaches either side of its bias: the push is `coefficient × 128` texels. */
export const DISTORTION_REACH = 128;

/** The hardware's exponent range for an indirect matrix (`GxIndMatrixDoc.scaleExp`). */
export const IND_SCALE_EXP_MIN = -27;
export const IND_SCALE_EXP_MAX = 36;

/** The Distortion node's push, in author's units. */
export interface DistortionStrength {
  /** Largest push across, in pixels of the distorted texture; negative pushes the other way. */
  strengthU: number;
  /** Largest push down, in pixels. */
  strengthV: number;
  /** Degrees; turns the direction of both pushes. */
  angle: number;
}

/** The indirect fields of a TEV stage the Distortion node sets. */
export interface DistortionStageFields {
  indTexStage: GX.IndTexStageID;
  indTexFormat: GX.IndTexFormat;
  indTexBiasSel: GX.IndTexBiasSel;
  indTexMatrix: GX.IndTexMtxID;
  indTexWrapS: GX.IndTexWrap;
  indTexWrapT: GX.IndTexWrap;
  indTexAddPrev: boolean;
}

/**
 * Six effective coefficients as the hardware can store them: the shared exponent that keeps the
 * most precision (the smallest one where every coefficient still fits the 11-bit range), and each
 * coefficient rounded to a whole multiple of `2 ** scaleExp`. All zeros is the reset matrix
 * (exponent -27), which is what an unused matrix holds.
 */
export function encodeIndMatrix(m: readonly [number, number, number, number, number, number]): GxIndMatrixDoc {
  const largest = Math.max(...m.map((value) => (Number.isFinite(value) ? Math.abs(value) : 0)));
  if (largest === 0) return { m: [0, 0, 0, 0, 0, 0], scaleExp: IND_SCALE_EXP_MIN };
  let scaleExp = Math.ceil(Math.log2(largest / 1023));
  scaleExp = Math.max(IND_SCALE_EXP_MIN, Math.min(IND_SCALE_EXP_MAX, scaleExp));
  // Float noise in the log can land one off either way; settle on the smallest that fits.
  const fits = (exp: number) => m.every((value) => {
    const integer = Math.round((Number.isFinite(value) ? value : 0) / 2 ** exp);
    return integer >= -1024 && integer <= 1023;
  });
  while (scaleExp > IND_SCALE_EXP_MIN && fits(scaleExp - 1)) scaleExp--;
  while (scaleExp < IND_SCALE_EXP_MAX && !fits(scaleExp)) scaleExp++;
  const scale = 2 ** scaleExp;
  const coefficient = (value: number) => Math.max(-1024, Math.min(1023, Math.round((Number.isFinite(value) ? value : 0) / scale))) * scale;
  return { m: [coefficient(m[0]), coefficient(m[1]), coefficient(m[2]), coefficient(m[3]), coefficient(m[4]), coefficient(m[5])], scaleExp };
}

/** The indirect matrix a Distortion's push needs: `R(angle) · diag(strengthU, strengthV) / 128`. */
export function distortionMatrix(strength: DistortionStrength): GxIndMatrixDoc {
  const radians = (strength.angle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const u = strength.strengthU / DISTORTION_REACH;
  const v = strength.strengthV / DISTORTION_REACH;
  // Row-major [a b c; d e f]: column 0 multiplies the map's s channel, column 1 its t channel.
  return encodeIndMatrix([cos * u, -sin * v, 0, sin * u, cos * v, 0]);
}

/**
 * Reads a matrix back as a push. Exact for any matrix `distortionMatrix` makes; for a matrix that
 * shears, the push is the nearest rotation-and-scale reading of it (the decompiler keeps the exact
 * matrix in the node's template, so that is only what the Details panel shows). The angle is kept
 * within (-90°, 90°]: a half turn is the same as negating both strengths, and reads better that way.
 */
export function readDistortionMatrix(matrix: GxIndMatrixDoc): DistortionStrength {
  const [a, b, , d, e] = matrix.m;
  let angle: number;
  let strengthU: number;
  let strengthV: number;
  if (a !== 0 || d !== 0) {
    angle = Math.atan2(d, a);
    strengthU = Math.hypot(a, d);
    // The t column projected onto the rotated V axis (-sin, cos).
    strengthV = -b * Math.sin(angle) + e * Math.cos(angle);
  } else if (b !== 0 || e !== 0) {
    angle = Math.atan2(-b, e);
    strengthU = 0;
    strengthV = Math.hypot(b, e);
  } else {
    return { strengthU: 0, strengthV: 0, angle: 0 };
  }
  if (angle > Math.PI / 2 + 1e-12 || angle <= -Math.PI / 2 + 1e-12) {
    angle += angle > 0 ? -Math.PI : Math.PI;
    strengthU = -strengthU;
    strengthV = -strengthV;
  }
  const degrees = (angle * 180) / Math.PI;
  return {
    strengthU: tidy(strengthU * DISTORTION_REACH),
    strengthV: tidy(strengthV * DISTORTION_REACH),
    angle: tidy(Math.abs(degrees) < 1e-9 ? 0 : degrees),
  };
}

/** Rounds away float noise (1e-9 relative) so a read-back 3.2 is 3.2, not 3.2000000000000006. */
function tidy(value: number): number {
  if (value === 0) return 0;
  const digits = Math.max(0, 9 - Math.ceil(Math.log10(Math.abs(value))));
  return Number(value.toFixed(Math.min(15, digits)));
}

/** Whether `distortionMatrix(readDistortionMatrix(m))` gives `m` back exactly. */
export function isDistortionMatrix(matrix: GxIndMatrixDoc): boolean {
  if (matrix.m[2] !== 0 || matrix.m[5] !== 0) return false;
  const again = distortionMatrix(readDistortionMatrix(matrix));
  return again.scaleExp === matrix.scaleExp && again.m.every((value, index) => value === matrix.m[index]);
}

/** The TEV-stage indirect fields for a Distortion bound to indirect stage `indStage` and matrix slot 0..2. */
export function distortionStageFields(indStage: number, matrixSlot: number, centered: boolean): DistortionStageFields {
  return {
    indTexStage: indStage as GX.IndTexStageID,
    indTexFormat: GX.IndTexFormat._8,
    indTexBiasSel: centered ? GX.IndTexBiasSel.STU : GX.IndTexBiasSel.NONE,
    indTexMatrix: (GX.IndTexMtxID._0 + matrixSlot) as GX.IndTexMtxID,
    indTexWrapS: GX.IndTexWrap.OFF,
    indTexWrapT: GX.IndTexWrap.OFF,
    indTexAddPrev: false,
  };
}

/** The fields a stage carries when nothing distorts it. */
export function noDistortionStageFields(): DistortionStageFields {
  return {
    indTexStage: GX.IndTexStageID.STAGE0,
    indTexFormat: GX.IndTexFormat._8,
    indTexBiasSel: GX.IndTexBiasSel.NONE,
    indTexMatrix: GX.IndTexMtxID.OFF,
    indTexWrapS: GX.IndTexWrap.OFF,
    indTexWrapT: GX.IndTexWrap.OFF,
    indTexAddPrev: false,
  };
}

/** The indirect stage a Distortion owns: its map layer read through generator `texCoordId`, unscaled. */
export function distortionIndStage(texMap: number, texCoordId: number): GxIndTexStageDoc {
  return { texCoordId: texCoordId as GX.TexCoordID, texMap: texMap as GX.TexMapID, scaleS: GX.IndTexScale._1, scaleT: GX.IndTexScale._1 };
}

/** What a canonical stage says, in the node's terms. */
export interface DistortionStageReading {
  indStage: number;
  /** Indirect matrix slot 0..2. */
  matrixSlot: number;
  centered: boolean;
}

/**
 * Whether a TEV stage's indirect setup is one a Distortion node can stand for, and what it says:
 * it samples a texture, reads an indirect stage the material has through one of the three static
 * matrices, 8-bit, biased on all three components or none, no wrap, no accumulate, no bump alpha.
 * Anything else (the dynamic S/T matrices, wraps, accumulation, a matrix with no indirect stage
 * behind it) is null and stays in the stage template.
 */
export function readDistortionStage(stage: GxTevStageDoc, material: Pick<GxMaterialDoc, 'indTexStages'>): DistortionStageReading | null {
  if (stage.texMap === GX.TexMapID.TEXMAP_NULL) return null;
  if (stage.indTexMatrix < GX.IndTexMtxID._0 || stage.indTexMatrix > GX.IndTexMtxID._2) return null;
  if (stage.indTexStage < 0 || stage.indTexStage >= material.indTexStages.length) return null;
  if (stage.indTexFormat !== GX.IndTexFormat._8) return null;
  if (stage.indTexWrapS !== GX.IndTexWrap.OFF || stage.indTexWrapT !== GX.IndTexWrap.OFF) return null;
  if (stage.indTexAddPrev || stage.indTexAlphaSel !== GX.IndTexAlphaSel.OFF) return null;
  if (stage.indTexBiasSel !== GX.IndTexBiasSel.STU && stage.indTexBiasSel !== GX.IndTexBiasSel.NONE) return null;
  return { indStage: stage.indTexStage, matrixSlot: stage.indTexMatrix - GX.IndTexMtxID._0, centered: stage.indTexBiasSel === GX.IndTexBiasSel.STU };
}

/** Whether an indirect stage is one a Distortion can own: its map read unscaled. */
export function isDistortionIndStage(stage: GxIndTexStageDoc): boolean {
  return stage.scaleS === GX.IndTexScale._1 && stage.scaleT === GX.IndTexScale._1;
}
