import { duplicateModelMaterial, findMaterialIndex, listModelSlots } from './materialSlots';
import type { CommonResourceArchive } from './objflow';
import { assignDrawOpMaterial, ensureTrackLocalArchive, findTrackArchiveEntry, replaceArchiveFile, type TrackDocument } from './track';

export interface MaterialCopySource {
  archivePath: string;
  modelName: string;
  materialName: string;
  /** Omit to keep the copy in the Content Browser without assigning it. */
  drawOpIndex?: number;
}

export function copyTrackMaterial(track: TrackDocument, common: CommonResourceArchive | null, source: MaterialCopySource) {
  const { modelName, materialName, drawOpIndex } = source;
  const local = ensureTrackLocalArchive(track, common, source.archivePath);
  const original = findTrackArchiveEntry(local.track, local.path)?.data;
  if (!original) throw new Error('The model is no longer available.');
  if (drawOpIndex !== undefined && listModelSlots(original, modelName)[drawOpIndex]?.materialName !== materialName) {
    throw new Error('The surface changed. Select it again before copying its material.');
  }
  const copy = duplicateModelMaterial(original, modelName, materialName);
  const materialIndex = findMaterialIndex(copy.bytes, modelName, copy.materialName);
  if (materialIndex < 0) throw new Error('Could not read the new material.');
  const next = replaceArchiveFile(local.track, local.path, copy.bytes);
  const ref = { archivePath: local.path, modelName, materialIndex, materialName: copy.materialName };
  if (drawOpIndex === undefined) return { ...ref, track: next, drawOpIndex };
  const assigned = assignDrawOpMaterial(next, common, { ...ref, drawOpIndex });
  return { ...ref, track: assigned.track, drawOpIndex: assigned.drawOpIndex };
}
