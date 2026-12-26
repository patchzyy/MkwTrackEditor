// Pairs the contract's texture list with the byte offsets `TexturePreview` needs to decode a
// thumbnail. The offsets come from `src/lib/tex0Brres.ts` — the same walk Visual mode's texture
// browser uses — so a material layer's thumbnail and Visual mode's tile are the same picture.
import { useMemo } from 'react';
import { listBrresTextures } from '../../lib/tex0Brres';
import type { GxTextureSummary } from '../../lib/gxMaterial';
import type { VisualTextureInfo } from '../visual/visualArchive';
import { textureFormatLabel } from './gxOptions';

export function useArchiveTextures(
  archiveBytes: Uint8Array | null,
  textures: readonly GxTextureSummary[],
): VisualTextureInfo[] {
  return useMemo(() => describeArchiveTextures(archiveBytes, textures), [archiveBytes, textures]);
}

export function describeArchiveTextures(archiveBytes: Uint8Array | null, textures: readonly GxTextureSummary[]): VisualTextureInfo[] {
  if (!archiveBytes) return [];
  let locations: ReturnType<typeof listBrresTextures>;
  try {
    locations = listBrresTextures(archiveBytes);
  } catch {
    return [];
  }
  const byName = new Map(locations.map((location) => [location.name, location]));
  const names = new Set(textures.map((texture) => texture.name));
  const extra = locations.filter((location) => !names.has(location.name)).map((location) => ({ ...location, usedBy: [] }));
  return [...textures, ...extra].map((texture) => {
    const location = byName.get(texture.name);
    const { width, height, format, mipCount } = location ?? texture;
    return {
      name: texture.name,
      width, height, format,
      formatLabel: textureFormatLabel(format),
      mipCount: Math.max(1, mipCount),
      byteLength: location?.dataSize ?? 0,
      dataOffset: location?.dataOffset ?? -1,
      dataCapacity: location?.dataSize ?? 0,
      usedBy: texture.usedBy,
    };
  });
}
