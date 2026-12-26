import { ChevronDown, ChevronRight, Download, Move, RotateCw, Trash2, Upload } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import type { GxMaterialDoc } from '../../lib/gxMaterial';
import { textureOptions } from '../assetLabels';
import { Button, IconButton, SegmentedControl, Select, useToast } from '../components';
import { TexturePreview } from '../visual/TexturePreview';
import { buildTextureReplacement, exportTextureAsPng, readImageFile } from '../visual/textureReplace';
import type { VisualTextureInfo } from '../visual/visualArchive';
import { wrapChoiceLabel } from './gxOptions';
import { motionEdit, motionNodeFor, nodePatchEdit, tilingEdit, tilingNodeFor } from './looks';
import type { ImportedTexture, MaterialDocChange } from './MaterialInspector';
import { patchSampler, removeLayer } from './materialDoc';
import { getLayerFilter, getLayerWrap, setLayerFilter, setLayerWrap, wrapChoiceOf, type FilterChoice, type WrapChoice } from './materialSimple';
import { uniqueTextureName } from './textureNames';
import { DraftNumber } from './ParameterControl';
import type { SimpleMaterial } from './useSimpleMaterial';
import { useRemembered } from './useRemembered';

const WRAP_CHOICES: Array<{ value: WrapChoice; label: string; tooltip: string }> = [
  { value: 'repeat', label: 'Repeat', tooltip: 'Tiles over and over.' },
  { value: 'mirror', label: 'Mirror', tooltip: 'Every other tile is flipped, so the seams line up.' },
  { value: 'clamp', label: 'Clamp', tooltip: 'The edge pixels stretch out. No tiling.' },
];

const FILTER_CHOICES: Array<{ value: FilterChoice; label: string; tooltip: string }> = [
  { value: 'smooth', label: 'Smooth', tooltip: 'Blends between pixels.' },
  { value: 'pixelated', label: 'Pixelated', tooltip: 'Hard pixel edges close up.' },
];

/** "256 × 128" plus the format, short. */
export function textureSize(texture: VisualTextureInfo): string {
  return `${texture.width} × ${texture.height} · ${texture.formatLabel}`;
}

export interface TextureCardProps {
  index: number;
  title: string;
  doc: GxMaterialDoc;
  textures: VisualTextureInfo[];
  archivePath: string;
  archiveBytes: Uint8Array | null;
  material: SimpleMaterial;
  onChange: MaterialDocChange;
  /**
   * Writes an image over a texture in place, at its own size, format and mip count, updating every
   * material that shares it. Without it, Replace adds the image as a new texture the same size.
   */
  onReplaceTexture?: (textureName: string, file: File) => Promise<boolean> | boolean;
  /** Saves a texture as a PNG. Without it the card saves it from `archiveBytes`. */
  onSaveTexture?: (textureName: string) => void;
  /** Bumped by the host when texture pixels change, so the thumbnail redraws. */
  textureRevision?: number;
  /** Leaves out Mapping and the remove button, for the level editor's compact panel. */
  compact?: boolean;
}

/**
 * One texture layer: picture, name and size, Replace (a file or a dropped image, written over the
 * texture in place at its own size and format), Save PNG, a pick of the archive's other textures,
 * and a closed Mapping disclosure for wrapping, smoothing, tiling, scroll and spin.
 */
export function TextureCard({ index, title, doc, textures, archivePath, archiveBytes, material, onChange, onReplaceTexture, onSaveTexture, textureRevision = 0, compact = false }: TextureCardProps) {
  const sampler = doc.samplers[index];
  const texture = textures.find((entry) => entry.name === sampler?.texture) ?? null;
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mappingOpen, setMappingOpen] = useRemembered('mapping', false);

  const replace = useCallback(
    async (file: File) => {
      if (!sampler) return;
      setBusy(true);
      try {
        if (texture && onReplaceTexture) {
          const replaced = await onReplaceTexture(texture.name, file);
          if (replaced && texture.usedBy.length > 1) {
            toast.showToast({ tone: 'success', title: `Replaced ${texture.name}`, detail: `Also changes ${texture.usedBy.length - 1} other material${texture.usedBy.length === 2 ? '' : 's'} using it.` });
          }
          return;
        }
        const image = await readImageFile(file);
        // No in-place writer: add it as a new texture the size of the old one and point the layer at it.
        const width = texture?.width ?? 256;
        const height = texture?.height ?? 256;
        const template: VisualTextureInfo = texture ?? { name: '', width, height, format: 0xe, formatLabel: 'CMPR', mipCount: 1, byteLength: 0, dataOffset: -1, dataCapacity: Number.MAX_SAFE_INTEGER, usedBy: [] };
        const built = buildTextureReplacement(image, { ...template, dataCapacity: Number.MAX_SAFE_INTEGER });
        const name = uniqueTextureName(file.name, textures.map((entry) => entry.name));
        const imported: ImportedTexture = { name, format: built.format, width: built.width, height: built.height, mipCount: built.mipCount, data: built.pixelData };
        material.commit({ doc: patchSampler(doc, index, { texture: name }), newTextures: [imported], status: `${title} is now ${name}.` });
      } catch (error) {
        toast.showToast({ tone: 'error', title: 'Could not use that image', detail: error instanceof Error ? error.message : String(error) });
      } finally {
        setBusy(false);
      }
    },
    [doc, index, material, onReplaceTexture, sampler, texture, textures, title, toast],
  );

  if (!sampler) return null;
  const names = textures.map((entry) => entry.name);

  return (
    <div
      className={['textureCard', dragOver && 'isDragTarget', compact && 'is-compact'].filter(Boolean).join(' ')}
      data-layer={index}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.stopPropagation();
        setDragOver(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node)) return;
        setDragOver(false);
      }}
      onDrop={(event) => {
        if (event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        event.stopPropagation();
        setDragOver(false);
        void replace(event.dataTransfer.files[0]);
      }}
    >
      <div className="textureCardMain">
        <span className="textureCardThumb">
          <TexturePreview archivePath={archivePath} archiveBytes={archiveBytes} texture={texture} revision={textureRevision} />
        </span>
        <span className="textureCardText">
          {!compact && <span className="textureCardTitle">{title}</span>}
          <Select
            label={`${title} image`}
            size="sm"
            value={sampler.texture}
            title={sampler.texture || 'None'}
            options={textureOptions(names, sampler.texture)}
            onChange={(value) => onChange(patchSampler(doc, index, { texture: value }), { status: `${title} is now ${value}.` })}
          />
          <span className="textureCardFacts">{texture ? textureSize(texture) : 'Not in this file'}</span>
        </span>
      </div>
      <div className="textureCardActions">
        <Button size="sm" icon={<Upload size={13} />} disabled={busy} onClick={() => fileRef.current?.click()} tooltip="Pick an image, or drop one on this card. Keeps the size and format.">
          {busy ? 'Working…' : 'Replace'}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          icon={<Download size={13} />}
          disabled={!texture || (!archiveBytes && !onSaveTexture)}
          disabledReason="This texture is not in the file."
          onClick={() => {
            if (!texture) return;
            if (onSaveTexture) {
              onSaveTexture(texture.name);
              return;
            }
            if (!archiveBytes) return;
            void exportTextureAsPng(archiveBytes, texture).catch((error: unknown) =>
              toast.showToast({ tone: 'error', title: 'Could not save the texture', detail: error instanceof Error ? error.message : String(error) }),
            );
          }}
        >
          Save PNG
        </Button>
        {!compact && (
          <>
            <span className="textureCardSpacer" />
            {index > 0 && (
              <IconButton
                size="sm"
                variant="ghost"
                icon={<Trash2 size={13} />}
                tooltip="Remove this texture layer"
                onClick={() => onChange(removeLayer(doc, index), { status: `Removed ${title.toLowerCase()}.` })}
              />
            )}
          </>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="materialFileInput"
          aria-label={`Replace ${title}`}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void replace(file);
          }}
        />
      </div>
      {!compact && (
        <div className={mappingOpen ? 'textureCardMapping is-open' : 'textureCardMapping'}>
          <button type="button" className="textureCardMappingToggle" aria-expanded={mappingOpen} onClick={() => setMappingOpen(!mappingOpen)}>
            {mappingOpen ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
            Mapping
          </button>
          {mappingOpen && <Mapping index={index} doc={doc} material={material} onChange={onChange} />}
        </div>
      )}
    </div>
  );
}

function Mapping({ index, doc, material, onChange }: { index: number; doc: GxMaterialDoc; material: SimpleMaterial; onChange: MaterialDocChange }) {
  const sampler = doc.samplers[index];
  const { library, ctx, run } = material;
  const graph = ctx?.graph ?? null;
  const wrap = getLayerWrap(sampler);
  const filter = getLayerFilter(sampler);
  const tiling = tilingNodeFor(graph, index);
  const panner = motionNodeFor(graph, index, 'panner');
  const rotator = motionNodeFor(graph, index, 'rotator');
  const drawn = graph?.nodes.some((node) => node.type === 'texture' && node.sampler === index) ?? false;
  const ready = library !== null && ctx !== null;
  return (
    <div className="textureCardMappingBody">
      <div className="materialRow">
        <span className="materialRowLabel">Edges</span>
        <SegmentedControl
          label="Edges"
          size="sm"
          value={wrap ?? ('' as WrapChoice)}
          options={WRAP_CHOICES}
          onChange={(value) => onChange(setLayerWrap(doc, index, value), { status: `Edges: ${wrapChoiceLabel(value)}.` })}
        />
      </div>
      {wrap === null && <p className="detailsNote">Across: {wrapChoiceLabel(wrapChoiceOf(sampler.wrapS))}, down: {wrapChoiceLabel(wrapChoiceOf(sampler.wrapT))}</p>}
      <div className="materialRow">
        <span className="materialRowLabel">Pixels</span>
        <SegmentedControl
          label="Pixels"
          size="sm"
          value={filter}
          options={FILTER_CHOICES}
          onChange={(value) => onChange(setLayerFilter(doc, index, value), { status: value === 'smooth' ? 'Smoothed.' : 'Pixelated.' })}
        />
      </div>
      {drawn && ready && (
        <div className="materialRow">
          <span className="materialRowLabel">Tiling</span>
          <span className="materialVector">
            <DraftNumber label="Tiling across" axis="↔" value={tiling?.tilingU ?? 1} step={0.1} onCommit={(u) => run(tilingEdit(library!, ctx!, index, u, tiling?.tilingV ?? 1))} />
            <DraftNumber label="Tiling down" axis="↕" value={tiling?.tilingV ?? 1} step={0.1} onCommit={(v) => run(tilingEdit(library!, ctx!, index, tiling?.tilingU ?? 1, v))} />
          </span>
        </div>
      )}
      {drawn && ready && panner?.type === 'panner' && (
        <div className="materialRow">
          <span className="materialRowLabel">Scroll</span>
          <span className="materialVector">
            <DraftNumber label="Scroll across" axis="↔" unit="/s" value={panner.speedU} step={0.01} onCommit={(speedU) => run(nodePatchEdit(library!, ctx!, panner.id, { speedU }, 'Scroll speed changed.'))} />
            <DraftNumber label="Scroll down" axis="↕" unit="/s" value={panner.speedV} step={0.01} onCommit={(speedV) => run(nodePatchEdit(library!, ctx!, panner.id, { speedV }, 'Scroll speed changed.'))} />
          </span>
        </div>
      )}
      {drawn && ready && rotator?.type === 'rotator' && (
        <div className="materialRow">
          <span className="materialRowLabel">Spin</span>
          <DraftNumber label="Spin speed" unit="°/s" value={rotator.speed} step={1} onCommit={(speed) => run(nodePatchEdit(library!, ctx!, rotator.id, { speed }, 'Spin speed changed.'))} />
        </div>
      )}
      {drawn && ready && (!panner || !rotator) && (
        <div className="textureCardMappingAdd">
          {!panner && (
            <Button size="sm" variant="ghost" icon={<Move size={13} />} onClick={() => run(motionEdit(library!, ctx!, index, 'panner'))}>
              Add scroll
            </Button>
          )}
          {!rotator && (
            <Button size="sm" variant="ghost" icon={<RotateCw size={13} />} onClick={() => run(motionEdit(library!, ctx!, index, 'rotator'))}>
              Add spin
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
