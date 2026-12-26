import { useEffect, useMemo, useState } from 'react';
import type { TrackDocument } from '../../lib/track';
import { findArchiveBytes, listVisualArchivePaths, readVisualArchive, type VisualArchiveInfo } from '../visual/visualArchive';

export interface TrackArchive {
  info: VisualArchiveInfo;
  bytes: Uint8Array;
}

// Keyed on the archive bytes, so an edited archive (new bytes) is parsed again and every other
// archive of the track keeps its parse.
const parseCache = new WeakMap<Uint8Array, { path: string; info: Promise<VisualArchiveInfo> }>();

function parseCached(path: string, bytes: Uint8Array): Promise<VisualArchiveInfo> {
  const cached = parseCache.get(bytes);
  if (cached?.path === path) return cached.info;
  const info = readVisualArchive(path, bytes);
  parseCache.set(bytes, { path, info });
  return info;
}

/**
 * Every `.brres` of the track with its models, materials and textures, for the "This track"
 * folders. Index one archive at a time during idle periods, or immediately on demand.
 */
export function useTrackArchives(track: TrackDocument | null, requested: boolean): { archives: TrackArchive[]; loading: boolean } {
  const [parsed, setParsed] = useState<TrackArchive[]>([]);
  const files = useMemo(() => {
    const result = new Map<string, Uint8Array>();
    for (const path of listVisualArchivePaths(track)) {
      const bytes = findArchiveBytes(track, path);
      if (bytes) result.set(path, bytes);
    }
    return result;
  }, [track?.archiveEntries]);
  // Keep the unchanged tiles mounted during an edit, without ever showing another track's data.
  const archives = useMemo(() => {
    const current = parsed.filter(({ info, bytes }) => files.get(info.path) === bytes);
    return current.length === parsed.length ? parsed : current;
  }, [files, parsed]);

  useEffect(() => {
    if (archives !== parsed) {
      setParsed(archives);
      return;
    }
    if (archives.length === files.size) return;
    let cancelled = false;
    const byPath = new Map(archives.map((archive) => [archive.info.path, archive]));
    const next = [...files].find(([path]) => !byPath.has(path));
    if (!next) return;
    const [path, bytes] = next;
    const read = () => {
      void parseCached(path, bytes).then((info) => {
        if (cancelled) return;
        byPath.set(path, { info, bytes });
        setParsed([...files.keys()].flatMap((key) => byPath.get(key) ?? []));
      });
    };
    let cancel: (() => void) | undefined;
    if (requested) read();
    else if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(read, { timeout: 500 });
      cancel = () => window.cancelIdleCallback(handle);
    } else {
      const handle = window.setTimeout(read, 80);
      cancel = () => window.clearTimeout(handle);
    }
    return () => {
      cancelled = true;
      cancel?.();
    };
  }, [files, requested, parsed, archives]);

  return { archives, loading: archives.length < files.size };
}
