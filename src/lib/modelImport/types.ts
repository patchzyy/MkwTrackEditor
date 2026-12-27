import type { AddTextureOptions } from '../gxMaterial/types';
import type { WrapMode } from '../../../vendor/noclip.website/src/gx/gx_enum';

export interface ImportedMaterial {
  name: string;
  translucent: boolean;
  doubleSided: boolean;
  alphaTest: number;
  wrapS: WrapMode;
  wrapT: WrapMode;
  texture: AddTextureOptions;
}

export interface ImportedMesh {
  name: string;
  materialIndex: number;
  // world-space triangles, counter-clockwise front face, before the import scale
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  colors: Uint8Array;
}

export interface ImportedModel {
  name: string;
  meshes: ImportedMesh[];
  materials: ImportedMaterial[];
  warnings: string[];
  triangleCount: number;
  bounds: { min: [number, number, number]; max: [number, number, number] };
}

export function uniqueName(source: string, used: Set<string>, fallback: string): string {
  const name = source.trim().replace(/[^a-zA-Z0-9._ -]+/g, '_').slice(0, 96) || fallback;
  let next = name;
  for (let i = 2; used.has(next); i++) next = name + '_' + i;
  used.add(next);
  return next;
}
