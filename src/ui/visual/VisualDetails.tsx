import { Pencil, TriangleAlert, X } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import type { SurfacePick } from '../../lib/surfacePick';
import { Button } from '../components/Button';
import { assetLabel, materialLabel } from '../assetLabels';
import { ValueRow } from '../inspector/fields/rows';
import { InspectorHeader, type InspectorHeaderAction } from '../inspector/InspectorHeader';
import { AdvancedCategory, DetailsCategory, DetailsEmpty, DetailsSheet, PropertyRow } from '../inspector/PropertySheet';
import { KIND_ICONS, KindIcon } from '../inspector/selectionMedia';
import { LazyTexture } from './TexturePreview';
import { TextureInspector, type TextureInspectorProps } from './TextureInspector';
import type { VisualArchiveInfo, VisualMaterialInfo, VisualTextureInfo } from './visualArchive';

/** One material slot of the clicked mesh: a draw call and the material it draws with. */
export interface SlotView {
  drawOpIndex: number;
  shapeName: string;
  materialIndex: number;
  materialName: string;
  /** The material, when the archive has been read far enough to know its textures. */
  info: VisualMaterialInfo | null;
}

export interface VisualDetailsProps {
  /** The clicked surface, or null. */
  surface: SurfacePick | null;
  slots: SlotView[];
  /** Draw call whose material the Content Browser will change. */
  activeDrawOp: number | null;
  onActivateSlot: (drawOpIndex: number) => void;
  onHoverSlot: (drawOpIndex: number | null) => void;
  onClearSurface: () => void;
  /** Opens the material editor for the active slot. Omitted when unavailable. */
  onOpenMaterialEditor?: () => void;
  onMakeUnique?: () => void;
  materialUses?: number;
  onBrowseMaterials?: () => void;
  /** Compact quick edits for the active slot's material, one Details column wide. */
  materialQuickEdit?: ReactNode;
  /** Render only the material categories, inside another Details panel (a selected mesh). */
  embedded?: boolean;
  archive: VisualArchiveInfo | null;
  archiveBytes: Uint8Array | null;
  textureRevision: number;
  /** A texture picked in the Content Browser; takes over the panel. */
  texture: VisualTextureInfo | null;
  textureProps: Omit<TextureInspectorProps, 'texture' | 'archivePath' | 'archiveBytes' | 'textureRevision'>;
  /** Why material changes are not offered for this surface, or null. */
  readOnlyReason: string | null;
}

/** "Item Box" for an object, "Course" for the track itself. */
export function surfaceKindLabel(surface: Pick<SurfacePick, 'kind' | 'objectName' | 'modelName'>): string {
  switch (surface.kind) {
    case 'course':
      return 'Course';
    case 'skybox':
      return 'Sky';
    case 'placed':
      return 'Placed model';
    default:
      return surface.objectName ?? surface.modelName;
  }
}

/**
 * Details for a clicked surface: the material it is drawn with, its textures, quick edits and
 * the way into the material editor. A texture picked in the Content Browser takes over instead.
 */
export function VisualDetails({
  surface,
  slots,
  activeDrawOp,
  onActivateSlot,
  onHoverSlot,
  onClearSurface,
  onOpenMaterialEditor,
  onMakeUnique,
  materialUses = 0,
  onBrowseMaterials,
  materialQuickEdit,
  embedded = false,
  archive,
  archiveBytes,
  textureRevision,
  texture,
  textureProps,
  readOnlyReason,
}: VisualDetailsProps) {
  const textureByName = useMemo(() => new Map((archive?.textures ?? []).map((candidate) => [candidate.name, candidate])), [archive]);

  if (texture) {
    return <TextureInspector archivePath={archive?.path ?? ''} archiveBytes={archiveBytes} texture={texture} textureRevision={textureRevision} {...textureProps} />;
  }
  if (!surface) return embedded ? null : <DetailsEmpty>Nothing selected</DetailsEmpty>;

  const active = slots.find((slot) => slot.drawOpIndex === activeDrawOp) ?? slots[0] ?? null;
  const activeTextures = active?.info?.textures ?? [];
  const firstTexture = activeTextures[0] ? (textureByName.get(activeTextures[0]) ?? null) : null;
  const meshName = surface.shapeName || surface.modelName;
  const rawName = active?.materialName ?? surface.materialName;
  const materialName = materialLabel(rawName, activeTextures, active?.materialIndex ?? surface.materialIndex);
  const preview = (info: VisualTextureInfo | null) => <LazyTexture archivePath={archive?.path ?? ''} archiveBytes={archiveBytes} texture={info} revision={textureRevision} />;
  const canEdit = !readOnlyReason && onOpenMaterialEditor !== undefined;

  const categories = (
    <>
      {readOnlyReason && (
        <p className="detailsWarning">
          <TriangleAlert size={13} aria-hidden="true" />
          {readOnlyReason}
        </p>
      )}

      <DetailsCategory name="Material" badge={embedded && slots.length <= 1 ? <span title={rawName}>{materialName}</span> : undefined}>
        {slots.length > 1 && (
          <PropertyRow label="Slot" help="This mesh is drawn with several materials. Pick the one to change." wide>
            <div className="visualSlots" role="listbox" aria-label="Material slots">
              {slots.map((slot) => {
                const isActive = slot.drawOpIndex === active?.drawOpIndex;
                const name = slot.info?.textures[0];
                return (
                  <button
                    key={slot.drawOpIndex}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    className={isActive ? 'visualSlotChip isActive' : 'visualSlotChip'}
                    onMouseEnter={() => onHoverSlot(slot.drawOpIndex)}
                    onMouseLeave={() => onHoverSlot(null)}
                    onClick={() => onActivateSlot(slot.drawOpIndex)}
                  >
                    {preview(name ? (textureByName.get(name) ?? null) : null)}
                    <span title={slot.materialName}>{materialLabel(slot.materialName, slot.info?.textures ?? [], slot.materialIndex)}</span>
                  </button>
                );
              })}
            </div>
          </PropertyRow>
        )}
        {!materialQuickEdit && (activeTextures.length === 0 ? (
          <ValueRow label="Texture">{active?.info ? 'None, flat colour' : 'Reading…'}</ValueRow>
        ) : (
          activeTextures.map((name, index) => {
            const info = textureByName.get(name) ?? null;
            return (
              <PropertyRow key={name} label={index === 0 ? 'Textures' : ''} help={index === 0 ? 'Pick one in the Content Browser to replace or export it.' : undefined}>
                <span className="visualTextureLine">
                  {preview(info)}
                  <span className="propRowValue">{name}</span>
                  <span className="propRowUnit">{info ? `${info.width}×${info.height}` : 'missing'}</span>
                </span>
              </PropertyRow>
            );
          })
        ))}
        {onMakeUnique && materialUses > 1 && (
          <PropertyRow label={`Used by ${materialUses} surfaces`} help="Edits affect all these surfaces. Make a separate copy to edit just this one.">
            <Button size="sm" onClick={onMakeUnique} tooltip="Copy this material for this surface. Texture files stay shared.">
              Make unique
            </Button>
          </PropertyRow>
        )}
        {materialQuickEdit}
        {!readOnlyReason && (
          <PropertyRow label="" wide>
            <div className="propActions">
              {canEdit && (
                <Button size="sm" variant="primary" icon={<Pencil size={13} />} onClick={onOpenMaterialEditor}>
                  Edit material
                </Button>
              )}
              {onBrowseMaterials && (
                <Button size="sm" variant="ghost" onClick={onBrowseMaterials} tooltip="Drag a material from the Content Browser onto the surface">
                  Browse materials
                </Button>
              )}
            </div>
          </PropertyRow>
        )}
      </DetailsCategory>

      {!embedded && <AdvancedCategory>
        <ValueRow label="Material in file">{rawName}</ValueRow>
        <ValueRow label="Mesh">{meshName}</ValueRow>
        <ValueRow label="Model">{surface.modelName}</ValueRow>
        <ValueRow label="File">{surface.archivePath.replace(/^\.\//, '')}</ValueRow>
        <ValueRow label="Draw call" help="The position of this mesh in the model's draw list.">
          {String(surface.drawOpIndex)}
        </ValueRow>
        {surface.source === 'common' && <ValueRow label="Source" help="Changing it copies the model into your track first.">Shared game files</ValueRow>}
      </AdvancedCategory>}
    </>
  );

  if (embedded) return categories;

  const actions: InspectorHeaderAction[] = canEdit ? [{ id: 'edit', label: 'Edit material', icon: <Pencil size={14} />, onClick: onOpenMaterialEditor! }] : [];
  return (
    <DetailsSheet
      className="visualDetails"
      header={
        <InspectorHeader
          media={firstTexture ? preview(firstTexture) : <KindIcon icon={KIND_ICONS.material} />}
          title={materialName}
          typeName={`Material · ${surfaceKindLabel(surface)}${assetLabel(meshName) ? ', ' + assetLabel(meshName) : ''}`}
          description="What this surface is drawn with. Swap it for another, or edit it."
          actions={actions}
          sections={[{ id: 'surface', items: [{ id: 'clear', label: 'Deselect', icon: <X size={14} />, onSelect: onClearSurface }] }]}
        />
      }
    >
      {categories}
    </DetailsSheet>
  );
}
