import { Download, Upload } from 'lucide-react';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import type { GxMaterialDoc } from '../../../lib/gxMaterial';
import { calcTex0DataSize, encodeTex0Data, floorPowerOfTwo, maxMipCount } from '../../../lib/tex0Codec';
import { textureOptions } from '../../assetLabels';
import { Button, Field, FieldGroup, NumberInput, SegmentedControl, Select, Toggle, useToast } from '../../components';
import { DetailsCategory } from '../../inspector/PropertySheet';
import { TexturePreview } from '../../visual/TexturePreview';
import { exportTextureAsPng, readImageFile } from '../../visual/textureReplace';
import type { VisualTextureInfo } from '../../visual/visualArchive';
import { AdvancedBlock } from '../AdvancedBlock';
import {
  ANISOTROPY_OPTIONS,
  MAG_FILTER_OPTIONS,
  MIN_FILTER_OPTIONS,
  TEXTURE_FORMAT_OPTIONS,
  WRAP_MODE_OPTIONS,
  wrapChoiceLabel,
} from '../gxOptions';
import type { ImportedTexture, ImportLayer, MaterialDocChange, MaterialInspectorProps } from '../MaterialInspector';
import { uniqueTextureName } from '../textureNames';
import { patchSampler } from '../materialDoc';
import {
  getLayerFilter,
  getLayerWrap,
  setLayerFilter,
  setLayerWrap,
  wrapChoiceOf,
  type FilterChoice,
  type WrapChoice,
} from '../materialSimple';

/** Biggest texture the editor will encode. Bigger than this and a course blows its texture budget. */
const MAX_IMPORT_SIZE = 1024;

/** `GX.TexFormat` C4 / C8 / C14X2 — the formats that read a palette. */
const PALETTED_FORMATS = new Set([0x8, 0x9, 0xa]);

const WRAP_CHOICES: Array<{ value: WrapChoice; label: string; tooltip: string }> = [
  { value: 'repeat', label: 'Repeat', tooltip: 'The texture tiles over and over.' },
  { value: 'mirror', label: 'Mirror', tooltip: 'Every other tile is flipped, so the seams line up.' },
  { value: 'clamp', label: 'Clamp', tooltip: 'The edge pixel is stretched out past the edge. No tiling.' },
];

const FILTER_CHOICES: Array<{ value: FilterChoice; label: string; tooltip: string }> = [
  { value: 'smooth', label: 'Smooth', tooltip: 'Blends between texels. What almost every course texture wants.' },
  { value: 'pixelated', label: 'Pixelated', tooltip: 'Shows hard texel edges close up. For pixel art and sharp signage.' },
];

/** "256x128 CMPR · 1 mip" — what a texture is, in one line. */
export function textureFacts(texture: VisualTextureInfo): string {
  return `${texture.width}x${texture.height} ${texture.formatLabel} · ${texture.mipCount} mip${texture.mipCount === 1 ? '' : 's'}`;
}

export interface TextureLayerDetailsProps {
  /** Which of `doc.samplers` this is. */
  index: number;
  doc: GxMaterialDoc;
  textures: VisualTextureInfo[];
  archivePath: string;
  archiveBytes: Uint8Array | null;
  onChange: MaterialDocChange;
  onImportTexture: ImportLayer;
  onReplaceTexture?: MaterialInspectorProps['onReplaceTexture'];
  /**
   * Where the texture sits on the surface and how it moves. The shader graph owns that — its
   * coordinate nodes write the placement and the animations — so the host shows a summary of the
   * texture's coordinate chain here instead of fields that would fight the graph.
   */
  coordinates?: ReactNode;
}

/** How an imported image is encoded: format, size and mip levels. */
export interface ImportEncoding {
  format: number;
  width: number;
  height: number;
  mipCount: number;
}

/** Encode an image before committing the new texture and its user together. */
export async function importImageAsTexture(
  file: File,
  encoding: ImportEncoding,
  textures: readonly VisualTextureInfo[],
): Promise<ImportedTexture> {
  const image = await readImageFile(file);
  const width = Math.min(MAX_IMPORT_SIZE, Math.max(1, floorPowerOfTwo(encoding.width)));
  const height = Math.min(MAX_IMPORT_SIZE, Math.max(1, floorPowerOfTwo(encoding.height)));
  const mipCount = Math.max(1, Math.min(encoding.mipCount, maxMipCount(width, height)));
  const data = encodeTex0Data(image, encoding.format, width, height, mipCount);
  return { name: uniqueTextureName(file.name, textures.map((entry) => entry.name)), format: encoding.format, width, height, mipCount, data };
}

/** The size and the byte cost of an imported texture, for the import toast. */
export function importedTextureDetail(texture: ImportedTexture): string {
  return `${texture.width}x${texture.height}, ${texture.mipCount} mip level${texture.mipCount === 1 ? '' : 's'}, ${calcTex0DataSize(texture.format, texture.width, texture.height, texture.mipCount)} bytes.`;
}

/**
 * The two choices about how a layer is sampled that an author actually makes: what happens past
 * the texture's edge, and whether it is smoothed. Shared by the Texture and Flipbook details.
 */
export function TextureSamplingFields({ index, doc, onChange }: { index: number; doc: GxMaterialDoc; onChange: MaterialDocChange }) {
  const sampler = doc.samplers[index];
  if (!sampler) return null;
  const wrap = getLayerWrap(sampler);
  const filter = getLayerFilter(sampler);
  return (
    <FieldGroup>
      <Field label="Wrap" asGroup help={wrap === null ? `Across: ${wrapChoiceLabel(wrapChoiceOf(sampler.wrapS))} · down: ${wrapChoiceLabel(wrapChoiceOf(sampler.wrapT))}. Pick one to use it on both.` : 'What happens past the edge of the texture.'}>
        <SegmentedControl
          label={`Texture ${index + 1} wrap`}
          size="sm"
          value={wrap ?? ('' as WrapChoice)}
          options={WRAP_CHOICES}
          onChange={(value) => onChange(setLayerWrap(doc, index, value), { status: `Texture ${index + 1} wrap: ${wrapChoiceLabel(value)}.` })}
        />
      </Field>

      <Field label="Sampling" asGroup>
        <SegmentedControl
          label={`Texture ${index + 1} filtering`}
          size="sm"
          value={filter}
          options={FILTER_CHOICES}
          onChange={(value) => onChange(setLayerFilter(doc, index, value), { status: `Texture ${index + 1} is ${value === 'smooth' ? 'smoothed' : 'pixelated'}.` })}
        />
      </Field>
    </FieldGroup>
  );
}

/**
 * Everything about one texture layer, for the Details panel when its node is selected: a big
 * preview, what the image is, replace and export, and then how it is sampled — tiling,
 * smoothing, environment mapping, placement on the surface — with the sampler and texture
 * coordinate machinery folded into the layer's own **Advanced** disclosure.
 *
 * The whole panel is a drop target: an image dropped anywhere on it replaces the texture.
 */
export function TextureLayerDetails({ index, doc, textures, archivePath, archiveBytes, onChange, onImportTexture, onReplaceTexture, coordinates }: TextureLayerDetailsProps) {
  const sampler = doc.samplers[index];
  const texture = textures.find((entry) => entry.name === sampler.texture) ?? null;
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);

  const importFile = useCallback(
    async (file: File) => {
      setBusy(true);
      try {
        if (texture && onReplaceTexture) {
          await onReplaceTexture(texture.name, file);
          return;
        }
        const encoding = texture
          ? { format: texture.format, width: texture.width, height: texture.height, mipCount: texture.mipCount }
          : { format: Number(TEXTURE_FORMAT_OPTIONS[0].value), width: 256, height: 256, mipCount: 1 };
        const stored = await importImageAsTexture(file, encoding, textures);
        if (onImportTexture(stored, index)) {
          toast.showToast({ tone: 'success', title: `Imported ${stored.name}`, detail: importedTextureDetail(stored) });
        }
      } catch (error) {
        toast.showToast({ tone: 'error', title: 'Could not import that image', detail: error instanceof Error ? error.message : String(error) });
      } finally {
        setBusy(false);
      }
    },
    [index, onImportTexture, onReplaceTexture, texture, textures, toast],
  );

  return (
    <section
      className={dragOver ? 'detailsTexture isDragTarget' : 'detailsTexture'}
      aria-label={`Texture ${index + 1}`}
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
        void importFile(event.dataTransfer.files[0]);
      }}
    >
      <DetailsCategory name="Texture">
        <div className="detailsTexturePreview">
          <TexturePreview archivePath={archivePath} archiveBytes={archiveBytes} texture={texture} revision={0} size="large" />
          <span className="detailsTextureDropHint" aria-hidden="true">
            <Upload size={14} /> Drop an image to replace this texture
          </span>
        </div>

        <div className="detailsTextureIdentity">
          <Select
            label={`Texture ${index + 1} image`}
            value={sampler.texture}
            title={sampler.texture || 'None'}
            options={textureOptions(textures.map((entry) => entry.name), sampler.texture)}
            onChange={(value) => onChange(patchSampler(doc, index, { texture: value }), { status: `Texture ${index + 1} is now ${value}.` })}
          />
          <p className="detailsTextureFactsLine">{texture ? textureFacts(texture) : 'This texture is not in the archive.'}</p>
          <div className="detailsTextureButtons">
            <Button
              size="sm"
              icon={<Upload size={13} />}
              disabled={busy}
              disabledReason="Still encoding the last image."
              tooltip="Pick an image. It is stored at this texture's size and format."
              onClick={() => fileRef.current?.click()}
            >
              {busy ? 'Encoding…' : 'Replace…'}
            </Button>
            <Button
              size="sm"
              icon={<Download size={13} />}
              disabled={!texture || !archiveBytes}
              disabledReason="This texture is not in the archive."
              tooltip="Download this texture as a PNG"
              onClick={() => {
                if (!texture || !archiveBytes) return;
                void exportTextureAsPng(archiveBytes, texture).catch((error: unknown) =>
                  toast.showToast({ tone: 'error', title: 'Could not export the texture', detail: error instanceof Error ? error.message : String(error) }),
                );
              }}
            >
              Save PNG
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="materialFileInput"
              aria-label={`Import an image for texture ${index + 1}`}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) void importFile(file);
              }}
            />
          </div>
        </div>
      </DetailsCategory>

      {coordinates}

      <DetailsCategory name="Sampling">
        <TextureSamplingFields index={index} doc={doc} onChange={onChange} />
      </DetailsCategory>

      <TextureLayerAdvanced index={index} doc={doc} textures={textures} onChange={onChange} onImportTexture={onImportTexture} />

    </section>
  );
}

/**
 * One layer's hardware sampling (per-axis wrap, exact filters, mip bias, palette) and importing an
 * image at another size or format as a new texture, behind a remembered disclosure.
 */
export function TextureLayerAdvanced({
  index,
  doc,
  textures,
  onChange,
  onImportTexture,
  title = 'Advanced',
}: {
  index: number;
  doc: GxMaterialDoc;
  textures: VisualTextureInfo[];
  onChange: MaterialDocChange;
  onImportTexture: ImportLayer;
  title?: string;
}) {
  const sampler = doc.samplers[index];
  const texture = textures.find((entry) => entry.name === sampler?.texture) ?? null;
  const isPaletted = texture !== null && PALETTED_FORMATS.has(texture.format);
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [format, setFormat] = useState<number>(texture?.format ?? Number(TEXTURE_FORMAT_OPTIONS[0].value));
  const [size, setSize] = useState(texture ? Math.max(32, Math.min(1024, floorPowerOfTwo(Math.max(texture.width, texture.height)))) : 256);
  const [mipCount, setMipCount] = useState(texture?.mipCount ?? 1);
  const [busy, setBusy] = useState(false);

  const importFile = useCallback(
    async (file: File) => {
      setBusy(true);
      try {
        const stored = await importImageAsTexture(file, { format, width: size, height: size, mipCount }, textures);
        if (onImportTexture(stored, index)) {
          toast.showToast({ tone: 'success', title: `Imported ${stored.name}`, detail: importedTextureDetail(stored) });
        }
      } catch (error) {
        toast.showToast({ tone: 'error', title: 'Could not import that image', detail: error instanceof Error ? error.message : String(error) });
      } finally {
        setBusy(false);
      }
    },
    [format, index, mipCount, onImportTexture, size, textures, toast],
  );

  if (!sampler) return null;
  return (
  <AdvancedBlock
    storageKey={`layer.${index}`}
    title={title}
    hint="Per-axis wrapping, the exact filters, mip bias, and importing at another size or format"
  >
      <FieldGroup title="Sampler">
        <Field label="Palette" help="Only paletted formats (C4/C8/C14X2) use one.">
          <input
            className="materialTextInput"
            type="text"
            value={sampler.palette}
            aria-label={`Texture ${index + 1} palette`}
            placeholder="None"
            onChange={(event) => onChange(patchSampler(doc, index, { palette: event.currentTarget.value }), { transient: true })}
            onBlur={(event) => onChange(patchSampler(doc, index, { palette: event.currentTarget.value }), { status: `Texture ${index + 1} palette set.` })}
          />
        </Field>
        {/* The palette slot only means anything for a paletted texture, so it stays out of the way
            for the other 99% of layers. */}
        {isPaletted && (
          <Field label="Palette slot" hint="TLUT" help="Which of the hardware's palette slots this layer's palette is loaded into.">
            <NumberInput
              label={`Texture ${index + 1} palette slot`}
              value={sampler.tlutId ?? 0}
              min={0}
              max={15}
              integer
              step={1}
              onChange={(value) => onChange(patchSampler(doc, index, { tlutId: value }), { transient: true })}
              onCommit={(value) => onChange(patchSampler(doc, index, { tlutId: value }), { status: `Texture ${index + 1} palette slot ${value}.` })}
            />
          </Field>
        )}
        <Field label="Wrap across">
          <Select
            label={`Texture ${index + 1} wrap S`}
            value={String(sampler.wrapS)}
            options={WRAP_MODE_OPTIONS}
            onChange={(value) => onChange(patchSampler(doc, index, { wrapS: Number(value) as never }), { status: `Texture ${index + 1} wrap changed.` })}
          />
        </Field>
        <Field label="Wrap down">
          <Select
            label={`Texture ${index + 1} wrap T`}
            value={String(sampler.wrapT)}
            options={WRAP_MODE_OPTIONS}
            onChange={(value) => onChange(patchSampler(doc, index, { wrapT: Number(value) as never }), { status: `Texture ${index + 1} wrap changed.` })}
          />
        </Field>
        <Field label="Minifying">
          <Select
            label={`Texture ${index + 1} minification filter`}
            value={String(sampler.minFilter)}
            options={MIN_FILTER_OPTIONS}
            onChange={(value) => onChange(patchSampler(doc, index, { minFilter: Number(value) as never }), { status: `Texture ${index + 1} filter changed.` })}
          />
        </Field>
        <Field label="Magnifying">
          <Select
            label={`Texture ${index + 1} magnification filter`}
            value={String(sampler.magFilter)}
            options={MAG_FILTER_OPTIONS}
            onChange={(value) => onChange(patchSampler(doc, index, { magFilter: Number(value) as never }), { status: `Texture ${index + 1} filter changed.` })}
          />
        </Field>
        <Field label="Detail bias" hint="-4..4">
          <NumberInput
            label={`Texture ${index + 1} LOD bias`}
            value={sampler.lodBias}
            min={-4}
            max={3.99}
            step={0.05}
            precision={2}
            onChange={(value) => onChange(patchSampler(doc, index, { lodBias: value }), { transient: true })}
            onCommit={(value) => onChange(patchSampler(doc, index, { lodBias: value }), { status: `Texture ${index + 1} detail bias ${value.toFixed(2)}.` })}
          />
        </Field>
        <Field label="Sharpening">
          <Select
            label={`Texture ${index + 1} anisotropy`}
            value={String(sampler.maxAnisotropy)}
            options={ANISOTROPY_OPTIONS}
            onChange={(value) => onChange(patchSampler(doc, index, { maxAnisotropy: Number(value) as never }), { status: `Texture ${index + 1} sharpening changed.` })}
          />
        </Field>
        <Field label="Clamp bias">
          <Toggle
            label={sampler.biasClamp ? 'On' : 'Off'}
            checked={sampler.biasClamp}
            onChange={(checked) => onChange(patchSampler(doc, index, { biasClamp: checked }), { status: `Texture ${index + 1} bias clamp ${checked ? 'on' : 'off'}.` })}
          />
        </Field>
        <Field label="Edge mips">
          <Toggle
            label={sampler.edgeLod ? 'On' : 'Off'}
            checked={sampler.edgeLod}
            onChange={(checked) => onChange(patchSampler(doc, index, { edgeLod: checked }), { status: `Texture ${index + 1} edge mips ${checked ? 'on' : 'off'}.` })}
          />
        </Field>
      </FieldGroup>

      <FieldGroup title="Import encoding">
        <Field label="Format" help="How an imported PNG is packed into the archive. Applies to the next Replace.">
          <Select
            label={`Texture ${index + 1} import format`}
            size="sm"
            value={String(format)}
            options={TEXTURE_FORMAT_OPTIONS}
            onChange={(value) => setFormat(Number(value))}
          />
        </Field>
        <Field label="Size">
          <Select
            label={`Texture ${index + 1} import size`}
            size="sm"
            value={String(size)}
            options={[32, 64, 128, 256, 512, 1024].map((value) => ({ value: String(value), label: `${value} x ${value}` }))}
            onChange={(value) => setSize(Number(value))}
          />
        </Field>
        <Field label="Mip levels">
          <NumberInput
            label="Mip levels"
            value={mipCount}
            min={1}
            max={maxMipCount(size, size)}
            integer
            step={1}
            scrub={false}
            onChange={setMipCount}
          />
        </Field>
      </FieldGroup>
      <div className="detailsTextureButtons">
        <Button
          size="sm"
          icon={<Upload size={13} />}
          disabled={busy}
          disabledReason="Still encoding the last image."
          tooltip="Adds the image as a new texture with the settings above and puts it in this layer"
          onClick={() => fileRef.current?.click()}
        >
          {busy ? 'Encoding…' : 'Import as a new texture…'}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="materialFileInput"
          aria-label={`Import an image as a new texture for layer ${index + 1}`}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void importFile(file);
          }}
        />
      </div>
    </AdvancedBlock>
  );
}
