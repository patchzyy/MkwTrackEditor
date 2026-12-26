import { Pencil } from 'lucide-react';
import { useMemo } from 'react';
import type { GxMaterialAnimDoc, GxMaterialDoc, GxTextureSummary } from '../../lib/gxMaterial';
import { Button } from '../components';
import { LookGallery } from './LookGallery';
import type { MaterialEdit } from './looks';
import type { ImportedTexture, MaterialDocChange } from './MaterialInspector';
import { BlendRows, BlockedLine, Row, TintRow, useApplyLook } from './SimpleMaterialSections';
import { TextureCard } from './TextureCard';
import { useArchiveTextures } from './useArchiveTextures';
import { useSimpleMaterial } from './useSimpleMaterial';
import './details.css';

export interface MaterialQuickPanelProps {
  /** The material on screen; null while it is still being read (the panel renders nothing). */
  doc: GxMaterialDoc | null;
  /** Its animations, so a moving look (Scrolling, Pulse, Water) writes its motion too. */
  animations?: GxMaterialAnimDoc | null;
  /** Every texture in the material's archive. */
  textures: readonly GxTextureSummary[];
  archivePath: string;
  archiveBytes: Uint8Array | null;
  /** A plain property edit (blend, two-sided, an existing colour, a texture pick). */
  onChange: MaterialDocChange;
  /** A compound edit (a look, a tint splice) as one undo step. Without it, see `MaterialInspector`. */
  onEdit?: (edit: MaterialEdit) => void;
  /** Adds a texture to the archive; used when there is no `onEdit` or `onReplaceTexture`. */
  onImportTexture?: (texture: ImportedTexture) => boolean;
  /** Writes an image over a texture in place (same size, format and mips). */
  onReplaceTexture?: (textureName: string, file: File) => Promise<boolean> | boolean;
  /** Bumped when texture pixels change, so the thumbnail redraws. */
  textureRevision?: number;
  /** Opens the full material editor on this material. Without it the button is left out. */
  onEditMaterial?: () => void;
}

/**
 * Quick material edits for the level editor's Details: the Look gallery, the main texture, tint,
 * and blend with its opacity or edge. Rows only, so it sits inside the host's own category.
 */
export function MaterialQuickPanel({
  doc,
  animations = null,
  textures,
  archivePath,
  archiveBytes,
  onChange,
  onEdit,
  onImportTexture,
  onReplaceTexture,
  textureRevision = 0,
  onEditMaterial,
}: MaterialQuickPanelProps) {
  const textureInfos = useArchiveTextures(archiveBytes, textures);
  const textureNames = useMemo(() => textureInfos.map((texture) => texture.name), [textureInfos]);
  const material = useSimpleMaterial({ doc, animations, archivePath, archiveBytes, textureNames, onEdit, onChange, onImportTexture });
  const apply = useApplyLook(material);
  if (!doc) return null;
  const ready = material.library !== null && material.ctx !== null;
  return (
    <div className="materialQuick">
      <Row label="Look" wide>
        <LookGallery looks={material.looks} current={material.current} disabled={!ready} onApply={apply} compact />
      </Row>
      <BlockedLine material={material} onEditShaderGraph={onEditMaterial} />
      {doc.samplers.length > 0 && (
        <Row label="Texture" wide>
          <TextureCard
            index={0}
            title="Texture"
            doc={doc}
            textures={textureInfos}
            archivePath={archivePath}
            archiveBytes={archiveBytes}
            material={material}
            onChange={onChange}
            onReplaceTexture={onReplaceTexture}
            textureRevision={textureRevision}
            compact
          />
        </Row>
      )}
      <TintRow material={material} />
      <BlendRows material={material} doc={doc} onChange={onChange} />
      {onEditMaterial && (
        <Row label="" wide>
          <div className="propActions">
            <Button size="sm" variant="primary" icon={<Pencil size={13} />} onClick={onEditMaterial}>
              Edit material
            </Button>
          </div>
        </Row>
      )}
    </div>
  );
}
