import { useEffect, useState } from 'react';
import { getBrresThumbnail, modelNameFromResourcePath } from '../../lib/thumbnail';
import { samePreviewSources, type ObjectModelSource } from './objectPreview';
import { useSeen } from './useSeen';

/** Match the rendered image to the actual bytes, even when an edit keeps the tile id. */
export function useModelPreview(sources: readonly ObjectModelSource[]) {
  const [ref, seen] = useSeen<HTMLDivElement>();
  const [result, setResult] = useState<{ sources: readonly ObjectModelSource[]; url: string | null }>();
  const url = sources.length === 0 ? null : result && samePreviewSources(sources, result.sources) ? result.url : undefined;
  useEffect(() => {
    if (!seen || url !== undefined) return;
    let cancelled = false;
    void (async () => {
      for (const source of sources) {
        const next = await getBrresThumbnail(source.data, {
          urgent: true,
          modelNames: source.modelName ? [source.modelName] : undefined,
          preferModelName: source.modelName ?? modelNameFromResourcePath(source.name),
          extraTextureArchives: source.extraTextures ? [source.extraTextures] : undefined,
        });
        if (cancelled) return;
        if (next) {
          setResult({ sources, url: next });
          return;
        }
      }
      setResult({ sources, url: null });
    })();
    return () => {
      cancelled = true;
    };
  }, [seen, sources, url]);
  return [ref, url] as const;
}
