// Dropping a Content Browser material or texture on a surface of the track.
//
// A material of the surface's own model is simply assigned to that draw call. A material from
// another model has its look copied over the surface's material, with any texture it samples
// copied into the archive. A texture becomes the surface material's main (first) texture.

import type { ApplyMaterialResult, GxMaterialAnimDoc, GxMaterialDoc, GxSamplerDoc } from './gxMaterial/types';
import { applyMaterialAnimations, decodeMaterialAnimations } from './gxMaterial/materialAnim';
import { appendTextureResources, defaultTexturePalette } from './gxMaterial/archive';
import { createDefaultMaterialDoc } from './gxMaterial/defaults';
import { copyTrackMaterial } from './materialCopy';
import { BRRES_PALETTES_GROUP, BRRES_TEXTURES_GROUP, findSubFile, readBrresRaw, type BrresSubFileRaw } from './brres/brresRaw';
import type { CommonResourceArchive } from './objflow';
import { normalizeArchivePath } from './brres/bakeCourseModel';
import { isIndexedTexture, readPalette } from './tex0Brres';
import {
  assignDrawOpMaterial,
  ensureTrackLocalArchive,
  findCommonArchiveEntry,
  findTrackArchiveEntry,
  remapDrawOpIndices,
  replaceArchiveFile,
  type TrackDocument,
} from './track';

/** The parts of the material library the drops use; loaded lazily by the app. */
export interface SurfaceDropLibrary {
  decodeMaterial: (brres: Uint8Array, modelName: string, materialName: string) => GxMaterialDoc;
  applyMaterial: (brres: Uint8Array, modelName: string, materialName: string, doc: GxMaterialDoc) => ApplyMaterialResult;
}

/** The surface a drop landed on. */
export interface DropSurface {
  archivePath: string;
  modelName: string;
  drawOpIndex: number;
  materialName: string;
}

export interface SurfaceDropResult {
  track: TrackDocument;
  /** The archive that changed. */
  path: string;
  bytes: Uint8Array;
  /** The surface's draw call afterwards (assigning a material can move it to the other pass). */
  drawOpIndex: number;
  materialName: string;
  /** True when only the draw call's material index changed, which the live scene can swap in place. */
  assignedInPlace: boolean;
  /** A newly bound palette can need a GPU texture even if the TEX0 already existed. */
  reloadTextures?: boolean;
  materialIndex?: number;
  message: string;
}

export class SurfaceDropError extends Error {}

function archiveBytes(track: TrackDocument, common: CommonResourceArchive | null | undefined, path: string): Uint8Array {
  const data = findTrackArchiveEntry(track, path)?.data ?? findCommonArchiveEntry(common, path)?.data;
  if (!data) throw new SurfaceDropError(`${path.split('/').pop() ?? path} is not in the track or the shared game files.`);
  return data;
}

/** Relocation changes only the archive and name pointers of a TEX0 or PLT0. */
function sameResource(a: BrresSubFileRaw, b: BrresSubFileRaw): boolean {
  if (a === b) return true;
  if (a.magic !== b.magic || a.data.length !== b.data.length) return false;
  for (let i = 0; i < a.data.length; i++) {
    if ((i >= 0x0c && i < 0x10) || (i >= 0x14 && i < 0x18)) continue;
    if (a.data[i] !== b.data[i]) return false;
  }
  return true;
}

function copySamplers(target: Uint8Array, source: Uint8Array, samplers: GxSamplerDoc[], flipbooks: GxMaterialAnimDoc['pattern'] = []) {
  const from = readBrresRaw(source);
  const to = source === target ? from : readBrresRaw(target);
  const added: BrresSubFileRaw[] = [];

  function copy(group: string, entry: BrresSubFileRaw): string {
    let name = entry.name;
    for (let i = 2; ; i++) {
      const taken = findSubFile(to, group, name) ?? added.find((other) => other.magic === entry.magic && other.name === name);
      if (!taken) {
        added.push({ ...entry, name });
        return name;
      }
      if (sameResource(taken, entry)) return name;
      name = `${entry.name}_${i}`;
    }
  }

  function copyLayer<T extends { texture: string; palette: string }>(sampler: T) {
    const name = sampler.texture;
    const original = findSubFile(from, BRRES_TEXTURES_GROUP, name);
    const tex = original ?? findSubFile(to, BRRES_TEXTURES_GROUP, name);
    if (name && (!tex || tex.magic !== 'TEX0' || tex.data.length < 0x30)) {
      throw new SurfaceDropError(`The texture ${name} could not be found.`);
    }
    const texture = tex ? copy(BRRES_TEXTURES_GROUP, tex) : '';
    let palette = sampler.palette;
    if (!palette && tex && isIndexedTexture(new DataView(tex.data.buffer, tex.data.byteOffset).getUint32(0x20))) {
      const inferred = defaultTexturePalette(original ? from : to, name);
      if (!inferred) throw new SurfaceDropError(`Several palettes use ${name}. Drag its material to choose one.`);
      palette = inferred;
    }
    if (palette) {
      const entry = findSubFile(from, BRRES_PALETTES_GROUP, palette) ?? (!original && findSubFile(to, BRRES_PALETTES_GROUP, palette));
      if (!entry || !readPalette(entry)) throw new SurfaceDropError(`The palette ${palette} is missing or invalid.`);
      palette = copy(BRRES_PALETTES_GROUP, entry);
    }
    return { ...sampler, texture, palette };
  }
  const mapped = samplers.map(copyLayer);
  const pattern = flipbooks.map(clip => clip && { ...clip, keys: clip.keys.map(copyLayer) });
  return { bytes: added.length ? appendTextureResources(to, added) : target, samplers: mapped, pattern };
}

const sameArchive = (a: string, b: string) => normalizeArchivePath(a) === normalizeArchivePath(b);

export function dropMaterialOnSurface(
  library: SurfaceDropLibrary,
  track: TrackDocument,
  common: CommonResourceArchive | null | undefined,
  surface: DropSurface,
  material: { archivePath: string; modelName: string; materialIndex: number; materialName: string },
  scope: 'material' | 'surface' = 'material',
): SurfaceDropResult {
  if (sameArchive(material.archivePath, surface.archivePath) && material.modelName === surface.modelName) {
    if (material.materialName === surface.materialName) throw new SurfaceDropError('This surface already uses that material.');
    const result = assignDrawOpMaterial(track, common, {
      archivePath: surface.archivePath,
      modelName: surface.modelName,
      drawOpIndex: surface.drawOpIndex,
      materialIndex: material.materialIndex,
    });
    return {
      track: result.track,
      path: result.path,
      bytes: result.bytes,
      drawOpIndex: result.drawOpIndex,
      materialName: material.materialName,
      assignedInPlace: true,
      materialIndex: material.materialIndex,
      message: 'Applied the material to this surface.',
    };
  }

  // another model's material is written over the target slot
  const source = archiveBytes(track, common, material.archivePath);
  const doc = library.decodeMaterial(source, material.modelName, material.materialName);
  const isolated = scope === 'surface' ? copyTrackMaterial(track, common ?? null, surface) : null;
  const name = isolated?.materialName ?? surface.materialName;
  const local = ensureTrackLocalArchive(isolated?.track ?? track, common, surface.archivePath);
  const target = findTrackArchiveEntry(local.track, local.path)!.data!;
  const animations = decodeMaterialAnimations(source, material.modelName, material.materialName);
  const copy = copySamplers(target, source, doc.samplers, animations.pattern);
  const applied = library.applyMaterial(copy.bytes, surface.modelName, name, { ...doc, samplers: copy.samplers, name });
  const motion = applyMaterialAnimations(applied.brres, surface.modelName, name,
    { ...animations, pattern: copy.pattern }, { archivePath: local.path });
  const others = applied.affectedMaterials.filter((other) => other !== name).length;
  const assigned = isolated?.drawOpIndex ?? surface.drawOpIndex;
  const updated = replaceArchiveFile(local.track, local.path, motion.brres);
  const message = isolated ? 'Copied the material to this surface.' : `Copied the look to all surfaces using this material.${others ? ` Updated ${others} other shared shader material${others === 1 ? '' : 's'}.` : ''}`;
  return {
    track: applied.indexMap ? remapDrawOpIndices(updated, local.path, surface.modelName, applied.indexMap) : updated,
    path: local.path,
    bytes: motion.brres,
    drawOpIndex: applied.indexMap?.[assigned] ?? assigned,
    materialName: name,
    materialIndex: isolated?.materialIndex,
    assignedInPlace: false,
    reloadTextures: true,
    message: [message, ...motion.warnings].join(' '),
  };
}

export function dropTextureOnSurface(
  library: SurfaceDropLibrary,
  track: TrackDocument,
  common: CommonResourceArchive | null | undefined,
  surface: DropSurface,
  texture: { archivePath: string; textureName: string },
  scope: 'material' | 'surface' = 'material',
): SurfaceDropResult {
  const local = ensureTrackLocalArchive(track, common, surface.archivePath);
  const target = findTrackArchiveEntry(local.track, local.path)!.data!;
  const doc = library.decodeMaterial(target, surface.modelName, surface.materialName);
  const textured = doc.samplers.length > 0 && doc.tevStages.some(stage => stage.texMap === 0);
  const base = textured ? doc : { ...createDefaultMaterialDoc(doc.name), cullMode: doc.cullMode, fogIndex: doc.fogIndex,
    translucent: doc.translucent, blend: doc.blend, alphaTest: doc.alphaTest, depth: doc.depth };
  const source = archiveBytes(local.track, common, texture.archivePath);
  const first = base.samplers[0];
  const copy = copySamplers(target, source, [{ ...first, texture: texture.textureName, palette: '' }]);
  const next = copy.samplers[0];
  if (first.texture === next.texture && first.palette === next.palette && copy.bytes === target) {
    throw new SurfaceDropError('This material already uses that texture.');
  }
  const samplers = [next, ...base.samplers.slice(1)];
  const isolated = scope === 'surface' ? copyTrackMaterial(replaceArchiveFile(local.track, local.path, copy.bytes),
    common ?? null, { ...surface, archivePath: local.path }) : null;
  const name = isolated?.materialName ?? surface.materialName;
  const targetBytes = isolated ? findTrackArchiveEntry(isolated.track, local.path)!.data! : copy.bytes;
  const applied = library.applyMaterial(targetBytes, surface.modelName, name, { ...base, name, samplers });
  return {
    track: replaceArchiveFile(isolated?.track ?? local.track, local.path, applied.brres),
    path: local.path,
    bytes: applied.brres,
    drawOpIndex: isolated?.drawOpIndex ?? surface.drawOpIndex,
    materialName: name,
    materialIndex: isolated?.materialIndex,
    assignedInPlace: false,
    reloadTextures: !!isolated || !!next.palette,
    message: isolated ? `Made ${name} with ${next.texture} for this surface.` : 'Updated the main texture on all surfaces using this material.',
  };
}
