import { useMemo } from 'react';
import type { NoclipBrresSummary } from '../../lib/noclipBrres';
import type { CommonResourceArchive } from '../../lib/objflow';
import type { TrackDocument } from '../../lib/track';
import { Skeleton } from '../components/EmptyState';
import { useTexturePreview } from '../visual/TexturePreview';
import type { VisualTextureInfo } from '../visual/visualArchive';
import { ASSET_TYPE_ICONS, markerIcon } from './assetIcons';
import { chosenObjectId, type BrowserEntry } from './browserEntries';
import { ObjectThumbnail } from './ObjectThumbnail';
import type { TrackArchive } from './useTrackArchives';
import { useModelPreview } from './useModelPreview';
import { useSeen } from './useSeen';

function IconThumb({ Icon }: { Icon: React.ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean }> }) {
  return (
    <div className="cbThumb" data-state="icon">
      <Icon className="cbThumbIcon" aria-hidden strokeWidth={1.5} />
    </div>
  );
}

function ModelThumb({ archive, modelName }: { archive: TrackArchive | undefined; modelName: string }) {
  const sources = useMemo(() => archive ? [{
    name: archive.info.path,
    data: archive.bytes,
    modelName: archive.info.models.length === 1 ? undefined : modelName,
  }] : [], [archive, modelName]);
  const [ref, url] = useModelPreview(sources);
  return (
    <div ref={ref} className="cbThumb" data-state={url ? 'image' : url === null ? 'icon' : 'pending'}>
      {url && <img src={url} alt="" decoding="async" draggable={false} />}
      {url === undefined && <Skeleton className="cbThumbSkeleton" />}
      {url === null && <ASSET_TYPE_ICONS.model className="cbThumbIcon" aria-hidden strokeWidth={1.5} />}
    </div>
  );
}

function TextureThumb({ archive, texture, variant }: { archive: TrackArchive | undefined; texture: VisualTextureInfo | null; variant: 'texture' | 'material' }) {
  const [ref, seen] = useSeen<HTMLDivElement>();
  const url = useTexturePreview(archive?.info.path ?? '', seen ? (archive?.bytes ?? null) : null, seen ? texture : null, 0);
  const Icon = ASSET_TYPE_ICONS[variant];
  return (
    <div ref={ref} className={`cbThumb cbThumbChecker${variant === 'material' ? ' cbThumbMaterial' : ''}`} data-state={url ? 'image' : !seen && texture ? 'pending' : 'icon'}>
      {url && <img src={url} alt="" decoding="async" draggable={false} />}
      {!url && (seen || !texture) && <Icon className="cbThumbIcon" aria-hidden strokeWidth={1.5} />}
    </div>
  );
}

/** The picture of one tile; every kind of asset gets a real picture or a clear type icon. */
export function EntryThumbnail({
  entry,
  chosenVariants,
  common,
  summaries,
  track,
  archives,
}: {
  entry: BrowserEntry;
  chosenVariants: ReadonlyMap<string, number>;
  common: CommonResourceArchive | null;
  summaries: Record<string, NoclipBrresSummary>;
  track: TrackDocument | null;
  archives: ReadonlyMap<string, TrackArchive>;
}) {
  switch (entry.kind) {
    case 'object':
      return <ObjectThumbnail objectId={chosenObjectId(entry, chosenVariants)} common={common} summaries={summaries} track={track} />;
    case 'marker':
      return <IconThumb Icon={markerIcon(entry.section)} />;
    case 'library':
      return entry.asset.thumbnail ? (
        <div className="cbThumb" data-state="image">
          <img src={entry.asset.thumbnail} alt="" decoding="async" draggable={false} />
        </div>
      ) : (
        <IconThumb Icon={ASSET_TYPE_ICONS.library} />
      );
    case 'model':
      return <ModelThumb archive={archives.get(entry.archivePath)} modelName={entry.modelName} />;
    case 'material': {
      const archive = archives.get(entry.archivePath);
      const texture = entry.textures[0] ? (archive?.info.textures.find((candidate) => candidate.name === entry.textures[0]) ?? null) : null;
      return <TextureThumb archive={archive} texture={texture} variant="material" />;
    }
    case 'texture':
      return <TextureThumb archive={archives.get(entry.archivePath)} texture={entry.texture} variant="texture" />;
  }
}
