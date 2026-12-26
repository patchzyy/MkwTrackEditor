import { Download, Info, TriangleAlert, Upload, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { canEncodeTex0Format, maxMipCount } from '../../lib/tex0Codec';
import { Button } from '../components/Button';
import { Select } from '../components/Select';
import { NumberRow, ValueRow } from '../inspector/fields/rows';
import { InspectorHeader } from '../inspector/InspectorHeader';
import { AdvancedCategory, DetailsCategory, DetailsSheet, PropertyRow } from '../inspector/PropertySheet';
import { LazyTexture } from './TexturePreview';
import { listReplacementSizes, type BuildReplacementOptions } from './textureReplace';
import { formatByteSize, type VisualTextureInfo } from './visualArchive';

export interface TextureInspectorProps {
  archivePath: string;
  archiveBytes: Uint8Array | null;
  texture: VisualTextureInfo;
  textureRevision: number;
  /** Resolves with any notes about the replacement (resizes, reduced mips); rejects with a reason. */
  onReplace: (texture: VisualTextureInfo, file: File, options: BuildReplacementOptions) => Promise<string[]>;
  onExport: (texture: VisualTextureInfo) => Promise<void>;
  /** Back to whatever was selected before. */
  onClose: () => void;
}

/**
 * One texture: a big preview, its size and format, which materials use it, and the replace and
 * export buttons. A replacement is written straight into the archive bytes, so it is bounded by
 * the space the original texture reserved; the size picker says which sizes fit.
 */
export function TextureInspector({ archivePath, archiveBytes, texture, textureRevision, onReplace, onExport, onClose }: TextureInspectorProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [sizeIndex, setSizeIndex] = useState(0);
  const [mipCount, setMipCount] = useState(texture.mipCount);
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const sizes = useMemo(() => listReplacementSizes(texture), [texture]);
  const writable = canEncodeTex0Format(texture.format);

  // Reset the controls whenever the author picks a different texture.
  useEffect(() => {
    setSizeIndex(0);
    setMipCount(texture.mipCount);
    setNotes([]);
    setError(null);
  }, [texture.name, texture.mipCount]);

  const size = sizes[sizeIndex] ?? sizes[0];
  const mipLimit = size ? maxMipCount(size.width, size.height) : 1;

  async function handleFile(file: File | undefined) {
    if (!file || !size) return;
    setBusy(true);
    setError(null);
    setNotes([]);
    try {
      const resultNotes = await onReplace(texture, file, {
        width: size.width,
        height: size.height,
        mipCount: Math.min(mipCount, mipLimit),
      });
      setNotes(resultNotes);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  const users = texture.usedBy.map((user) => {
    const [modelName, materialName] = user.split('/');
    return { key: user, modelName, materialName: materialName ?? user };
  });

  const notesAndErrors = (
    <>
      {error && (
        <p className="detailsWarning" data-level="error">
          <TriangleAlert size={13} aria-hidden="true" />
          {error}
        </p>
      )}
      {notes.map((note) => (
        <p key={note} className="detailsWarning">
          <Info size={13} aria-hidden="true" />
          {note}
        </p>
      ))}
    </>
  );

  return (
    <DetailsSheet
      className="textureInspector"
      header={
        <InspectorHeader
          media={<LazyTexture archivePath={archivePath} archiveBytes={archiveBytes} texture={texture} revision={textureRevision} />}
          title={texture.name}
          typeName={`Texture · ${texture.width}×${texture.height}`}
          description={users.length === 0 ? 'An image no material in this file uses.' : `An image used by ${users.length === 1 ? 'one material' : `${users.length} materials`}.`}
          actions={[
            ...(writable ? [{ id: 'replace', label: 'Replace with an image file', icon: <Upload size={14} />, onClick: () => fileInputRef.current?.click(), disabled: busy }] : []),
            { id: 'export', label: 'Export as PNG', icon: <Download size={14} />, onClick: () => void onExport(texture), disabled: busy },
            { id: 'close', label: 'Close', icon: <X size={14} />, onClick: onClose },
          ]}
          sections={[]}
        />
      }
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        hidden
        aria-label={`Replace ${texture.name}`}
        disabled={busy}
        onChange={(event) => void handleFile(event.currentTarget.files?.[0])}
      />
      <DetailsCategory name="Texture">
        <div className="visualTexturePreview">
          <LazyTexture archivePath={archivePath} archiveBytes={archiveBytes} texture={texture} revision={textureRevision} size="large" />
        </div>
        {notesAndErrors}
        {writable ? (
          <>
            <PropertyRow label="Replace at" help="Larger sizes need more room than this texture reserved and cannot be picked.">
              <Select label="Replacement size" value={sizeIndex} disabled={busy} onChange={(value) => setSizeIndex(Number(value))} options={sizes.map((option, index) => ({ value: index, label: option.fits ? option.label : `${option.label} (does not fit)`, disabled: !option.fits }))} />
            </PropertyRow>
            <NumberRow label="Detail levels" help="Smaller copies the game switches to at a distance. More look smoother far away." value={Math.min(mipCount, mipLimit)} min={1} max={mipLimit} integer onChange={(value) => setMipCount(Math.max(1, Math.min(mipLimit, Math.round(value) || 1)))} />
            <PropertyRow label="" wide>
              <div className="propActions">
                <Button size="sm" variant="primary" icon={<Upload size={13} />} disabled={busy} onClick={() => fileInputRef.current?.click()}>
                  {busy ? 'Working…' : 'Replace image'}
                </Button>
              </div>
            </PropertyRow>
          </>
        ) : (
          <ValueRow label="Replace" help="This format can be viewed and exported but not replaced yet.">
            Not for {texture.formatLabel}
          </ValueRow>
        )}
      </DetailsCategory>

      <DetailsCategory name="Used by" badge={users.length || undefined}>
        {users.length === 0 ? (
          <ValueRow label="Materials">None</ValueRow>
        ) : (
          users.map((user) => (
            <ValueRow key={user.key} label={user.materialName}>
              {user.modelName}
            </ValueRow>
          ))
        )}
      </DetailsCategory>

      <AdvancedCategory>
        <ValueRow label="Format">{texture.formatLabel}</ValueRow>
        <ValueRow label="Size in file">{formatByteSize(texture.byteLength)}</ValueRow>
        <ValueRow label="Room for a replacement">{formatByteSize(texture.dataCapacity)}</ValueRow>
        <ValueRow label="Detail levels">{String(texture.mipCount)}</ValueRow>
      </AdvancedCategory>
    </DetailsSheet>
  );
}
