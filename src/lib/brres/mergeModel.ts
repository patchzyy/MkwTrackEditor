// Merging an object model into the course model.
//
// Dropping a tree from the content browser into the viewport puts a whole other BRRES on the
// track. Export has to fold it into `course_model.brres`: its vertex arrays (with the placement
// baked in), its shapes, its materials and TEV shaders, and the texture links the console uses
// to bind textures at load time. The textures themselves are copied at the archive level by
// `bakeCourseModel`, which is why `mergeImportedModel` reports the names it needs.

import { mat3, mat4, vec3 } from 'gl-matrix';
import type { MeshTransform } from '../brresEditor';
import {
  BRRES_MODELS_GROUP,
  BRRES_PALETTES_GROUP,
  BRRES_TEXTURES_GROUP,
  findSubFile,
  makeSubFileNameReader,
  readBrresRaw,
  type BrresRaw,
} from './brresRaw';
import { MaterialCopyError, Mdl0Editor, type Mdl0DicKey, type Mdl0DrawList, type Mdl0ShapeInfo, type VertexArrayKind } from './mdl0Raw';
import { computeJointMatrices, type BakeWarning } from './meshBake';

export interface MergeSource {
  brres: Uint8Array;
  /** Model inside the source archive, or null for the first one. */
  modelName: string | null;
  /** Placement in game units and degrees. */
  transform: MeshTransform;
  /** Used in warning messages and to name the merged blocks. */
  label: string;
  /**
   * Decides what an imported texture or palette should be called in the target archive. Called
   * with the sub-file's own bytes so the caller can tell "the track already has this exact
   * image" (reuse it) from "the track has a different image under this name" (rename).
   * Omitted means "keep every name as it is".
   */
  resolveResourceName?: (groupName: string, name: string, data: Uint8Array | null) => string;
}

export interface MergeResult {
  added: boolean;
  warnings: BakeWarning[];
  /**
   * Texture names the merged materials sample, as they are called *in the target archive*; the
   * archive must carry TEX0s for these.
   */
  textures: string[];
  /** Palette names the merged materials sample, as they are called in the target archive. */
  palettes: string[];
  /**
   * Target name back to the name the sub-file has in the source archive, for every resource that
   * had to be renamed to avoid clashing with a different image the track already had.
   */
  renamedResources: Map<string, string>;
  /** The source archive, so the caller can lift those textures out of it. */
  sourceArchive: BrresRaw | null;
}

/** Vertex-array id fields inside a shape block, in the order the header stores them. */
const SHAPE_ARRAY_FIELDS: Array<{ offset: number; kind: VertexArrayKind }> = [
  { offset: 0x48, kind: 'vtxPos' },
  { offset: 0x4a, kind: 'vtxNrm' },
  { offset: 0x4c, kind: 'vtxClr' },
  { offset: 0x4e, kind: 'vtxClr' },
  { offset: 0x50, kind: 'vtxTxc' },
  { offset: 0x52, kind: 'vtxTxc' },
  { offset: 0x54, kind: 'vtxTxc' },
  { offset: 0x56, kind: 'vtxTxc' },
  { offset: 0x58, kind: 'vtxTxc' },
  { offset: 0x5a, kind: 'vtxTxc' },
  { offset: 0x5c, kind: 'vtxTxc' },
  { offset: 0x5e, kind: 'vtxTxc' },
];

export function buildPlacementMatrix(transform: MeshTransform): mat4 {
  const deg = Math.PI / 180;
  const matrix = mat4.create();
  mat4.translate(matrix, matrix, [transform.translation.x, transform.translation.y, transform.translation.z]);
  mat4.rotateY(matrix, matrix, transform.rotation.y * deg);
  mat4.rotateX(matrix, matrix, transform.rotation.x * deg);
  mat4.rotateZ(matrix, matrix, transform.rotation.z * deg);
  mat4.scale(matrix, matrix, [transform.scale.x, transform.scale.y, transform.scale.z]);
  return matrix;
}

export function mergeImportedModel(target: Mdl0Editor, source: MergeSource): MergeResult {
  const warnings: BakeWarning[] = [];
  let sourceArchive: BrresRaw;
  try {
    sourceArchive = readBrresRaw(source.brres);
  } catch (error) {
    return {
      added: false,
      sourceArchive: null,
      textures: [],
      palettes: [],
      renamedResources: new Map(),
      warnings: [{ code: 'model.import-unreadable', message: `The model file for "${source.label}" could not be read: ${message(error)}` }],
    };
  }

  const models = sourceArchive.groups.find((group) => group.name === BRRES_MODELS_GROUP);
  const subFile = source.modelName
    ? models?.entries.find((entry) => entry.name === source.modelName) ?? models?.entries[0]
    : models?.entries[0];
  if (!subFile) {
    return {
      added: false,
      sourceArchive,
      textures: [],
      palettes: [],
      renamedResources: new Map(),
      warnings: [{ code: 'model.import-empty', message: `"${source.label}" has no 3D model to place.` }],
    };
  }

  const from = new Mdl0Editor(subFile.data, makeSubFileNameReader(sourceArchive, subFile));
  const placement = buildPlacementMatrix(source.transform);
  const sourceJoints = computeJointMatrices(from);
  const sourceShapes = from.listShapes();
  const sourceMaterials = from.listMaterials();
  const shapeView = new DataView(from.data.buffer, from.data.byteOffset, from.data.byteLength);
  const rootNodeId = target.listNodes()[0]?.id ?? 0;
  const prefix = sanitize(source.label);

  const arrayIdMap = new Map<string, number>();
  const materialIdMap = new Map<number, number | null>();
  const textures = new Set<string>();
  const palettes = new Set<string>();
  const renamedResources = new Map<string, string>();
  let added = false;

  /**
   * Maps one resource name from the source archive to the name it will have here. Resolving this
   * before the material is copied is what makes a rename work at all: the sampler's name pointer,
   * the MDL0 texture-link entry and the copied TEX0 then all agree.
   */
  const resolveName = (groupName: string, name: string): string => {
    if (!name || !source.resolveResourceName) return name;
    const sub = findSubFile(sourceArchive, groupName, name);
    const target = source.resolveResourceName(groupName, name, sub?.data ?? null);
    if (target !== name) renamedResources.set(target, name);
    return target;
  };

  const drawLists: Array<{ list: Mdl0DrawList; ops: ReturnType<Mdl0Editor['readDrawOps']> }> = [
    { list: 'opaque', ops: from.readDrawOps('opaque') },
    { list: 'translucent', ops: from.readDrawOps('translucent') },
  ];

  for (const { list, ops } of drawLists) {
    for (const op of ops ?? []) {
      const shape = sourceShapes[op.shapeId];
      if (!shape) continue;
      if (shape.mtxIdx < 0) {
        warnings.push({ code: 'model.import-skinned', message: `Part of "${source.label}" is animated by bones and cannot be placed as static scenery; it was skipped.` });
        continue;
      }
      // Fur vertex arrays need their own placement transform and index remapping.
      if ((from.getDic('furVec') && shapeView.getInt16(shape.offset + 0x60) >= 0) ||
          (from.getDic('furPos') && shapeView.getInt16(shape.offset + 0x62) >= 0)) {
        warnings.push({ code: 'model.import-fur', message: `Skipped "${shape.name}" from "${source.label}" because its fur vertex arrays cannot be placed as static scenery.` });
        continue;
      }
      const joint = sourceJoints[shape.mtxIdx] ?? mat4.create();
      const local = mat4.create();
      mat4.mul(local, placement, joint);

      const materialId = copyMaterial(target, from, sourceMaterials[op.materialId], materialIdMap, textures, palettes, prefix, warnings, resolveName);
      if (materialId === null) continue;
      const newShapeId = copyShape(target, from, shape, local, arrayIdMap, prefix);
      if (newShapeId === null) continue;
      target.queueDrawOp(list, { materialId, shapeId: newShapeId, nodeId: rootNodeId, priority: op.priority });
      added = true;

      // Keep the model's bounds honest so nothing gets culled.
      const array = target.getVertexArray('vtxPos', target.getShape(newShapeId)!.positionArrayId);
      if (array) {
        const values = target.readVertexArrayValues(array);
        const components = target.vertexArrayFormat(array).componentCount;
        for (let i = 0; i < array.count; i++) {
          target.expandModelBounds(values[i * components], values[i * components + 1], components > 2 ? values[i * components + 2] : 0);
        }
      }
    }
  }

  if (!added && warnings.length === 0) {
    warnings.push({ code: 'model.import-empty', message: `"${source.label}" had no geometry to place.` });
  }
  return { added, warnings, textures: [...textures], palettes: [...palettes], renamedResources, sourceArchive };
}

function copyShape(
  target: Mdl0Editor,
  from: Mdl0Editor,
  shape: Mdl0ShapeInfo,
  local: mat4,
  arrayIdMap: Map<string, number>,
  prefix: string,
): number | null {
  const block = from.data.slice(shape.offset, shape.offset + shape.size);
  const blockView = new DataView(block.buffer);
  for (const field of SHAPE_ARRAY_FIELDS) {
    const sourceId = blockView.getInt16(field.offset);
    if (sourceId < 0) continue;
    const mapped = copyVertexArray(target, from, field.kind, sourceId, field.kind === 'vtxPos' ? local : field.kind === 'vtxNrm' ? local : null, arrayIdMap, prefix);
    blockView.setInt16(field.offset, mapped ?? -1);
  }
  blockView.setInt32(0x08, 0); // Bind to the course model's root matrix.
  const shapeName = uniqueName(target, 'shape', `${prefix}_${shape.name}`);
  const offset = target.append(block, 0x20);
  const dic = target.getDic('shape')!;
  const newIndex = dic.entries.length;
  const view = new DataView(target.data.buffer, target.data.byteOffset, target.data.byteLength);
  view.setInt32(offset + 0x04, -offset);
  view.setUint32(offset + 0x3c, newIndex);
  target.writeDic('shape', [...dic.entries, { name: shapeName, offset }]);
  return newIndex;
}

function copyVertexArray(
  target: Mdl0Editor,
  from: Mdl0Editor,
  kind: VertexArrayKind,
  sourceId: number,
  transform: mat4 | null,
  arrayIdMap: Map<string, number>,
  prefix: string,
): number | null {
  const key = `${kind}:${sourceId}`;
  const cached = arrayIdMap.get(key);
  if (cached !== undefined) return cached;
  const array = from.getVertexArray(kind, sourceId);
  if (!array) return null;

  const block = from.data.slice(array.blockOffset, array.blockOffset + array.blockSize);
  const name = uniqueName(target, kind, `${prefix}_${array.name}`);
  const dic = target.getDic(kind);
  if (!dic) return null;
  const newIndex = dic.entries.length;
  const offset = target.append(block, 0x20);
  const view = new DataView(target.data.buffer, target.data.byteOffset, target.data.byteLength);
  view.setInt32(offset + 0x04, -offset);
  view.setUint32(offset + 0x10, newIndex);
  target.writeDic(kind, [...dic.entries, { name, offset }]);
  arrayIdMap.set(key, newIndex);

  if (transform && (kind === 'vtxPos' || kind === 'vtxNrm')) {
    const copied = target.getVertexArray(kind, newIndex)!;
    const format = target.vertexArrayFormat(copied);
    const values = target.readVertexArrayValues(copied);
    const scratch = vec3.create();
    if (kind === 'vtxPos') {
      for (let i = 0; i < copied.count; i++) {
        const base = i * format.componentCount;
        vec3.set(scratch, values[base], values[base + 1], format.componentCount > 2 ? values[base + 2] : 0);
        vec3.transformMat4(scratch, scratch, transform);
        values[base] = scratch[0];
        values[base + 1] = scratch[1];
        if (format.componentCount > 2) values[base + 2] = scratch[2];
      }
    } else {
      const normalMatrix = mat3.create();
      mat3.normalFromMat4(normalMatrix, transform);
      for (let i = 0; i < copied.count; i++) {
        const base = i * format.componentCount;
        vec3.set(scratch, values[base], values[base + 1], values[base + 2]);
        vec3.transformMat3(scratch, scratch, normalMatrix);
        vec3.normalize(scratch, scratch);
        values[base] = scratch[0];
        values[base + 1] = scratch[1];
        values[base + 2] = scratch[2];
      }
    }
    target.writeVertexArrayValues(copied, values);
  }
  return newIndex;
}

function copyMaterial(
  target: Mdl0Editor,
  from: Mdl0Editor,
  material: { index: number; name: string; offset: number; size: number; translucent: boolean } | undefined,
  materialIdMap: Map<number, number | null>,
  textures: Set<string>,
  palettes: Set<string>,
  prefix: string,
  warnings: BakeWarning[],
  resolveName: (groupName: string, name: string) => string,
): number | null {
  if (!material) {
    warnings.push({ code: 'model.import-material', message: 'A placed model referenced a material that is missing from its file.' });
    return null;
  }
  const existing = materialIdMap.get(material.index);
  if (existing !== undefined) return existing;

  const name = uniqueName(target, 'material', `${prefix}_${material.name}`);
  let index: number | null;
  try {
    index = target.appendMaterialCopy(from, material.offset, name, (tex, plt) => {
      const texture = tex ? resolveName(BRRES_TEXTURES_GROUP, tex) : '';
      const palette = plt ? resolveName(BRRES_PALETTES_GROUP, plt) : '';
      if (texture) textures.add(texture);
      if (palette) palettes.add(palette);
      return { texture, palette };
    });
  } catch (error) {
    if (!(error instanceof MaterialCopyError)) throw error;
    warnings.push({ code: 'model.import-material', message: `Skipped draws using "${material.name}" from "${prefix}". ${error.message}` });
    index = null;
  }
  materialIdMap.set(material.index, index);
  return index;
}

function uniqueName(model: Mdl0Editor, kind: Mdl0DicKey, base: string): string {
  const taken = new Set(model.getDic(kind)?.entries.map((entry) => entry.name) ?? []);
  if (!taken.has(base)) return base;
  for (let i = 1; ; i++) {
    const candidate = `${base}_${i}`;
    if (!taken.has(candidate)) return candidate;
  }
}

function sanitize(label: string): string {
  const base = label.split(/[\\/]/).pop() ?? label;
  return base.replace(/\.brres$/i, '').replace(/[^A-Za-z0-9_.-]/g, '_') || 'placed';
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
