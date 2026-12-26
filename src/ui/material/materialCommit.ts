// How an edit becomes bytes, shared by Material mode and the Model Studio.
//
// The shader graph owns more than the TEV stages now: its coordinate nodes write the material's
// texture-coordinate generators, texture placements and layers, and its Panner / Rotator / UV
// animation / Flipbook / Animated colour nodes write the material's animations. So one edit is a
// pair — a `GxMaterialDoc` and a `GxMaterialAnimDoc` — and writing it is two library calls on one
// archive: the material first (which may rename it, and the animation entries follow the rename),
// then the animations against the material's new name. The host records the result as one undo step.
import { withCompiledShader, type CompiledShader, type GxMaterialAnimDoc, type GxMaterialDoc, type GxMaterialRef } from '../../lib/gxMaterial/types';
import type { GxMaterialLibrary } from './materialLibrary';
import { materialDocEquals } from './materialDoc';

/** True when two animation documents would write the same entries. */
export function animDocEquals(a: GxMaterialAnimDoc | null, b: GxMaterialAnimDoc | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * What a successful compile turns a material and its animations into, or null when it changes
 * neither (or did not compile). Unchanged halves come back as the very objects passed in, so a
 * host can tell by reference which of the two it has to write.
 */
export function compiledMaterialState(
  doc: GxMaterialDoc,
  animations: GxMaterialAnimDoc | null,
  compiled: CompiledShader | null,
): { doc: GxMaterialDoc; animations: GxMaterialAnimDoc | null } | null {
  if (!compiled?.ok) return null;
  const nextDoc = withCompiledShader(doc, compiled);
  const nextAnimations = compiled.animations ?? animations;
  const sameDoc = materialDocEquals(nextDoc, doc);
  const sameAnimations = animDocEquals(nextAnimations, animations);
  if (sameDoc && sameAnimations) return null;
  return { doc: sameDoc ? doc : nextDoc, animations: sameAnimations ? animations : nextAnimations };
}

/** True when a compile reproduces exactly the material and animations it was compiled against. */
export function compileMatches(doc: GxMaterialDoc, animations: GxMaterialAnimDoc | null, compiled: CompiledShader | null): boolean {
  return compiled?.ok === true && compiledMaterialState(doc, animations, compiled) === null;
}

export interface WrittenMaterial {
  indexMap?: number[];
  /** The whole archive with both halves written. */
  brres: Uint8Array;
  warnings: string[];
  /**
   * Whether the archive's animation files changed: the animations were rewritten, or the material
   * was renamed (`applyMaterial` renames its animation entries with it). Either way the viewport
   * has to reload them.
   */
  animationsMoved: boolean;
}

/**
 * Writes `doc` over the material, then — when they changed — `animations` over its animation
 * entries, into one archive. `animations` null means the host never decoded them, so they are left
 * exactly as the archive has them.
 */
export function writeMaterialState(
  library: Pick<GxMaterialLibrary, 'applyMaterial' | 'applyMaterialAnimations'>,
  bytes: Uint8Array,
  ref: GxMaterialRef,
  doc: GxMaterialDoc,
  animations: GxMaterialAnimDoc | null,
  animationsChanged: boolean,
): WrittenMaterial {
  const material = library.applyMaterial(bytes, ref.modelName, ref.materialName, doc);
  const renamed = doc.name !== ref.materialName;
  if (!animations || !animationsChanged) return { brres: material.brres, warnings: material.warnings, animationsMoved: renamed, indexMap: material.indexMap };
  const moved = library.applyMaterialAnimations(material.brres, ref.modelName, doc.name, animations, { archivePath: ref.archivePath });
  return { brres: moved.brres, warnings: [...material.warnings, ...moved.warnings], animationsMoved: true, indexMap: material.indexMap };
}
