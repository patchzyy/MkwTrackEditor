import {
  BackSide, Color, InstancedMesh, Matrix3, Matrix4, Mesh, SkinnedMesh, Vector2, Vector3, type Object3D,
} from 'three';
import { MaterialTable, type Surface } from './materials';
import type { ImportedMesh, ImportedModel } from './types';

function byte(n: number) {
  return Math.max(0, Math.min(255, Math.round(n * 255)));
}

function readMesh(node: Mesh, world: Matrix4, first: number, count: number, material: Surface,
  instanceColor: Color, bounds: ImportedModel['bounds'], warnings: Set<string>) {
  const geo = node.geometry;
  const position = geo.getAttribute('position');
  const normal = geo.getAttribute('normal');
  const color = material.vertexColors && geo.getAttribute('color');
  const map = material.map ?? material.alphaMap;
  const uv = geo.getAttribute(map?.channel ? 'uv' + map.channel : 'uv');
  if (map && !uv) warnings.add('A textured mesh has no matching UV channel. Unwrap it before export.');
  if (map?.matrixAutoUpdate) map.updateMatrix();
  const normalMatrix = new Matrix3().getNormalMatrix(world);
  const reverse = (world.determinant() < 0) !== (material.side === BackSide);
  const tint = instanceColor.clone();
  if (material.color) tint.multiply(material.color);
  const vertexColor = new Color();
  const coord = new Vector2();
  const n = new Vector3();
  const edge = new Vector3();
  const face = new Vector3();
  const corners = [new Vector3(), new Vector3(), new Vector3()];
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const colors = new Uint8Array(count * 4);
  const indices = [0, 0, 0];
  let out = 0;
  for (let t = first; t < first + count; t += 3) {
    for (let j = 0; j < 3; j++) {
      const cursor = t + (reverse && j !== 0 ? 3 - j : j);
      const index = geo.index ? geo.index.getX(cursor) : cursor;
      if (!Number.isInteger(index) || index < 0 || index >= position.count) throw new Error('Invalid triangle index in ' + node.name);
      indices[j] = index;
      node.getVertexPosition(index, corners[j]).applyMatrix4(world);
    }
    face.subVectors(corners[1], corners[0]).cross(edge.subVectors(corners[2], corners[0]));
    if (!Number.isFinite(face.lengthSq())) throw new Error('Invalid vertex position in ' + node.name);
    if (!face.lengthSq()) {
      warnings.add('Skipped zero-area triangles.');
      continue;
    }
    face.normalize();
    for (let j = 0; j < 3; j++) {
      const index = indices[j];
      corners[j].toArray(positions, out * 3);
      if (normal) {
        node.getVertexAttribute('normal', index, n).applyNormalMatrix(normalMatrix);
        if (material.side === BackSide) n.negate();
        if (!(n.lengthSq() > 0)) n.copy(face);
      } else n.copy(face);
      n.toArray(normals, out * 3);
      for (let axis = 0; axis < 3; axis++) {
        const value = positions[out * 3 + axis];
        if (!Number.isFinite(value)) throw new Error('Vertex outside the supported range in ' + node.name);
        bounds.min[axis] = Math.min(bounds.min[axis], value);
        bounds.max[axis] = Math.max(bounds.max[axis], value);
      }
      if (uv) {
        coord.set(uv.getX(index), uv.getY(index));
        if (map) coord.applyMatrix3(map.matrix);
        if (!Number.isFinite(coord.x + coord.y)) throw new Error('Invalid texture coordinates in ' + node.name);
        uvs[out * 2] = coord.x;
        uvs[out * 2 + 1] = map?.flipY === false ? coord.y : 1 - coord.y;
      }
      vertexColor.copy(tint);
      if (color) {
        vertexColor.r *= color.getX(index);
        vertexColor.g *= color.getY(index);
        vertexColor.b *= color.getZ(index);
      }
      vertexColor.convertLinearToSRGB();
      colors[out * 4] = byte(vertexColor.r);
      colors[out * 4 + 1] = byte(vertexColor.g);
      colors[out * 4 + 2] = byte(vertexColor.b);
      colors[out * 4 + 3] = byte(material.opacity * (color && color.itemSize > 3 ? color.getW(index) : 1));
      out++;
    }
  }
  return {
    positions: positions.subarray(0, out * 3), normals: normals.subarray(0, out * 3),
    colors: colors.subarray(0, out * 4), uvs: uvs.subarray(0, out * 2),
  };
}

export function importGeometry(root: Object3D, name: string, warnings = new Set<string>()): ImportedModel {
  const bounds: ImportedModel['bounds'] = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const materials = new MaterialTable();
  const meshes: ImportedMesh[] = [];
  let triangleCount = 0;
  const world = new Matrix4();
  const tint = new Color();
  root.updateMatrixWorld(true);
  root.traverseVisible(node => {
    if (!(node instanceof Mesh)) return;
    if (node instanceof SkinnedMesh || node.animations.length || node.morphTargetInfluences?.length) {
      warnings.add('Animated geometry is imported in its initial pose. Animation clips and rigging stay in the source.');
    }
    const geo = node.geometry;
    const total = geo.index?.count ?? geo.getAttribute('position')?.count ?? 0;
    const groups = Array.isArray(node.material) ? geo.groups : [{ start: 0, count: total, materialIndex: 0 }];
    const instances = node instanceof InstancedMesh ? node.count : 1;
    for (const group of groups) {
      const material: Surface | undefined = Array.isArray(node.material) ? node.material[group.materialIndex ?? 0] : node.material;
      if (!material?.visible) continue;
      const start = Math.max(0, group.start, geo.drawRange.start);
      const end = Math.min(total, group.start + group.count, geo.drawRange.start + geo.drawRange.count);
      if (end <= start) continue;
      if ((end - start) % 3) throw new Error('Incomplete triangles in ' + node.name);
      if (triangleCount + (end - start) * instances / 3 > 2_000_000) throw new Error('Over two million triangles. Simplify the geometry in Blender first.');
      for (let i = 0; i < instances; i++) {
        tint.setRGB(1, 1, 1);
        if (node instanceof InstancedMesh) {
          node.getMatrixAt(i, world);
          world.premultiply(node.matrixWorld);
          if (node.instanceColor) node.getColorAt(i, tint);
        } else world.copy(node.matrixWorld);
        const data = readMesh(node, world, start, end - start, material, tint, bounds, warnings);
        if (!data.positions.length) continue;
        triangleCount += data.positions.length / 9;
        meshes.push({ ...data, materialIndex: materials.index(material, warnings), name: node.name || material.name || name });
      }
    }
  });
  if (!meshes.length) throw new Error('No visible triangles. Export mesh objects with nonzero area.');
  return { name, bounds, meshes, triangleCount, materials: materials.entries, warnings: [...warnings] };
}
