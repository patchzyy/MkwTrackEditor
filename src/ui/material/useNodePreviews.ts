// Per-node preview swatches for the graph cards: each node's output rendered on a small square by
// the real compiler and Area 1's 8-bit TEV (`renderNodePreview`). Computed off the critical path —
// debounced after the last edit, a few nodes per animation frame — and only while previews are on.

import { useEffect, useRef, useState } from 'react';
import type { GxMaterialDoc, PreviewImage, ShaderGraph } from '../../lib/gxMaterial';
import { decodeTextureImage } from '../../lib/noclipBrres';
import type { VisualTextureInfo } from '../visual/visualArchive';
import { loadMaterialLibrary } from './materialLibrary';

/** Side of a swatch in pixels; the card shows it at 18px and 4x larger on hover. */
export const PREVIEW_SIZE = 24;
const DEBOUNCE_MS = 250;
const NODES_PER_FRAME = 4;

/** Decoded layer images by archive bytes and texture name, so an edit does not decode again. */
const imageCache = new WeakMap<Uint8Array, Map<string, Promise<PreviewImage | null>>>();

export function decodedImage(archiveBytes: Uint8Array, texture: VisualTextureInfo, palette: string): Promise<PreviewImage | null> {
  let byName = imageCache.get(archiveBytes);
  if (!byName) {
    byName = new Map();
    imageCache.set(archiveBytes, byName);
  }
  const key = `${texture.name}\0${palette}`;
  let pending = byName.get(key);
  if (!pending) {
    pending = texture.dataOffset < 0
      ? Promise.resolve(null)
      : decodeTextureImage({ ...texture, palette, archiveBytes, data: archiveBytes.subarray(texture.dataOffset, texture.dataOffset + texture.dataCapacity) }, 0)
          .then((image) => (image ? { width: image.width, height: image.height, pixels: image.pixels } : null))
          .catch(() => null);
    byName.set(key, pending);
  }
  return pending;
}

function toDataUrl(image: PreviewImage): string | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.putImageData(new ImageData(new Uint8ClampedArray(image.pixels), image.width, image.height), 0, 0);
  return canvas.toDataURL();
}

/** Swatch data URLs by node id. Empty while `enabled` is off. */
export function useNodePreviews(
  enabled: boolean,
  graph: ShaderGraph,
  doc: GxMaterialDoc | null,
  textures: readonly VisualTextureInfo[],
  archiveBytes: Uint8Array | null,
): ReadonlyMap<string, string> {
  const [previews, setPreviews] = useState<ReadonlyMap<string, string>>(new Map());
  const runRef = useRef(0);

  useEffect(() => {
    if (!enabled || !doc) {
      setPreviews((current) => (current.size === 0 ? current : new Map()));
      return;
    }
    const run = ++runRef.current;
    const timer = window.setTimeout(async () => {
      const library = await loadMaterialLibrary();
      if (run !== runRef.current) return;
      const images = new Map<number, PreviewImage | null>();
      await Promise.all(doc.samplers.map(async (layer, index) => {
        const info = textures.find((entry) => entry.name === layer.texture);
        images.set(index, info && archiveBytes ? await decodedImage(archiveBytes, info, layer.palette) : null);
      }));
      if (run !== runRef.current) return;
      const ids = graph.nodes.filter((node) => node.type !== 'output' && node.type !== 'comment').map((node) => node.id);
      const next = new Map<string, string>();
      let index = 0;
      const step = () => {
        if (run !== runRef.current) return;
        for (let count = 0; count < NODES_PER_FRAME && index < ids.length; count++, index++) {
          try {
            const image = library.renderNodePreview(graph, doc, ids[index], { size: PREVIEW_SIZE, texture: (sampler) => images.get(sampler) ?? null });
            const url = image ? toDataUrl(image) : null;
            if (url) next.set(ids[index], url);
          } catch {
            // A node that cannot be previewed simply has no swatch.
          }
        }
        if (index < ids.length) window.requestAnimationFrame(step);
        else setPreviews(next);
      };
      step();
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [archiveBytes, doc, enabled, graph, textures]);

  return previews;
}
