import { COURSE_MODEL_PATH, findTrackArchiveEntry, remapDrawOpIndices, replaceArchiveFile, type TrackDocument } from '../../lib/track';
import { parseNoclipBrresSummary } from '../../lib/noclipBrres';
import { importSources, prepareStudioImport } from '../studio/studioGeometry';
import { openStudioDocument } from '../studio/studioDocument';
import type { importCollision } from '../../lib/importCollision/fromModel';

export const modelFiles = '.glb,.gltf,.obj,.fbx,.mtl,.bin,.png,.jpg,.jpeg,.webp,.tga,.bmp';
export const isPortFile = (file: File) => /\.(glb|gltf|obj|fbx)$/i.test(file.name);
export type PortMode = 'library' | 'place' | 'replace' | 'merge' | 'studio';
export interface PortRequest {
  files: File[];
  mode: PortMode;
}

export interface ModelPort {
  mode: PortMode;
  name: string;
  bytes: Uint8Array;
  collision?: ReturnType<typeof importCollision>;
}

export async function applyCoursePort(track: TrackDocument, port: ModelPort): Promise<TrackDocument> {
  const current = findTrackArchiveEntry(track, COURSE_MODEL_PATH);
  const path = current?.path ?? COURSE_MODEL_PATH;
  let next = track;
  let bytes = port.bytes;
  if (port.mode === 'merge') {
    if (!current?.data) throw new Error('No track model to merge into. Choose Replace track model.');
    if (port.collision && findTrackArchiveEntry(track, 'course.kcl') && !track.kcl?.triangles.length)
      throw new Error('Cannot read the existing collision. Turn off Add to collision to keep the original file.');
    const models = importSources(openStudioDocument('course_model.brres', current.data));
    const target = models.find(m => m.modelName === 'course') ?? models[0];
    const source = importSources(openStudioDocument(port.name, bytes))[0];
    if (!target || !source) throw new Error('Both files need a model with geometry.');
    const merged = prepareStudioImport(target, source);
    if (merged.warnings.length) throw new Error(merged.warnings.join(' '));
    bytes = merged.edit.bytes;
    const remap = merged.edit.remap;
    if (remap) next = remapDrawOpIndices(next, path, remap.modelName, remap.indexMap);
  } else if (port.mode === 'replace') {
    // old draw indices and material links belong to the previous model
    next = { ...track, meshEdits: [], importedMeshes: [], meshImportSources: {} };
  } else throw new Error('Select a track import mode.');

  const summary = await parseNoclipBrresSummary(bytes, { thumbnail: false });
  if (summary.error) throw new Error(summary.error);
  if (port.mode === 'replace' && current) {
    next = { ...next, archiveEntries: next.archiveEntries.map(entry => entry === current ? { ...entry, data: bytes } : entry) };
  } else next = replaceArchiveFile(next, path, bytes);
  if (port.collision) {
    const kclPath = findTrackArchiveEntry(track, 'course.kcl')?.path ?? path.replace(/course_model\.brres$/i, 'course.kcl');
    next = { ...replaceArchiveFile(next, kclPath, port.collision.bytes), kcl: port.collision.kcl };
  }
  return {
    ...next,
    brresFiles: current ? next.brresFiles : [...next.brresFiles, path],
    brresSummaries: { ...next.brresSummaries, [path]: summary },
    warnings: next.warnings.filter(w =>
      !w.startsWith('The model file ' + path.split('/').pop() + ' could not be read') &&
      (!port.collision || (!w.includes('(course.kcl)') && !track.kcl?.warnings.includes(w)))),
  };
}
