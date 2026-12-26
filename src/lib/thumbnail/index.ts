/**
 * Async BRRES thumbnail service.
 *
 * `getBrresThumbnail()` renders a model with noclip's real GX renderer, one render per
 * animation frame, and memoises the PNG data URL in an LRU keyed on the BRRES bytes so the
 * same shared model is never drawn twice.
 */

import {
  hashBytes,
  InFlightMap,
  LruCache,
  SerialTaskQueue,
} from './cache';
import { backgroundKey, readThemeThumbnailBackground } from './themeBackground';
import type { ThumbnailRenderOptions, ThumbnailRenderResult } from './webglThumbnailRenderer';

export { parseCssColor, readThemeThumbnailBackground, THUMBNAIL_BACKGROUND_TOKEN } from './themeBackground';
export { computeStudioFraming, isUsableBounds, makeEmptyBounds, expandBoundsByPoint, boundsCenter, boundsRadius } from './framing';
export type { Bounds3, StudioFraming, StudioFramingOptions } from './framing';
export { hashBytes, LruCache, SerialTaskQueue, InFlightMap, immediateSchedule } from './cache';
export { selectThumbnailModelNames, isAuxiliaryModelName, modelNameFromResourcePath } from './modelSelection';
export type { ThumbnailRenderOptions, ThumbnailRenderResult } from './webglThumbnailRenderer';

export interface BrresThumbnailOptions extends ThumbnailRenderOptions {
  /**
   * Extra token folded into the cache key. Use it when the same BRRES bytes should produce
   * different images (for example a different set of extra texture archives).
   */
  variantKey?: string;
  /** Render ahead of background work because a picture on screen is waiting. Not part of the key. */
  urgent?: boolean;
}

const THUMBNAIL_CACHE_CAPACITY = 512;

const cache = new LruCache<string, string | null>(THUMBNAIL_CACHE_CAPACITY);
const inFlight = new InFlightMap<string, string | null>();
const byteHashes = new WeakMap<Uint8Array, string>();

const queue = new SerialTaskQueue();
let rendererModule: Promise<typeof import('./webglThumbnailRenderer')> | null = null;
let rendererBroken = false;

function hashOf(data: Uint8Array): string {
  const existing = byteHashes.get(data);
  if (existing !== undefined) return existing;
  const hash = hashBytes(data);
  byteHashes.set(data, hash);
  return hash;
}

export function buildBrresThumbnailKey(data: Uint8Array, options: BrresThumbnailOptions = {}): string {
  const extras = (options.extraTextureArchives ?? []).map(hashOf);
  return JSON.stringify([
    hashOf(data),
    options.size,
    options.supersample,
    options.modelNames,
    options.preferModelName,
    options.variantKey,
    options.yaw,
    options.pitch,
    options.fovY,
    options.fill,
    backgroundKey(options.background),
    extras,
  ]);
}

/** Without an explicit background a render is cleared to the theme's thumbnail well colour. */
function withThemeBackground(options: BrresThumbnailOptions): BrresThumbnailOptions {
  if (options.background) return options;
  const background = readThemeThumbnailBackground();
  return background ? { ...options, background } : options;
}

/** Returns an already-rendered thumbnail without scheduling any work. */
export function peekBrresThumbnail(data: Uint8Array, options: BrresThumbnailOptions = {}): string | null | undefined {
  return cache.get(buildBrresThumbnailKey(data, withThemeBackground(options)));
}

/**
 * Render (or return a cached) thumbnail for a BRRES archive.
 *
 * Resolves to `null` when WebGL2 is unavailable or the archive contains nothing drawable;
 * callers should fall back to their own preview in that case.
 */
export async function getBrresThumbnail(data: Uint8Array, requested: BrresThumbnailOptions = {}): Promise<string | null> {
  if (rendererBroken) return null;
  const options = withThemeBackground(requested);
  const key = buildBrresThumbnailKey(data, options);
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  return inFlight.run(key, async () => {
    const renderer = await loadRenderer();
    if (renderer === null) return null;
    const result = await queue.enqueue<ThumbnailRenderResult | null>(async () => {
      try {
        return await renderer.renderBrresThumbnail(data, options);
      } catch (error) {
        reportRenderFailure(error);
        return null;
      }
    }, options.urgent === true);
    const dataUrl = result?.dataUrl ?? null;
    cache.set(key, dataUrl);
    return dataUrl;
  });
}

async function loadRenderer(): Promise<typeof import('./webglThumbnailRenderer') | null> {
  if (rendererBroken) return null;
  if (typeof document === 'undefined') {
    rendererBroken = true;
    return null;
  }
  if (rendererModule === null) rendererModule = import('./webglThumbnailRenderer');
  try {
    const module = await rendererModule;
    if (!module.isThumbnailRendererAvailable()) {
      rendererBroken = true;
      return null;
    }
    return module;
  } catch (error) {
    rendererBroken = true;
    reportRenderFailure(error);
    return null;
  }
}

let reportedFailure = false;
function reportRenderFailure(error: unknown): void {
  if (reportedFailure) return;
  reportedFailure = true;
  console.warn('[thumbnails] falling back to the software preview:', error);
}
