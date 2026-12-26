// Identity helpers for materials and their archives, shared by material editing and Model Studio.
import type { GxMaterialRef } from '../../lib/gxMaterial';
import { normalizeArchivePath } from '../../lib/brres/bakeCourseModel';

/** The key archives are remembered under, whichever way the path was written. */
export function archiveKey(path: string): string {
  return normalizeArchivePath(path);
}

export function materialRefKey(ref: GxMaterialRef): string {
  return `${ref.archivePath.replace(/^\.\//, '').toLowerCase()}|${ref.modelName}|${ref.materialName}`;
}

export function materialRefEquals(a: GxMaterialRef | null, b: GxMaterialRef | null): boolean {
  if (!a || !b) return a === b;
  return materialRefKey(a) === materialRefKey(b);
}
