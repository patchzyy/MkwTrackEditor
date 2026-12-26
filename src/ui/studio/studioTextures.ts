// Texture lookups the studio needs outside React: where a texture's pixels sit in its BRRES (for
// thumbnails, Save PNG and an in-place Replace), and which texture is a material's "main" one.

import type { GxArchiveMaterials, GxMaterialDoc, GxMaterialRef } from '../../lib/gxMaterial';
import { canEncodeTex0Format, encodeTex0Data, maxMipCount, type RgbaImage } from '../../lib/tex0Codec';
import { describeArchiveTextures } from '../material/useArchiveTextures';
import type { VisualTextureInfo } from '../visual/visualArchive';

/** Every texture in a BRRES with its byte location, keyed by name. */
export function describeStudioTextures(bytes: Uint8Array | null, listing: GxArchiveMaterials | null): Map<string, VisualTextureInfo> {
  const infos = describeArchiveTextures(bytes, listing?.textures ?? []);
  return new Map(infos.filter((info) => info.dataOffset >= 0).map((info) => [info.name, info]));
}

/** Keep the exact TEX0 shape, including non-power-of-two source dimensions. */
export function encodeStudioReplacement(image: RgbaImage, texture: VisualTextureInfo, size?: { width: number; height: number }) {
  if (!canEncodeTex0Format(texture.format)) throw new Error(`${texture.formatLabel} cannot be encoded. Import a new texture under Advanced.`);
  const { width, height } = size ?? texture;
  const mipCount = size ? Math.min(texture.mipCount, maxMipCount(width, height)) : texture.mipCount;
  const data = encodeTex0Data(image, texture.format, width, height, mipCount);
  return { width, height, format: texture.format, mipCount, data };
}

/** The texture a material is "about": its first layer, read from the document when decoded. */
export function mainTextureOf(ref: GxMaterialRef, listing: GxArchiveMaterials | null, doc: GxMaterialDoc | null): string | null {
  const fromDoc = doc?.samplers.find((sampler) => sampler.texture)?.texture;
  if (doc) return fromDoc ?? null;
  const summary = listing?.models.find((model) => model.modelName === ref.modelName)?.materials.find((material) => material.materialName === ref.materialName);
  return summary?.textures[0] ?? null;
}

export function formatTextureSize(texture: { width: number; height: number }): string {
  return `${texture.width}×${texture.height}`;
}

export function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || /\.(png|jpe?g|gif|bmp|webp|tga)$/i.test(file.name);
}

export function isModelFile(file: File): boolean {
  return /\.(szs|u8|brres|arc)$/i.test(file.name);
}
