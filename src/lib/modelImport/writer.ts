import * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import { buildTex0 } from '../gxMaterial/archive';
import { createDefaultMaterialDoc } from '../gxMaterial/defaults';
import { encodeMaterialBlock, MATERIAL_FIELDS } from '../gxMaterial/materialCodec';
import { packBrres, type NewSubFile } from './brresPack';
import { buildMdl0, type Mdl0MaterialInput, type Mdl0ShapeInput } from './mdl0Builder';
import { TuplePool } from './tuplePool';
import { uniqueName, type ImportedMaterial, type ImportedMesh, type ImportedModel } from './types';

// the renderer expands every corner into a vertex, indexed by u16
const MAX_CORNERS = 65535;

function buildMaterial(source: ImportedMaterial): Mdl0MaterialInput {
  const { name, texture, translucent, doubleSided, alphaTest, wrapS, wrapT } = source;
  const doc = createDefaultMaterialDoc(name);
  const sampler = doc.samplers[0];
  Object.assign(sampler, { texture: texture.name, wrapS, wrapT });
  if (texture.mipCount === 1) sampler.minFilter = GX.TexFilter.LINEAR;
  if (doubleSided) doc.cullMode = GX.CullMode.NONE;
  if (translucent) {
    doc.translucent = true;
    doc.blend.mode = GX.BlendMode.BLEND;
    doc.depth.write = false;
  }
  if (alphaTest > 0) {
    doc.alphaTest.compareA = GX.CompareType.GEQUAL;
    doc.alphaTest.referenceA = alphaTest;
    doc.depth.compareBeforeTexture = false;
  }

  const original = new Uint8Array(MATERIAL_FIELDS.layerTable);
  original.fill(0xff, MATERIAL_FIELDS.normalMapRef, MATERIAL_FIELDS.normalMapRef + 4);
  // the existing codec preserves the texture effect matrix for an active sampler
  const at = MATERIAL_FIELDS.texMtxTable;
  original[at + 3] = 1;
  const view = new DataView(original.buffer);
  for (let k = 0; k < 3; k++) view.setFloat32(at + 4 + k * 20, 1);
  const encoded = encodeMaterialBlock({ doc, original, originalTev: new Uint8Array(), blockOffset: 0 });
  return { ...encoded, name, samplerOffset: MATERIAL_FIELDS.layerTable, samplers: [{ texture: texture.name, palette: null }] };
}

function batch(mesh: ImportedMesh, start: number, count: number, scale: number) {
  const pos = new TuplePool(3, count);
  const nrm = new TuplePool(3, count);
  const clr = new TuplePool(1, count);
  const tex = new TuplePool(2, count);
  const cornerPosition = new Uint16Array(count);
  const cornerNormal = new Uint16Array(count);
  const cornerColor = new Uint16Array(count);
  const cornerTexcoord = new Uint16Array(count);
  const scaled = new Float32Array(3);
  const scaledWords = new Uint32Array(scaled.buffer);
  const color = new Uint32Array(1);
  const normals = new Uint32Array(mesh.normals.buffer, mesh.normals.byteOffset, mesh.normals.length);
  const uvs = new Uint32Array(mesh.uvs.buffer, mesh.uvs.byteOffset, mesh.uvs.length);
  for (let i = 0; i < count; i++) {
    // gx wants clockwise winding
    const j = start + i + (i % 3 === 1 ? 1 : i % 3 === 2 ? -1 : 0);
    for (let axis = 0; axis < 3; axis++) {
      scaled[axis] = mesh.positions[j * 3 + axis] * scale;
      if (!Number.isFinite(scaled[axis])) throw new Error('The model has invalid coordinates at this scale.');
    }
    const p = j * 4;
    const c = mesh.colors;
    color[0] = (c[p] << 24) | (c[p + 1] << 16) | (c[p + 2] << 8) | c[p + 3];
    cornerPosition[i] = pos.add(scaledWords, 0);
    cornerNormal[i] = nrm.add(normals, j * 3);
    cornerColor[i] = clr.add(color, 0);
    cornerTexcoord[i] = tex.add(uvs, j * 2);
  }
  return {
    positions: pos.words.slice(0, pos.count * 3),
    normals: nrm.words.slice(0, nrm.count * 3),
    colors: clr.words.slice(0, clr.count),
    texcoords: tex.words.slice(0, tex.count * 2),
    cornerPosition, cornerNormal, cornerColor, cornerTexcoord, triangleCount: count / 3,
  };
}

export function buildImportedModel(model: ImportedModel, scale: number, modelName: string): Uint8Array {
  if (!Number.isFinite(scale) || scale <= 0) throw new Error('Use a positive, finite import scale.');
  const name = uniqueName(modelName, new Set(), 'course');
  const shapes: Mdl0ShapeInput[] = [];
  const names = new Set<string>();
  for (const mesh of model.meshes) {
    const source = model.materials[mesh.materialIndex];
    const corners = mesh.positions.length / 3;
    if (!source || corners % 3 || mesh.normals.length !== corners * 3 || mesh.uvs.length !== corners * 2 || mesh.colors.length !== corners * 4) {
      throw new Error('Invalid triangle or material data for ' + mesh.name);
    }
    for (let i = 0; i < corners; i += MAX_CORNERS) {
      shapes.push({
        ...batch(mesh, i, Math.min(MAX_CORNERS, corners - i), scale),
        name: uniqueName(mesh.name, names, 'Mesh'),
        nodeIndex: 0, materialIndex: mesh.materialIndex, translucent: source.translucent,
      });
    }
  }
  if (!shapes.length) throw new Error('No triangles to import.');
  if (shapes.length > 32767 || model.materials.length > 65535) throw new Error('Too many meshes or materials. Join objects with the same material in Blender.');
  const scaled = ([x, y, z]: [number, number, number]): [number, number, number] => [x * scale, y * scale, z * scale];
  const mdl0 = buildMdl0({
    name, shapes, materials: model.materials.map(buildMaterial),
    nodes: [{ name, parent: -1, translation: [0, 0, 0], hasGeometry: true,
      boundsMin: scaled(model.bounds.min), boundsMax: scaled(model.bounds.max) }],
  });
  const textures = new Map<string, NewSubFile>();
  for (const { texture } of model.materials) {
    if (textures.has(texture.name)) continue;
    textures.set(texture.name, {
      magic: 'TEX0', name: texture.name, data: buildTex0(texture), stringRefs: [{ offset: 0x14, value: texture.name }],
    });
  }
  return packBrres({
    models: [{ magic: 'MDL0', name, data: mdl0.data, stringRefs: mdl0.stringRefs }],
    textures: [...textures.values()],
  });
}
