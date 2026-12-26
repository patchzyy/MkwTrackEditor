import { bakeCourseModel } from '../../lib/brres/bakeCourseModel';
import { BRRES_MODELS_GROUP, readBrresRaw } from '../../lib/brres/brresRaw';
import { createIdentityMeshTransform, type MeshTransform } from '../../lib/brresEditor';
import type { GxMaterialRef } from '../../lib/gxMaterial';
import { composeDrawIndices } from '../../lib/gxMaterial/types';
import { duplicateModelMaterial, findMaterialIndex, listModelSlots, setDrawOpMaterialDetailed } from '../../lib/materialSlots';
import { dropMaterialOnSurface, type SurfaceDropLibrary } from '../../lib/surfaceDrop';
import type { DrawShapeChange, TrackDocument } from '../../lib/track';
import type { SceneMeshEntry } from '../material/materialScene';
import type { StudioDocument } from './studioDocument';

export const studioMaterialMime = 'application/x-mkw-studio-material';

export interface StudioRemap {
  modelName: string;
  indexMap: number[];
  shapeChanges?: DrawShapeChange[];
  additional?: StudioRemap[];
}

export function combineStudioRemaps(remaps: StudioRemap[]): StudioRemap | undefined {
  const maps = new Map<string, StudioRemap>();
  for (const { modelName, indexMap, shapeChanges } of remaps.flatMap(item => [item, ...(item.additional ?? [])])) {
    const previous = maps.get(modelName);
    const shapes = [...(previous?.shapeChanges ?? [])];
    for (const change of shapeChanges ?? []) {
      const drawOpIndex = previous ? previous.indexMap.indexOf(change.drawOpIndex) : change.drawOpIndex;
      if (drawOpIndex < 0) continue;
      const prior = shapes.findIndex(shape => shape.drawOpIndex === drawOpIndex);
      if (prior < 0) shapes.push({ ...change, drawOpIndex });
      else shapes[prior] = { ...shapes[prior], toShapeIndex: change.toShapeIndex };
    }
    maps.set(modelName, { modelName, indexMap: composeDrawIndices(previous?.indexMap, indexMap)!, shapeChanges: shapes.length ? shapes : undefined });
  }
  const [first, ...others] = maps.values();
  return others.length ? { ...first, additional: others } : first;
}

export interface GeometryEdit {
  archivePath: string;
  before: Uint8Array;
  bytes: Uint8Array;
  label: string;
  preserveView?: boolean;
  mesh?: SceneMeshEntry;
  remap?: StudioRemap;
}

export function reverseRemap(remap?: StudioRemap): StudioRemap | undefined {
  if (!remap) return;
  const indexMap: number[] = [];
  remap.indexMap.forEach((next, old) => { indexMap[next] = old; });
  const shapeChanges = remap.shapeChanges?.map(change => ({
    drawOpIndex: remap.indexMap[change.drawOpIndex] ?? change.drawOpIndex,
    fromShapeIndex: change.toShapeIndex,
    toShapeIndex: change.fromShapeIndex,
  }));
  return { modelName: remap.modelName, indexMap, shapeChanges, additional: remap.additional?.map(item => reverseRemap(item)!) };
}

export function assignStudioMaterial(
  doc: StudioDocument,
  library: SurfaceDropLibrary,
  mesh: SceneMeshEntry,
  material: GxMaterialRef,
): GeometryEdit | null {
  const { archivePath, modelName, drawOpIndex } = mesh;
  const before = doc.brresFiles.find(file => file.path === archivePath)?.bytes;
  const source = doc.brresFiles.find(file => file.path === material.archivePath)?.bytes;
  if (!before || !source) throw new Error('Choose a material in the open file.');
  const current = listModelSlots(before, modelName)[drawOpIndex];
  if (!current || current.shapeIndex !== mesh.shapeIndex || current.materialName !== mesh.materialName)
    throw new Error('Pick the mesh again to refresh its material.');
  let bytes = before;
  let materialName = material.materialName;
  const materialIndex = findMaterialIndex(source, material.modelName, materialName);
  if (archivePath !== material.archivePath || modelName !== material.modelName) {
    // copy into a private slot so other surfaces keep their materials
    const copy = duplicateModelMaterial(before, modelName, mesh.materialName);
    materialName = copy.materialName;
    const target: TrackDocument = {
      fileName: doc.fileName, compressed: false, warnings: [], brresFiles: [], brresSummaries: {},
      archiveEntries: doc.brresFiles.map(file => ({ type: 'file', path: file.path, data: file.path === archivePath ? copy.bytes : file.bytes })),
    };
    bytes = dropMaterialOnSurface(library, target, null, { ...mesh, materialName }, { ...material, materialIndex }).bytes;
  }
  const result = setDrawOpMaterialDetailed(bytes, modelName, drawOpIndex, findMaterialIndex(bytes, modelName, materialName));
  if (!result.changed) return null;
  return {
    archivePath, before, bytes: result.bytes, label: 'Assign ' + material.materialName,
    mesh: { ...mesh, materialName, drawOpIndex: result.drawOpIndex },
    remap: result.moved ? { modelName, indexMap: result.indexMap } : undefined,
  };
}

export function importSources(doc: StudioDocument) {
  return doc.brresFiles.flatMap(file => {
    const models = readBrresRaw(file.bytes).groups.find(group => group.name === BRRES_MODELS_GROUP);
    return (models?.entries ?? []).map(model => ({
      file, modelName: model.name, version: new DataView(model.data.buffer, model.data.byteOffset, model.data.byteLength).getUint32(8),
    }));
  });
}

export type StudioImportModel = ReturnType<typeof importSources>[number];

export function prepareStudioImport(target: StudioImportModel, source: StudioImportModel, transform: MeshTransform = createIdentityMeshTransform()) {
  const { file: { path: archivePath, bytes: before }, modelName } = target;
  const result = bakeCourseModel(before, {
    targetModelName: modelName,
    importedMeshes: [{ id: 'preview', label: source.modelName, modelName: source.modelName, sourcePath: source.file.path, transform, visible: true }],
    importSources: new Map([[source.file.path, source.file.bytes]]),
  });
  const warnings = [...new Set(result.warnings.map(warning => warning.message))];
  if (!result.changed) throw new Error(warnings.join(' ') || 'No geometry could be imported.');
  const old = listModelSlots(before, modelName);
  const updated = listModelSlots(result.data, modelName);
  const addedOpaque = updated.filter(slot => slot.pass === 'opaque').length - old.filter(slot => slot.pass === 'opaque').length;
  const edit: GeometryEdit = {
    archivePath, before, bytes: result.data, label: 'Import ' + source.modelName,
    remap: addedOpaque ? { modelName, indexMap: old.map(slot => slot.drawOpIndex + (slot.pass === 'opaque' ? 0 : addedOpaque)) } : undefined,
  };
  return { edit, warnings, added: updated.length - old.length, textures: result.addedTextures.length };
}
