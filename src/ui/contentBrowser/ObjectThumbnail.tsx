import { useMemo } from 'react';
import type { NoclipBrresSummary } from '../../lib/noclipBrres';
import type { CommonResourceArchive } from '../../lib/objflow';
import type { TrackDocument } from '../../lib/track';
import { Skeleton } from '../components/EmptyState';
import { getObjectInfo } from '../objects/objectInfo';
import { objectIcon } from './assetIcons';
import { objectModelSources } from './objectPreview';
import { useModelPreview } from './useModelPreview';
import './contentBrowser.css';

export interface ObjectThumbnailProps {
  objectId: number;
  common: CommonResourceArchive | null;
  /** Skip archives already known to contain no model. */
  summaries?: Record<string, NoclipBrresSummary>;
  /** Use the track's own version of the model when it has one. */
  track?: TrackDocument | null;
  /** Edge length in pixels; leave it out to fill the parent's width as a square. */
  size?: number;
  className?: string;
}

const NO_SUMMARIES: Record<string, NoclipBrresSummary> = {};

/**
 * The picture for one object id: its model rendered with the game's own renderer, or a clear
 * category icon when the object has no model (effects, sound, triggers, lens flare). The render
 * starts when the picture scrolls into view and is shared with every other place that shows
 * the same model.
 *
 * Usage: `<ObjectThumbnail objectId={0x191} common={commonArchive} size={48} />`.
 */
export function ObjectThumbnail({ objectId, common, summaries = NO_SUMMARIES, track, size, className }: ObjectThumbnailProps) {
  const info = getObjectInfo(objectId);
  const sources = useMemo(() => objectModelSources(objectId, common, summaries, track), [objectId, common, summaries, track]);
  const [ref, url] = useModelPreview(sources);
  const state = url ? 'image' : url === null ? 'icon' : 'pending';
  const Icon = objectIcon(objectId, info.category);
  const style = size ? { width: size, height: size } : undefined;
  return (
    <div
      ref={ref}
      className={['cbThumb', size ? 'cbThumbFixed' : '', className ?? ''].filter(Boolean).join(' ')}
      style={style}
      data-state={state}
      role="img"
      aria-label={info.name}
      title={size ? info.name : undefined}
    >
      {url && <img src={url} alt="" decoding="async" draggable={false} />}
      {state === 'pending' && <Skeleton className="cbThumbSkeleton" />}
      {state === 'icon' && <Icon className="cbThumbIcon" aria-hidden="true" strokeWidth={1.5} />}
    </div>
  );
}
