import type { NoclipBrresSummary } from '../../lib/noclipBrres';
import { getObjFlowResourceNames, type CommonResourceArchive } from '../../lib/objflow';
import type { TrackDocument } from '../../lib/track';

export interface ObjectModelSource {
  /** Resource file name, e.g. `kuribo.brres`. */
  name: string;
  data: Uint8Array;
  extraTextures?: Uint8Array;
  modelName?: string;
}

const trackFiles = new WeakMap<TrackDocument['archiveEntries'], Map<string, { path: string; data: Uint8Array }>>();

export function trackModels(track?: TrackDocument | null) {
  if (!track) return;
  const cached = trackFiles.get(track.archiveEntries);
  if (cached) return cached;
  const files = new Map<string, { path: string; data: Uint8Array }>();
  for (const { path, type, data } of track.archiveEntries) {
    if (type !== 'file' || !data || !/\.brres$/i.test(path)) continue;
    const key = (path.split('/').pop() ?? path).toLowerCase();
    if (!files.has(key)) files.set(key, { path, data });
  }
  trackFiles.set(track.archiveEntries, files);
  return files;
}

/** The track can replace a stock model with its own artwork under the same name. */
export function objectModelSources(
  objectId: number,
  common: CommonResourceArchive | null,
  summaries: Record<string, NoclipBrresSummary>,
  track?: TrackDocument | null,
): ObjectModelSource[] {
  const flow = common?.objFlow.byId.get(objectId);
  if (!flow) return [];
  const files = trackModels(track);
  const out: ObjectModelSource[] = [];
  for (const resource of getObjFlowResourceNames(flow)) {
    const key = resource.toLowerCase();
    if (!key.endsWith('.brres')) continue;
    const local = files?.get(key);
    const data = local?.data ?? common?.byBaseName.get(key)?.data;
    const summary = local ? track?.brresSummaries[local.path] : summaries[key];
    if (!data || summary?.models.length === 0) continue;
    // The tree samples kinoko_union from the bouncy mushrooms' archive.
    const extraTextures = key === 'kinokot1.brres'
      ? files?.get('kinoko.brres')?.data ?? common?.byBaseName.get('kinoko.brres')?.data
      : undefined;
    out.push({ name: resource, data, extraTextures });
  }
  return out;
}

export function samePreviewSources(a: readonly ObjectModelSource[], b: readonly ObjectModelSource[]): boolean {
  return a.length === b.length && a.every((source, i) =>
    source.data === b[i].data && source.extraTextures === b[i].extraTextures && source.modelName === b[i].modelName && source.name === b[i].name,
  );
}
