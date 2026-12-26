import { Image as ImageIcon } from 'lucide-react';
import { useTexturePreview } from '../visual/TexturePreview';
import type { VisualTextureInfo } from '../visual/visualArchive';

/** Decoded texture pixels for one archive, by texture name, plus the bytes they come from. */
export interface StudioTextureSource {
  bytes: Uint8Array;
  textures: Map<string, VisualTextureInfo>;
}

export type StudioTextureSources = Map<string, StudioTextureSource>;

/** A texture on a checkerboard, or a quiet placeholder while it decodes or when there is none. */
export function StudioTextureThumb({
  sources,
  archivePath,
  textureName,
  className,
  alt,
}: {
  sources: StudioTextureSources;
  archivePath: string;
  textureName: string | null;
  className?: string;
  alt?: string;
}) {
  const source = sources.get(archivePath) ?? null;
  const info = textureName ? source?.textures.get(textureName) ?? null : null;
  const url = useTexturePreview(archivePath, source?.bytes ?? null, info, 0);
  return (
    <span className={`studioThumb${className ? ` ${className}` : ''}`} aria-hidden={alt ? undefined : true}>
      {url ? <img src={url} alt={alt ?? ''} draggable={false} /> : <ImageIcon size={12} />}
    </span>
  );
}
