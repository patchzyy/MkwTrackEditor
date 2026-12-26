import { ChevronDown, ChevronRight, Download, Layers, Upload } from 'lucide-react';
import { useMemo, useRef, useState, type DragEvent as ReactDragEvent } from 'react';
import type { GxMaterialRef } from '../../lib/gxMaterial';
import { Button, Select } from '../components';
import { listReplacementSizes } from '../visual/textureReplace';
import { StudioTextureThumb, type StudioTextureSources } from './StudioTextureThumb';
import { formatTextureSize, isImageFile } from './studioTextures';
import type { StudioTextureRef } from './useStudioSession';

/**
 * Details for a texture picked in the Textures tab: a big preview, what it is, which materials
 * use it, and Replace / Save PNG. Replace keeps the texture's size and format by default, so the
 * file stays the same shape the game expects; a smaller size lives under Advanced.
 */
export function StudioTextureDetails({
  texture,
  label,
  sources,
  usedBy,
  labelForMaterial,
  onSelectMaterial,
  onReplace,
  onSave,
}: {
  texture: StudioTextureRef;
  label: string;
  sources: StudioTextureSources;
  usedBy: GxMaterialRef[];
  labelForMaterial: (ref: GxMaterialRef) => string;
  onSelectMaterial: (ref: GxMaterialRef) => void;
  onReplace: (file: File, size?: { width: number; height: number }) => void;
  onSave: () => void;
}) {
  const info = sources.get(texture.archivePath)?.textures.get(texture.name) ?? null;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [dropping, setDropping] = useState(false);
  const sizes = useMemo(() => (info ? listReplacementSizes(info).filter((size) => size.fits) : []), [info]);
  const [sizeKey, setSizeKey] = useState('');
  const chosen = sizes.find((size) => `${size.width}x${size.height}` === sizeKey) ?? sizes[0];

  const onDrop = (event: ReactDragEvent<HTMLElement>) => {
    setDropping(false);
    const file = Array.from(event.dataTransfer?.files ?? []).find(isImageFile);
    if (!file) return;
    event.preventDefault();
    event.stopPropagation();
    onReplace(file, chosen && sizeKey ? { width: chosen.width, height: chosen.height } : undefined);
  };

  return (
    <div className="studioTextureDetails">
      <header className="studioDetailsHeader">
        <StudioTextureThumb sources={sources} archivePath={texture.archivePath} textureName={texture.name} className="studioDetailsHeaderThumb" />
        <div className="studioDetailsHeaderText">
          <strong title={texture.name}>{label}</strong>
          <span>{info ? `Texture · ${formatTextureSize(info)} · ${info.formatLabel}` : 'Texture'}</span>
        </div>
      </header>

      <div
        className={`studioTexturePreview${dropping ? ' is-dropTarget' : ''}`}
        onDragOver={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setDropping(true);
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={onDrop}
      >
        <StudioTextureThumb sources={sources} archivePath={texture.archivePath} textureName={texture.name} className="studioTexturePreviewImage" alt={`${label} preview`} />
      </div>

      <div className="studioDetailsActions">
        <Button variant="primary" size="sm" icon={<Upload size={14} />} onClick={() => inputRef.current?.click()} tooltip="Pick a PNG or JPG; it is fitted to this texture's size and format">
          Replace
        </Button>
        <Button size="sm" icon={<Download size={14} />} onClick={onSave}>
          Save PNG
        </Button>
      </div>

      <section className="studioDetailsSection">
        <h3 className="studioSectionTitle">Used by</h3>
        {usedBy.length === 0 ? (
          <p className="studioEmpty">No material uses this texture.</p>
        ) : (
          <ul className="studioUsedBy">
            {usedBy.map((ref) => (
              <li key={`${ref.modelName}/${ref.materialName}`}>
                <button type="button" className="studioLink" title={ref.materialName} onClick={() => onSelectMaterial(ref)}>
                  <Layers size={12} aria-hidden="true" />
                  {labelForMaterial(ref)}
                  <span className="studioRowDetail">{ref.modelName}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {info && (
        <section className="studioDetailsSection">
          <button type="button" className="studioDisclosure" aria-expanded={advancedOpen} onClick={() => setAdvancedOpen((value) => !value)}>
            {advancedOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            Advanced
          </button>
          {advancedOpen && (
            <dl className="studioFacts">
              <dt>Format</dt>
              <dd>{info.formatLabel}</dd>
              <dt>Size</dt>
              <dd>{formatTextureSize(info)}</dd>
              <dt>Mip levels</dt>
              <dd>{info.mipCount}</dd>
              <dt>Replace at</dt>
              <dd>
                <Select
                  label="Size a replacement is encoded at"
                  size="sm"
                  value={sizeKey || `${info.width}x${info.height}`}
                  options={sizes.map((size) => ({ value: `${size.width}x${size.height}`, label: size.label }))}
                  onChange={setSizeKey}
                />
              </dd>
            </dl>
          )}
        </section>
      )}

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="studioFileInput"
        aria-label="Pick a replacement image"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) onReplace(file, chosen && sizeKey ? { width: chosen.width, height: chosen.height } : undefined);
        }}
      />
    </div>
  );
}
