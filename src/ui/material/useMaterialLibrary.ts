import { useEffect, useState } from 'react';
import { loadedMaterialLibrary, loadMaterialLibrary, type GxMaterialLibrary } from './materialLibrary';

/**
 * The material library once it has arrived; null for the first render after a cold start. By the
 * time a material is on screen the host has loaded it already, so this is normally immediate.
 */
export function useMaterialLibrary(): GxMaterialLibrary | null {
  const [library, setLibrary] = useState<GxMaterialLibrary | null>(loadedMaterialLibrary);
  useEffect(() => {
    if (library) return;
    let cancelled = false;
    void loadMaterialLibrary().then((next) => {
      if (!cancelled) setLibrary(next);
    });
    return () => {
      cancelled = true;
    };
  }, [library]);
  return library;
}
