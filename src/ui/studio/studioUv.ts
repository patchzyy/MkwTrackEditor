import { uniqueName } from '../../lib/brres/bakeCourseModel';
import { readBrresRaw } from '../../lib/brres/brresRaw';
import { GX_ATTR } from '../../lib/brres/gxVertex';
import type { Mdl0Editor, Mdl0ShapeInfo } from '../../lib/brres/mdl0Raw';
import { openModel, writeModel } from '../../lib/materialSlots';
import type { SceneMeshEntry } from '../material/materialScene';
import type { GeometryEdit } from './studioGeometry';

export const identityUv = { u: 0, v: 0, scaleU: 1, scaleV: 1, rotation: 0 };
type UvTransform = typeof identityUv;

function uvId(editor: Mdl0Editor, shape: Mdl0ShapeInfo, channel: number) {
  return new DataView(editor.data.buffer, editor.data.byteOffset).getInt16(shape.offset + 0x50 + channel * 2);
}

function uvBounds(values: Float32Array, indices: Iterable<number>) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const index of indices) {
    const u = values[index * 2], v = values[index * 2 + 1];
    left = Math.min(left, u);
    top = Math.min(top, v);
    right = Math.max(right, u);
    bottom = Math.max(bottom, v);
  }
  return { left, top, right, bottom };
}

export function readStudioUv(before: Uint8Array, mesh: SceneMeshEntry, preferred = 0) {
  const { editor } = openModel(readBrresRaw(before), mesh.modelName);
  const shape = editor.getShape(mesh.shapeIndex);
  if (!shape) throw new Error('Pick a mesh again.');
  const channels = Array.from({ length: 8 }, (_, i) => i).filter(i => uvId(editor, shape, i) >= 0);
  if (!channels.length) throw new Error('This mesh has no UV coordinates.');
  const channel = channels.includes(preferred) ? preferred : channels[0];
  const array = editor.getVertexArray('vtxTxc', uvId(editor, shape, channel));
  if (!array || editor.vertexArrayFormat(array).componentCount !== 2)
    throw new Error('This mesh has no two-dimensional UVs on this channel.');
  const values = editor.readVertexArrayValues(array);
  const attr = GX_ATTR.TEX0 + channel;
  const geometry = editor.readShapeGeometry(shape, [attr]);
  const refs = geometry.attributeIndices.get(attr)!;
  const triangles = Array.from(geometry.indices, i => refs[i]);
  if (!triangles.length || triangles.some(i => i < 0 || i >= array.count) || !values.every(Number.isFinite))
    throw new Error('This UV channel has no readable indexed triangles.');
  const used = new Set(triangles);
  return { before, mesh, channel, channels, values, triangles, used, bounds: uvBounds(values, used) };
}

export type StudioUv = ReturnType<typeof readStudioUv>;

export function fitStudioUv({ bounds: { left, right, top, bottom } }: StudioUv): UvTransform {
  return {
    ...identityUv,
    u: (1 - left - right) / 2, v: (1 - top - bottom) / 2,
    scaleU: right > left ? 1 / (right - left) : 1,
    scaleV: bottom > top ? 1 / (bottom - top) : 1,
  };
}

export function transformStudioUv(uv: StudioUv, edit: UvTransform) {
  const { left, top, right, bottom } = uv.bounds;
  const cx = (left + right) / 2, cy = (top + bottom) / 2;
  const angle = edit.rotation * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const values = uv.values.slice();
  for (const index of uv.used) {
    const u = (values[index * 2] - cx) * edit.scaleU;
    const v = (values[index * 2 + 1] - cy) * edit.scaleV;
    values[index * 2] = cx + edit.u + u * cos - v * sin;
    values[index * 2 + 1] = cy + edit.v + u * sin + v * cos;
  }
  return values;
}

export function writeStudioUv({ mesh, before, channel }: StudioUv, values: Float32Array): GeometryEdit {
  const raw = readBrresRaw(before);
  const { editor, subFile } = openModel(raw, mesh.modelName);
  const opaque = editor.readDrawOps('opaque') ?? [];
  const translucent = editor.readDrawOps('translucent') ?? [];
  const ops = [...opaque, ...translucent];
  const op = ops[mesh.drawOpIndex];
  let shape = editor.getShape(mesh.shapeIndex);
  if (!shape || op?.shapeId !== mesh.shapeIndex) throw new Error('Pick a mesh again.');
  if (!values.every(Number.isFinite)) throw new Error('Use finite UV values.');
  if (ops.some(other => other !== op && other.shapeId === op.shapeId)) {
    const name = uniqueName(editor, 'shape', shape.name);
    op.shapeId = editor.duplicateShape(shape, name, shape.positionArrayId, shape.normalArrayId);
    if (mesh.drawOpIndex < opaque.length) editor.writeDrawOps('opaque', opaque);
    else editor.writeDrawOps('translucent', translucent);
    shape = editor.getShape(op.shapeId)!;
  }
  const id = uvId(editor, shape, channel);
  let array = editor.getVertexArray('vtxTxc', id)!;
  const shared = editor.listShapes().some(other => {
    for (let i = 0; i < 8; i++) {
      if ((other.index !== op.shapeId || i !== channel) && uvId(editor, other, i) === id) return true;
    }
    return false;
  });
  if (shared) {
    const next = editor.duplicateVertexArray(array, uniqueName(editor, 'vtxTxc', array.name));
    new DataView(editor.data.buffer, editor.data.byteOffset).setInt16(shape.offset + 0x50 + channel * 2, next);
    array = editor.getVertexArray('vtxTxc', next)!;
  }
  if (editor.writeVertexArrayValues(array, values).promoted)
    throw new Error('These UVs exceed the mesh’s encoded range. Reduce the scale or offset.');
  if (array.dataOffset - array.blockOffset >= 0x30) {
    const saved = editor.readVertexArrayValues(array);
    const { left, top, right, bottom } = uvBounds(saved, Array.from({ length: array.count }, (_, i) => i));
    const view = new DataView(editor.data.buffer, editor.data.byteOffset);
    [left, top, right, bottom].forEach((value, i) => view.setFloat32(array.blockOffset + 0x20 + i * 4, value));
  }
  return {
    before, archivePath: mesh.archivePath, bytes: writeModel(raw, subFile, editor), label: 'Align UVs',
    mesh: { ...mesh, shapeIndex: shape.index, shapeName: shape.name },
    remap: shape.index === mesh.shapeIndex ? undefined : {
      modelName: mesh.modelName,
      indexMap: ops.map((_, index) => index),
      shapeChanges: [{ drawOpIndex: mesh.drawOpIndex, fromShapeIndex: mesh.shapeIndex, toShapeIndex: shape.index }],
    },
  };
}
