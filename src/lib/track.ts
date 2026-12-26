import { carryArchiveMetadata } from './archiveMetadata';
import { buildU8, parseU8, parseU8WithLayout, type U8Entry, type U8Layout } from './u8';
import { decodeYaz0, encodeYaz0, isYaz0 } from './yaz0';
import { GRAVITY_AREA_TYPE } from './gravityField';
import { conditionIssues } from './rrConditions';
import { parseKmp, type KmpCheckpointLayout, type KmpDocument, type KmpEntity } from './kmp';
import { readKmpFile, type KmpFile } from './kmpFile';
import { validateKmpFile, validateTrackFiles, type ObjectResourceLookup, type TrackIssue } from './kmpValidation';
import { parseKcl, type KclMesh } from './kcl';
import { createKclFloorProbe } from './routeMotion/floor';
import { pressLanding } from './routeMotion/press';
import { parseNoclipBrresSummary, type NoclipBrresSummary } from './noclipBrres';
import { readingFraction, type TrackLoadProgressListener } from './trackLoadProgress';
import { getObjFlowResourceNames, type CommonResourceArchive } from './objflow';
import { bakeCourseModel, normalizeArchivePath, type BakeWarning } from './brres/bakeCourseModel';
import { setDrawOpMaterialDetailed } from './materialSlots';
import type { EditorMeshTarget, ImportedMesh, MeshEdit } from './brresEditor';

export type { TrackIssue } from './kmpValidation';

export interface TrackDocument {
  fileName: string;
  sourceId?: string;
  compressed: boolean;
  archiveEntries: U8Entry[];
  /** Layout of the source archive, so untouched files repack byte-for-byte. */
  archiveLayout?: U8Layout;
  kmp?: KmpDocument;
  /** Fully structured, losslessly round-trippable view of `course.kmp`. */
  kmpFile?: KmpFile;
  kcl?: KclMesh;
  brresFiles: string[];
  brresSummaries: Record<string, NoclipBrresSummary>;
  warnings: string[];
  /** Model-mode mesh edits, baked into `course_model.brres` on export. */
  meshEdits?: MeshEdit[];
  /** Objects placed as course geometry in Model mode, merged into the course model on export. */
  importedMeshes?: ImportedMesh[];
  /**
   * BRRES bytes for each `ImportedMesh.sourcePath`. Held on the document so exporting stays
   * synchronous and does not have to reach back into the content browser.
   */
  meshImportSources?: Record<string, Uint8Array>;
  /**
   * The CKPT layout from before 3D checkpoints were turned on, so turning them off puts the
   * original flag and bytes back (see setKmpCheckpoints3D). Kept on the document so undo/redo
   * pairs it with the KMP bytes it belongs to.
   */
  checkpointLayoutBefore3D?: KmpCheckpointLayout;
}

/** Where in the archive the geometry the Model mode edits lives. */
export const COURSE_MODEL_PATH = './course_model.brres';

export interface LoadTrackOptions {
  brresSummaryLimit?: number;
  /**
   * Called at every stage boundary with a label and a 0..1 fraction of the *reading* phase
   * (see `trackLoadProgress.ts`). The worker forwards these to the UI so the bar is driven by
   * what actually happened rather than by an animation.
   */
  onProgress?: TrackLoadProgressListener;
  /**
   * Render a preview image for each model archive. Off in the worker, which has no DOM and no
   * WebGL; the main thread fills the previews in afterwards, once the track is already open.
   */
  modelPreviews?: boolean;
}

export async function loadTrackBytes(raw: Uint8Array, fileName: string, options: LoadTrackOptions = {}): Promise<TrackDocument> {
  const report = options.onProgress;
  report?.({ stage: 'decompressing', label: 'Unpacking the track archive', fraction: readingFraction(0.02) });
  const compressed = isYaz0(raw);
  const archiveBytes = decodeYaz0(raw);
  report?.({ stage: 'archive', label: 'Reading the archive contents', fraction: readingFraction(0.3) });
  const { entries: archiveEntries, layout: archiveLayout } = parseU8WithLayout(archiveBytes);
  const warnings: string[] = [];
  const courseKmp = findFile(archiveEntries, 'course.kmp');
  const courseKcl = findFile(archiveEntries, 'course.kcl');
  const brresFiles = archiveEntries.filter((entry) => entry.type === 'file' && entry.path.toLowerCase().endsWith('.brres')).map((entry) => entry.path);
  const brresSummaries: Record<string, NoclipBrresSummary> = {};
  const brresSummaryLimit = options.brresSummaryLimit ?? 24;

  let kmp: KmpDocument | undefined;
  let kmpFile: KmpFile | undefined;
  let kcl: KclMesh | undefined;
  report?.({ stage: 'layout', label: 'Reading the track layout', fraction: readingFraction(0.4) });
  if (courseKmp?.data) {
    try {
      kmp = parseKmp(courseKmp.data);
      kmpFile = readKmpFile(courseKmp.data);
      warnings.push(...kmp.warnings);
    } catch (error) {
      warnings.push(`The track layout (course.kmp) could not be read, so this track cannot be edited: ${error instanceof Error ? error.message : String(error)}`);
    }
  } else {
    warnings.push('This archive has no track layout (course.kmp), so there is nothing to edit in it.');
  }

  report?.({ stage: 'collision', label: 'Reading the collision mesh', fraction: readingFraction(0.55) });
  if (courseKcl?.data) {
    try {
      kcl = parseKcl(courseKcl.data);
      warnings.push(...kcl.warnings);
    } catch (error) {
      warnings.push(`The collision mesh (course.kcl) could not be read: ${error instanceof Error ? error.message : String(error)}`);
    }
  } else {
    warnings.push('This archive has no collision mesh (course.kcl), so clicking the track will not snap to the ground.');
  }

  const summaryEntries = archiveEntries
    .filter((candidate) => candidate.type === 'file' && candidate.path.toLowerCase().endsWith('.brres'))
    .slice(0, brresSummaryLimit);
  for (let index = 0; index < summaryEntries.length; index++) {
    const entry = summaryEntries[index];
    if (!entry.data) continue;
    const name = entry.path.split('/').pop() ?? entry.path;
    report?.({
      stage: 'models',
      label: 'Reading the track models',
      detail: `Model ${index + 1} of ${summaryEntries.length}`,
      fraction: readingFraction(0.6 + (0.4 * index) / summaryEntries.length),
    });
    try {
      const summary = await parseNoclipBrresSummary(entry.data, options.modelPreviews === false ? { thumbnail: false } : {});
      brresSummaries[entry.path] = summary;
      // `parseNoclipBrresSummary` never throws — it reports an unreadable archive in `error` so
      // one bad file cannot stop the track opening. Surfacing it here is what keeps a corrupt
      // model from looking like an empty viewport with no explanation.
      if (summary.error) warnings.push(`The model file ${name} could not be read, so it will not appear in the viewport.`);
    } catch (error) {
      warnings.push(`The model file ${name} could not be read: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  report?.({ stage: 'models', label: 'Reading the track models', fraction: readingFraction(1) });

  return {
    fileName,
    sourceId: fingerprintBytes(fileName, archiveBytes),
    compressed,
    archiveEntries,
    archiveLayout,
    kmp,
    kmpFile,
    kcl,
    brresFiles,
    brresSummaries,
    warnings,
  };
}

export function replaceCourseKmp(track: TrackDocument, data: Uint8Array): TrackDocument {
  return {
    ...track,
    archiveEntries: track.archiveEntries.map((entry) =>
      entry.type === 'file' && entry.path.toLowerCase().endsWith('course.kmp') ? { ...entry, data } : entry,
    ),
    kmp: parseKmp(data),
    kmpFile: readKmpFile(data),
  };
}

export function replaceArchiveFile(track: TrackDocument, path: string, data: Uint8Array): TrackDocument {
  const normalizedPath = path.replace(/\\/g, '/');
  const existing = track.archiveEntries.find((entry) => entry.type === 'file' && entry.path.toLowerCase() === normalizedPath.toLowerCase());
  if (existing?.data) carryArchiveMetadata(existing.data, data);
  return {
    ...track,
    archiveEntries: existing
      ? track.archiveEntries.map((entry) =>
          entry.type === 'file' && entry.path.toLowerCase() === normalizedPath.toLowerCase() ? { ...entry, path: normalizedPath, data } : entry,
        )
      : [...track.archiveEntries, { type: 'file', path: normalizedPath, data }],
  };
}

export type RrConditionFile = 'enable.cobj' | 'enable.rgrp';

export function hasRrConditionFile(track: TrackDocument, file: RrConditionFile): boolean {
  return track.archiveEntries.some((entry) => entry.type === 'file' && normalizeArchivePath(entry.path) === file);
}

/** Retro Rewind checks for these files beside course.kmp before reading the condition bits. */
export function setRrConditionFile(track: TrackDocument, file: RrConditionFile, enabled: boolean): TrackDocument {
  if (enabled === hasRrConditionFile(track, file)) return track;
  if (!enabled) return {
    ...track,
    archiveEntries: track.archiveEntries.filter((entry) => entry.type !== 'file' || normalizeArchivePath(entry.path) !== file),
  };
  const course = track.archiveEntries.find((entry) => entry.type === 'file' && normalizeArchivePath(entry.path) === 'course.kmp');
  const path = course ? course.path.replace(/course\.kmp$/i, file) : `./${file}`;
  return replaceArchiveFile(track, path, new Uint8Array([1]));
}

export interface ExportTrackOptions {
  common?: CommonResourceArchive | null;
  /**
   * How hard the Yaz0 compressor searches for back-references. The default of 16 matches
   * Nintendo's own compression ratio and takes a few hundred milliseconds for a full track.
   */
  compressionSearchDepth?: number;
  /** Force compression on or off; defaults to matching the source archive. */
  compress?: boolean;
}

export function exportTrack(track: TrackDocument, options: ExportTrackOptions = {}): Uint8Array {
  const entries = getExportArchiveEntries(track, options.common);
  // The captured layout only applies when the entry list is unchanged; `buildU8` checks that
  // and falls back to a freshly computed layout otherwise.
  const archive = buildU8(entries, track.archiveLayout);
  const compress = options.compress ?? track.compressed;
  return compress ? encodeYaz0(archive, { searchDepth: options.compressionSearchDepth ?? 16 }) : archive;
}

/**
 * Re-opens an exported `.szs` and validates it as if the user had just dropped it in. This
 * is the last line of defence: it proves the file the user is about to download is one the
 * editor itself can read back.
 */
export function validateExportBytes(track: TrackDocument, bytes: Uint8Array, options: ValidateTrackOptions = {}): TrackIssue[] {
  const results: TrackIssue[] = [];
  try {
    if (track.compressed && !isYaz0(bytes)) {
      results.push({ level: 'error', code: 'export.not-compressed', message: 'The exported track is not compressed, although the original track was.' });
    }
    const entries = parseU8(decodeYaz0(bytes));
    const courseKmp = findFile(entries, 'course.kmp');
    const courseKcl = findFile(entries, 'course.kcl');
    let kmp: KmpDocument | undefined;
    let kmpFile: KmpFile | undefined;
    let kcl: KclMesh | undefined;
    if (courseKmp?.data) {
      try {
        kmp = parseKmp(courseKmp.data);
        kmpFile = readKmpFile(courseKmp.data);
      } catch (error) {
        results.push({
          level: 'error',
          code: 'export.kmp-unreadable',
          message: `The exported track layout cannot be read back: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }
    if (courseKcl?.data) {
      try {
        kcl = parseKcl(courseKcl.data);
      } catch (error) {
        results.push({
          level: 'error',
          code: 'export.kcl-unreadable',
          message: `The exported collision mesh cannot be read back: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }
    const exportedTrack: TrackDocument = {
      ...track,
      archiveEntries: entries,
      archiveLayout: undefined,
      kmp,
      kmpFile,
      kcl,
      brresFiles: entries.filter((entry) => entry.type === 'file' && entry.path.toLowerCase().endsWith('.brres')).map((entry) => entry.path),
      warnings: [],
    };
    results.push(...validateTrack(exportedTrack, options));
  } catch (error) {
    results.push({
      level: 'error',
      code: 'export.unreadable',
      message: `The exported track could not be re-opened: ${error instanceof Error ? error.message : String(error)}`,
    });
  }
  return results;
}

/**
 * Folds the Model-mode edits into `course_model.brres`. Returns the entry list unchanged, and
 * the very same `Uint8Array`s, when there is nothing to bake — that is what keeps an untouched
 * track exporting byte-for-byte.
 */
export function bakeMeshEdits(entries: readonly U8Entry[], track: TrackDocument): { entries: U8Entry[]; warnings: BakeWarning[] } {
  const edits = track.meshEdits ?? [];
  const imports = track.importedMeshes ?? [];
  if (edits.length === 0 && imports.length === 0) return { entries: [...entries], warnings: [] };

  const index = entries.findIndex(
    (entry) => entry.type === 'file' && entry.path.toLowerCase().endsWith('course_model.brres') && entry.data,
  );
  if (index < 0) {
    return {
      entries: [...entries],
      warnings: [{ code: 'model.no-course-model', message: 'This track has no course model, so the geometry edits were left out of the export.' }],
    };
  }

  const importSources = new Map<string, Uint8Array>(Object.entries(track.meshImportSources ?? {}));
  const result = bakeCourseModel(entries[index].data!, { edits, importedMeshes: imports, importSources, archivePath: entries[index].path });
  if (!result.changed) return { entries: [...entries], warnings: result.warnings };

  const next = [...entries];
  carryArchiveMetadata(entries[index].data!, result.data);
  next[index] = { ...next[index], data: result.data };
  return { entries: next, warnings: result.warnings };
}

export function getExportArchiveEntries(track: TrackDocument, common?: CommonResourceArchive | null): U8Entry[] {
  const baked = bakeMeshEdits(track.archiveEntries, track).entries;
  if (!common || !track.kmp) return baked;

  const out = [...baked];
  const existingBaseNames = new Set(
    out
      .filter((entry) => entry.type === 'file')
      .map((entry) => entry.path.split('/').pop()?.toLowerCase())
      .filter((name): name is string => !!name),
  );

  for (const objectId of getUsedObjectIds(track.kmp.entities)) {
    const objFlowEntry = common.objFlow.byId.get(objectId);
    if (!objFlowEntry) continue;
    for (const resourceName of getObjFlowResourceNames(objFlowEntry)) {
      const baseName = resourceName.toLowerCase();
      if (existingBaseNames.has(baseName)) continue;
      const source = common.byBaseName.get(baseName);
      if (!source?.data) continue;
      out.push({ path: resourceName, type: 'file', data: new Uint8Array(source.data) });
      existingBaseNames.add(baseName);
    }
  }

  return out;
}

//#region Track-local copies of shared object models, and material assignment

/** The archive entry at `path`, compared case-insensitively and without a leading `./`. */
export function findTrackArchiveEntry(track: TrackDocument, path: string): U8Entry | null {
  const wanted = normalizeArchivePath(path);
  const files = track.archiveEntries.filter((entry) => entry.type === 'file' && entry.data);
  const exact = files.find((entry) => normalizeArchivePath(entry.path) === wanted);
  if (exact) return exact;
  // Object models always sit next to the course model; accept a bare file name for them.
  const baseName = wanted.split('/').pop() ?? wanted;
  return files.find((entry) => (normalizeArchivePath(entry.path).split('/').pop() ?? '') === baseName) ?? null;
}

/** The Common.szs (or bundled object folder) copy of an archive, matched by file name. */
export function findCommonArchiveEntry(common: CommonResourceArchive | null | undefined, path: string): U8Entry | null {
  if (!common) return null;
  const baseName = normalizeArchivePath(path).split('/').pop() ?? '';
  const entry = common.byBaseName.get(baseName);
  return entry?.data ? entry : null;
}

export interface ResolvedArchiveBytes {
  /** `'track'` when the track archive has its own copy, `'common'` when only Common.szs does. */
  source: 'track' | 'common';
  /** The path inside the track archive (the one it has, or the one a copy would get). */
  path: string;
  bytes: Uint8Array;
}

/**
 * The bytes the game would load for `path`: the track's own copy when it has one, otherwise the
 * shared one. That is the same order the game uses — a course archive's `itembox.brres` wins over
 * the one in Common.szs — and the order the viewport loads object models in.
 */
export function resolveArchiveBytes(track: TrackDocument, common: CommonResourceArchive | null | undefined, path: string): ResolvedArchiveBytes | null {
  const own = findTrackArchiveEntry(track, path);
  if (own?.data) return { source: 'track', path: own.path, bytes: own.data };
  const shared = findCommonArchiveEntry(common, path);
  if (shared?.data) return { source: 'common', path: trackLocalPathFor(track, path), bytes: shared.data };
  return null;
}

/** Where a copied object model goes: next to `course_model.brres`, like retail tracks have it. */
function trackLocalPathFor(track: TrackDocument, path: string): string {
  const baseName = path.replace(/\\/g, '/').split('/').pop() ?? path;
  const courseModel = track.archiveEntries.find((entry) => entry.type === 'file' && entry.path.toLowerCase().endsWith('course_model.brres'));
  const directory = courseModel ? courseModel.path.slice(0, courseModel.path.length - 'course_model.brres'.length) : './';
  return `${directory}${baseName}`;
}

export interface TrackLocalArchiveResult {
  track: TrackDocument;
  /** The archive path of the track's copy. */
  path: string;
  /** False when the track already had its own copy (the document is returned unchanged). */
  copied: boolean;
}

/**
 * Makes sure the track archive carries its own copy of a shared object model, so it can be
 * edited. Retail tracks ship the object models they use inside the course archive and the game
 * prefers that copy over Common.szs, so this is the right home for an edit: export keeps a
 * track-local copy as it is (it only fills in models the track is missing) and the viewport loads
 * the track's copy first on its next rebuild.
 *
 * The copy is byte-identical, so the running scene needs no refresh until something in it
 * changes; material edits on it then go through `reloadEditorMaterial` as usual.
 *
 * Throws when neither the track nor `common` has the file.
 */
export function ensureTrackLocalArchive(track: TrackDocument, common: CommonResourceArchive | null | undefined, path: string): TrackLocalArchiveResult {
  const own = findTrackArchiveEntry(track, path);
  if (own) return { track, path: own.path, copied: false };
  const shared = findCommonArchiveEntry(common, path);
  if (!shared?.data) throw new Error(`Neither the track nor the shared game files have ${path.split('/').pop() ?? path}.`);
  const localPath = trackLocalPathFor(track, path);
  const next = replaceArchiveFile(track, localPath, shared.data.slice());
  const brresFiles = next.brresFiles.some((file) => normalizeArchivePath(file) === normalizeArchivePath(localPath))
    ? next.brresFiles
    : [...next.brresFiles, localPath];
  return { track: { ...next, brresFiles }, path: localPath, copied: true };
}

export interface AssignDrawOpMaterialRequest {
  archivePath: string;
  modelName: string;
  drawOpIndex: number;
  materialIndex: number;
}

export interface AssignDrawOpMaterialResult {
  track: TrackDocument;
  /** The archive path that was written (a Common object is copied into the track first). */
  path: string;
  /** False when the draw call already used that material. */
  changed: boolean;
  /** The track did not have its own copy of the archive; one was made. */
  copied: boolean;
  /** Where the draw call is now; differs from the request only when it changed pass. */
  drawOpIndex: number;
  moved: boolean;
  /** `indexMap[old] = new` for every draw call of the model. */
  indexMap: number[];
  /** The archive's new bytes, for `reloadEditorMaterial` / a rebuild. */
  bytes: Uint8Array;
}

/**
 * Gives one draw call another material of the same model and writes the result into the track:
 * copies a Common object model in first if needed, patches the draw op (`setDrawOpMaterialDetailed`)
 * and, when the op changed pass and the other draw calls' indices shifted, re-keys the Model-mode
 * edits and duplicates that point into that model.
 */
export function assignDrawOpMaterial(
  track: TrackDocument,
  common: CommonResourceArchive | null | undefined,
  request: AssignDrawOpMaterialRequest,
): AssignDrawOpMaterialResult {
  const local = ensureTrackLocalArchive(track, common, request.archivePath);
  const entry = findTrackArchiveEntry(local.track, local.path)!;
  const result = setDrawOpMaterialDetailed(entry.data!, request.modelName, request.drawOpIndex, request.materialIndex);
  if (!result.changed) {
    return { track: local.track, path: local.path, changed: false, copied: local.copied, drawOpIndex: result.drawOpIndex, moved: false, indexMap: result.indexMap, bytes: entry.data! };
  }
  let next = replaceArchiveFile(local.track, entry.path, result.bytes);
  if (result.moved) next = remapDrawOpIndices(next, entry.path, request.modelName, result.indexMap);
  return {
    track: next,
    path: entry.path,
    changed: true,
    copied: local.copied,
    drawOpIndex: result.drawOpIndex,
    moved: result.moved,
    indexMap: result.indexMap,
    bytes: result.bytes,
  };
}

export interface DrawShapeChange {
  drawOpIndex: number;
  fromShapeIndex: number;
  toShapeIndex: number;
}

// shape changes are scoped to the original draw call, since other draws may still share its shape
export function drawOpRemapper(archivePath: string, modelName: string,
  indexMap: readonly number[], shapeChanges?: readonly DrawShapeChange[]) {
  const archive = normalizeArchivePath(archivePath);
  const matches = (target: { archivePath: string; modelName: string }) =>
    normalizeArchivePath(target.archivePath) === archive && target.modelName === modelName;
  return (target: EditorMeshTarget): EditorMeshTarget => {
    if (!matches(target)) return target;
    const drawOpIndex = indexMap[target.drawOpIndex] ?? target.drawOpIndex;
    const shape = shapeChanges?.find(change => change.drawOpIndex === target.drawOpIndex && change.fromShapeIndex === target.shapeIndex);
    const shapeIndex = shape?.toShapeIndex ?? target.shapeIndex;
    return drawOpIndex === target.drawOpIndex && shapeIndex === target.shapeIndex ? target : { ...target, drawOpIndex, shapeIndex };
  };
}

export function remapDrawOpIndices(track: TrackDocument, archivePath: string, modelName: string,
  indexMap: readonly number[], shapeChanges?: readonly DrawShapeChange[]): TrackDocument {
  const remap = drawOpRemapper(archivePath, modelName, indexMap, shapeChanges);
  const meshEdits = track.meshEdits?.map((edit) => {
    const target = remap(edit.target);
    return target === edit.target ? edit : { ...edit, target };
  });
  const importedMeshes = track.importedMeshes?.map((mesh) => {
    if (!mesh.sourceShape) return mesh;
    const sourceShape = remap(mesh.sourceShape);
    return sourceShape === mesh.sourceShape ? mesh : { ...mesh, sourceShape };
  });
  return { ...track, meshEdits, importedMeshes };
}

//#endregion

export interface ValidateTrackOptions {
  common?: CommonResourceArchive | null;
}

const ROUTE_REQUIRED_OBJECT_NAMES = new Map<number, string>([
  [0x005, 'sound_river'],
  [0x006, 'sound_water_fall'],
  [0x008, 'sound_lake'],
  [0x009, 'sound_big_fall'],
  [0x00a, 'sound_sea'],
  [0x00b, 'sound_fountain'],
  [0x00c, 'sound_volcano'],
  [0x00d, 'sound_audience'],
  [0x00e, 'sound_big_river'],
  [0x00f, 'sound_sand_fall'],
  [0x010, 'sound_lift'],
  [0x015, 'sound_Mii'],
  [0x072, 'sunDS'],
  [0x0c9, 'f_itembox'],
  [0x0ca, 'MashBalloonGC'],
  [0x0cc, 'CarA1'],
  [0x0cd, 'basabasa'],
  [0x0ce, 'HeyhoShipGBA'],
  [0x0cf, 'koopaBall'],
  [0x0d0, 'kart_truck'],
  [0x0d1, 'car_body'],
  [0x0d2, 'skyship'],
  [0x0d3, 'w_woodbox'],
  [0x0d4, 'w_itembox'],
  [0x0d5, 'w_itemboxline'],
  [0x0d6, 'VolcanoBall1'],
  [0x0d7, 'penguin_s'],
  [0x0d8, 'penguin_m'],
  [0x0d9, 'penguin_l'],
  [0x0da, 'castleballoon1'],
  [0x0dd, 'boble'],
  [0x0de, 'K_bomb_car'],
  [0x0e2, 'hanachan'],
  [0x0e3, 'seagull'],
  [0x0e4, 'moray'],
  [0x0e5, 'crab'],
  [0x0e7, 'CarA2'],
  [0x0e8, 'CarA3'],
  [0x0e9, 'Hwanwan'],
  [0x0eb, 'Twanwan'],
  [0x0ec, 'cruiserR'],
  [0x0ed, 'bird'],
  [0x0ee, 'sin_itembox'],
  [0x0f3, 'K_bomb_car1'],
  [0x149, 'heyho2'],
  [0x191, 'kuribo'],
  [0x192, 'choropu'],
  [0x193, 'cow'],
  [0x198, 'DKrockGC'],
  [0x199, 'sanbo'],
  [0x19b, 'TruckWagon'],
  [0x19c, 'heyho'],
  [0x200, 'DKship64'],
  [0x20b, 'venice_gondola'],
  [0x211, 'RM_ring1'],
]);

export function validateTrack(track: TrackDocument, options: ValidateTrackOptions = {}): TrackIssue[] {
  const archiveFileNames = track.archiveEntries.filter((entry) => entry.type === 'file').map((entry) => entry.path);
  // Callers that build a TrackDocument by hand may not have populated `kmpFile`, so fall
  // back to reading it straight out of the archive.
  const kmpFile = track.kmpFile ?? tryReadCourseKmp(track);
  if (!kmpFile) {
    return [
      ...validateTrackFiles(archiveFileNames),
      ...(findFile(track.archiveEntries, 'course.kmp')
        ? [{ level: 'error' as const, code: 'kmp.unreadable', message: 'The track layout data could not be read.' }]
        : []),
    ];
  }

  return [
    ...validateKmpFile(kmpFile, {
      archiveFileNames,
      objects: options.common ? createObjectLookup(options.common) : null,
      battle: isBattleTrack(kmpFile),
    }),
    ...validateObjectPresenceFlags(track, options.common),
    ...validateItemBoxSettings(track, options.common),
    ...validateKnownObjectPitfalls(track),
    ...(track.kmp ? conditionIssues(track.kmp, {
      objects: hasRrConditionFile(track, 'enable.cobj'),
      routes: hasRrConditionFile(track, 'enable.rgrp'),
    }) : []),
    ...validateMeshEdits(track),
  ];
}

/**
 * Model-mode checks that can be made without re-reading the course model, so they are cheap
 * enough to run on every edit. The expensive ones happen in `bakeCourseModel` at export time.
 */
function validateMeshEdits(track: TrackDocument): TrackIssue[] {
  const imports = track.importedMeshes ?? [];
  if (imports.length === 0) return [];
  const issues: TrackIssue[] = [];

  for (const mesh of imports) {
    // A duplicate of the track's own geometry carries no file of its own.
    if (mesh.sourceShape || !mesh.visible) continue;
    if (track.meshImportSources?.[mesh.sourcePath]) continue;
    issues.push({
      level: 'error',
      code: 'model.import-missing',
      message: `The model for the placed object "${mesh.label ?? mesh.sourcePath}" is not loaded, so it would be left out of the exported track.`,
    });
  }

  const courseModel = track.archiveEntries.some(
    (entry) => entry.type === 'file' && entry.path.toLowerCase().endsWith('course_model.brres') && entry.data,
  );
  if (!courseModel) {
    issues.push({
      level: 'error',
      code: 'model.no-course-model',
      message: 'This track has no course model, so the geometry edits cannot be exported.',
    });
  }
  return issues;
}

function tryReadCourseKmp(track: TrackDocument): KmpFile | undefined {
  const data = findFile(track.archiveEntries, 'course.kmp')?.data;
  if (!data) return undefined;
  try {
    return readKmpFile(data);
  } catch {
    return undefined;
  }
}

/** Battle arenas have no item route and no checkpoints, but do have battle finish points. */
function isBattleTrack(file: KmpFile): boolean {
  return file.itemPoints.length === 0 && file.checkpoints.length === 0 && file.battleFinishPoints.length > 0;
}

function createObjectLookup(common: CommonResourceArchive): ObjectResourceLookup {
  return {
    objectName: (objectId) => common.objFlow.byId.get(objectId)?.name ?? null,
    objectResources: (objectId) => {
      const entry = common.objFlow.byId.get(objectId);
      return entry ? getObjFlowResourceNames(entry) : [];
    },
    hasCommonResource: (resourceName) => common.byBaseName.has(resourceName.toLowerCase()),
  };
}

export function describeEntity(entity: KmpEntity): string {
  if (entity.section === 'GOBJ') return `game object #${entity.index + 1}`;
  if (entity.section === 'POTI' && entity.routePoint) return `object route point ${entity.routePoint.pointIndex}`;
  switch (entity.section) {
    case 'KTPT':
      return `start point #${entity.index + 1}`;
    case 'ENPT':
      return `enemy route point #${entity.index + 1}`;
    case 'ITPT':
      return `item route point #${entity.index + 1}`;
    case 'CKPT':
      return `checkpoint #${entity.index + 1}`;
    case 'AREA':
      return `${entity.area?.type === GRAVITY_AREA_TYPE ? 'gravity field' : 'area trigger'} #${entity.index + 1}`;
    case 'CAME':
      return `camera #${entity.index + 1}`;
    case 'JGPT':
      return `respawn point #${entity.index + 1}`;
    case 'CNPT':
      return `cannon point #${entity.index + 1}`;
    case 'MSPT':
      return `battle finish point #${entity.index + 1}`;
    case 'STGI':
      return 'track settings';
    default:
      return `${entity.section.toLowerCase()} #${entity.index + 1}`;
  }
}

function findFile(entries: U8Entry[], fileName: string): U8Entry | undefined {
  const target = fileName.toLowerCase();
  return entries.find((entry) => entry.type === 'file' && entry.path.toLowerCase().endsWith(target));
}

function getUsedObjectIds(entities: KmpEntity[]): number[] {
  return [...new Set(entities.filter((entity) => entity.section === 'GOBJ' && entity.objectId !== undefined).map((entity) => entity.objectId!))];
}

function fingerprintBytes(name: string, data: Uint8Array): string {
  let hash = 2166136261;
  const step = Math.max(1, Math.floor(data.length / 8192));
  for (let i = 0; i < data.length; i += step) {
    hash ^= data[i];
    hash = Math.imul(hash, 16777619);
  }
  return `${name}:${data.length}:${hash >>> 0}`;
}

function validateObjectPresenceFlags(track: TrackDocument, common?: CommonResourceArchive | null): TrackIssue[] {
  if (!track.kmp || !common) return [];
  const results: TrackIssue[] = [];
  for (const entity of track.kmp.entities) {
    if (entity.section !== 'GOBJ' || entity.objectId === undefined || entity.presenceFlags === undefined) continue;
    const objFlowEntry = common.objFlow.byId.get(entity.objectId);
    if (!objFlowEntry || !objectHasGameplayImpact(objFlowEntry)) continue;
    const modeFlags = entity.presenceFlags & 0x0007;
    if ((modeFlags & 0x0006) !== 0x0006) {
      results.push({
        level: 'warning',
        code: 'object.presence-uneven',
        message: `Object #${entity.index + 1} (${objFlowEntry.name}) affects gameplay but is hidden for some player counts, which gives split-screen players an unfair advantage.`,
        entityId: entity.id,
      });
    }
  }
  return results;
}

function validateItemBoxSettings(track: TrackDocument, common?: CommonResourceArchive | null): TrackIssue[] {
  if (!track.kmp || !common) return [];
  const results: TrackIssue[] = [];
  for (const entity of track.kmp.entities) {
    if (!isItemBoxObject(entity, common) || !entity.objectSettings) continue;
    const playerSetting = entity.objectSettings[1];
    const cpuSetting = entity.objectSettings[2];
    const timingSetting = entity.objectSettings[5];
    if (!isValidItemBoxItemSetting(playerSetting)) {
      results.push({ level: 'warning', code: 'itembox.player-item', message: `Item box #${entity.index + 1} gives players an item the game does not recognise.`, entityId: entity.id });
    }
    if (!isValidItemBoxItemSetting(cpuSetting)) {
      results.push({ level: 'warning', code: 'itembox.cpu-item', message: `Item box #${entity.index + 1} gives computer drivers an item the game does not recognise.`, entityId: entity.id });
    }
    if (!isValidItemBoxTimingSetting(timingSetting)) {
      results.push({ level: 'warning', code: 'itembox.timing', message: `Item box #${entity.index + 1} uses a respawn timing the game does not recognise.`, entityId: entity.id });
    }
  }
  return results;
}

function validateKnownObjectPitfalls(track: TrackDocument): TrackIssue[] {
  if (!track.kmp) return [];
  const results: TrackIssue[] = [];
  const objects = track.kmp.entities.filter((entity) => entity.section === 'GOBJ' && entity.objectId !== undefined);
  let probe: ReturnType<typeof createKclFloorProbe> | undefined;
  for (const entity of objects) {
    if ((entity.objectId === 0x19d || entity.objectId === 0xd5) && track.kcl) {
      const { x, y, z } = entity.position;
      probe ??= createKclFloorProbe(track.kcl);
      if (!pressLanding([x, y, z], probe)) results.push({
        level: 'warning',
        code: 'object.press-no-floor',
        message: `Press #${entity.index + 1} has no reachable floor below it. Play skips this stomper.`,
        entityId: entity.id,
      });
    }
    const routeRequiredName = ROUTE_REQUIRED_OBJECT_NAMES.get(entity.objectId!);
    if (!routeRequiredName || entity.routeIndex === undefined || entity.routeIndex !== 0xffff) continue;
    results.push({
      level: 'warning',
      code: 'object.route-required',
      message: `Object #${entity.index + 1} (${routeRequiredName}) needs a route to move along but none is assigned.`,
      entityId: entity.id,
    });
  }
  const slotRestrictedObjects = new Map<number, string>([
    [0x72, 'sunDS'],
    [0x144, 'pylon01'],
    [0x1a3, 'begoman_spike'],
    [0x1a4, 'FireSnake'],
    [0x1a8, 'FireSnake_v'],
  ]);
  const hasChoropu = objects.some((entity) => entity.objectId === 0x192);
  const hasChoropu2 = objects.some((entity) => entity.objectId === 0x19a);
  if (hasChoropu && hasChoropu2) {
    results.push({
      level: 'warning',
      code: 'object.choropu-conflict',
      message: 'Both Monty Mole variants are placed. They share one model file in the retail game, and using both is known to break.',
    });
  }

  for (const entity of objects) {
    if ((entity.objectId === 0x214 || entity.objectId === 0x215) && entity.objectSettings && entity.objectSettings[2] === 0) {
      results.push({
        level: 'error',
        code: 'object.inseki-setting',
        message: `Object #${entity.index + 1} (${entity.objectId === 0x214 ? 'InsekiA' : 'InsekiB'}) has its third setting left at 0, which crashes the retail game.`,
        entityId: entity.id,
      });
    }
    if (entity.objectId === 0x206) {
      const centered = Math.abs(entity.position.x) < 0.001 && Math.abs(entity.position.y) < 0.001 && Math.abs(entity.position.z) < 0.001;
      const rotation = entity.rotation ?? { x: 0, y: 0, z: 0 };
      const unrotated = Math.abs(rotation.x) < 0.001 && Math.abs(rotation.y) < 0.001 && Math.abs(rotation.z) < 0.001;
      const unitScale =
        entity.scale !== undefined &&
        Math.abs(entity.scale.x - 1) < 0.001 &&
        Math.abs(entity.scale.y - 1) < 0.001 &&
        Math.abs(entity.scale.z - 1) < 0.001;
      if (!centered || !unrotated || !unitScale) {
        results.push({
          level: 'warning',
          code: 'object.roulette-transform',
          message: `Object #${entity.index + 1} (the casino roulette) must stay at position 0,0,0 with no rotation and scale 1 or its rotating road stops working.`,
          entityId: entity.id,
        });
      }
    }
  }

  const slotRestrictedNames = Array.from(new Set(objects.map((entity) => slotRestrictedObjects.get(entity.objectId!)).filter((name): name is string => name !== undefined)));
  if (slotRestrictedNames.length > 0) {
    results.push({
      level: 'warning',
      code: 'object.slot-restricted',
      message: `This track uses objects (${slotRestrictedNames.join(', ')}) that only work on the Daisy Circuit, Moonview Highway, GBA Shy Guy Beach, DS Desert Hills or Galaxy Colosseum track slots.`,
    });
  }

  const firstBegomanSpike = objects.find((entity) => entity.objectId === 0x1a3);
  if (firstBegomanSpike && objects[0] !== firstBegomanSpike) {
    results.push({
      level: 'warning',
      code: 'object.begoman-order',
      message: 'The spiked Bomb Boo must be the first object in the list or it will not spawn correctly.',
      entityId: firstBegomanSpike.id,
    });
  }

  for (const objectId of [0x2e8, 0x2e9, 0x2ea]) {
    const count = objects.filter((entity) => entity.objectId === objectId).length;
    if (count > 1) {
      const name = objectId === 0x2e8 ? 'MiiObjD01' : objectId === 0x2e9 ? 'MiiObjD02' : 'MiiObjD03';
      results.push({
        level: 'warning',
        code: 'object.mii-audience-duplicate',
        message: `The Daisy Circuit Mii audience object ${name} is placed ${count} times; more than one crashes the retail game.`,
      });
    }
  }
  return results;
}


function objectHasGameplayImpact(entry: CommonResourceArchive['objFlow']['entries'][number]): boolean {
  const text = `${entry.name} ${entry.resources}`.toLowerCase();
  return /(itembox|item box|f_itembox|s_itembox|w_itembox|sin_itembox|w_itemboxline|kuribo|goomba|choropu|choropu2|choropu_ground|pakkun_f|puchi_pakkun|pakkun_dokan|crab|tree_cannon|donkycannon|cannon|k_sticklift00|kinoko_lift1|escalator|belt|pendulum)/.test(text);
}

function isItemBoxObject(entity: KmpEntity, common: CommonResourceArchive): boolean {
  if (entity.section !== 'GOBJ' || entity.objectId === undefined) return false;
  const entry = common.objFlow.byId.get(entity.objectId);
  const text = `${entry?.name ?? ''} ${entry?.resources ?? ''}`.toLowerCase();
  return /(^|\s)(itembox|f_itembox|s_itembox|w_itembox|sin_itembox|w_itemboxline)(\s|$)/.test(text);
}

function isValidItemBoxItemSetting(value: number): boolean {
  return (value >= 0x0000 && value <= 0x0010) || value === 0x0255;
}

function isValidItemBoxTimingSetting(value: number): boolean {
  return value === 0x0000 || value === 0x0002 || value === 0x0003 || value === 0x0004 || value === 0x0005 || value === 0x0006;
}

