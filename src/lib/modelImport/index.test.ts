import { describe, expect, it, vi } from 'vitest';
import { DoubleSide, Mesh, MeshBasicMaterial, PlaneGeometry, Texture } from 'three';
import { parseWithNoclip } from '../brres/brresFixtures.testdata';
import { listCourseMeshes } from '../brres/courseMeshes';
import { decodeMaterial } from '../gxMaterial/archive';
import { listBrresTextures } from '../tex0Brres';
import { decodeTextureImage } from '../noclipBrres';
import { importGeometry } from './geometry';
import { buildImportedModel, importModelFiles } from './index';

const obj = `mtllib surface.mtl
o Deck
v 0 0 0
v 0 0 1
v 1 0 0
v 1 0 1
vt 0 0
vt 0 1
vt 1 0
vt 1 1
usemtl Road
f 1/1 2/2 3/3
usemtl Window
f 2/2 4/4 3/3`;

const mtl = `newmtl Road
Kd 1 0 0
newmtl Window
Kd 0 1 1
d 0.5`;

const positions = new Float32Array([0, 0, 0, 0, 0, 1, 1, 0, 0]);
function gltf(uri?: string) {
  return JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Deck', mesh: 0, translation: [5, 2, 0], scale: [-2, 2, 2] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 0, 1] }],
    bufferViews: [{ buffer: 0, byteLength: positions.byteLength }],
    buffers: [{ uri, byteLength: positions.byteLength }],
  });
}

function glb() {
  const json = gltf();
  const header = new TextEncoder().encode(json.padEnd(Math.ceil(json.length / 4) * 4));
  const result = new Uint8Array(28 + header.length + positions.byteLength);
  const view = new DataView(result.buffer);
  [0x46546c67, 2, result.length, header.length, 0x4e4f534a].forEach((value, i) => view.setUint32(i * 4, value, true));
  result.set(header, 20);
  view.setUint32(header.length + 20, positions.byteLength, true);
  view.setUint32(header.length + 24, 0x004e4942, true);
  result.set(new Uint8Array(positions.buffer), header.length + 28);
  return new File([result], 'Road.glb');
}

describe('model import', () => {
  it('preserves partial alpha and generates a Wii texture and two-sided cutout material', async () => {
    class Image {
      width = 8;
      height = 8;
    }
    const data = new Uint8ClampedArray(8 * 8 * 4);
    for (let i = 0; i < data.length; i += 4) data.set([220, 48, 68, 105], i);
    vi.stubGlobal('HTMLImageElement', Image);
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({
      drawImage: vi.fn(), getImageData: () => ({ data }),
    }) }) });
    let model;
    try {
      const map = new Texture(new Image());
      map.name = 'flag.png';
      const material = new MeshBasicMaterial({ name: 'Cloth', map, alphaTest: 0.5, side: DoubleSide });
      model = importGeometry(new Mesh(new PlaneGeometry(), material), 'Flag');
    } finally {
      vi.unstubAllGlobals();
    }
    const texture = model.materials[0].texture;
    expect(texture.name).toBe('flag');
    expect(texture.mipCount).toBe(2);
    expect((await decodeTextureImage(texture))?.pixels).toEqual(data);
    const doc = decodeMaterial(buildImportedModel(model, 1, 'Flag'), 'Flag', 'Cloth');
    expect(doc.samplers[0].texture).toBe('flag');
    expect(doc.cullMode).toBe(0);
    expect(doc.alphaTest.referenceA).toBe(128 / 255);
  });

  it('converts an OBJ with material groups into editable Wii geometry', async () => {
    const model = await importModelFiles([new File([obj], 'Road.obj'), new File([mtl], 'surface.mtl')]);
    expect(model.triangleCount).toBe(2);
    expect(model.meshes[0].colors.subarray(0, 4)).toEqual(new Uint8Array([255, 0, 0, 255]));
    expect(model.meshes[1].colors[3]).toBe(128);
    expect(model.materials.map(m => m.name)).toEqual(['Road', 'Window']);
    const bytes = buildImportedModel(model, 100, 'course');
    expect(listCourseMeshes(bytes)?.meshes.map(m => m.list)).toEqual(['opaque', 'translucent']);
    expect(decodeMaterial(bytes, 'course', 'Window').translucent).toBe(true);
    expect(listBrresTextures(bytes).map(t => t.name)).toEqual(['Road', 'Window']);
    const parsed = await parseWithNoclip(bytes);
    expect(parsed.mdl0[0].shapes).toHaveLength(2);
    expect(parsed.tex0).toHaveLength(2);
    expect(() => buildImportedModel(model, -1, 'course')).toThrow('scale');
  });

  it('resolves a TGA sidecar referenced from an OBJ material', async () => {
    const tga = new Uint8Array(18 + 4 * 4 * 4);
    tga[2] = 2;
    tga.set([4, 0, 4, 0, 32, 8], 12);
    for (let i = 18; i < tga.length; i += 4) tga.set([11, 22, 33, 155], i);
    if (!globalThis.ProgressEvent) vi.stubGlobal('ProgressEvent', class {});
    try {
      const model = await importModelFiles([
        new File([obj], 'Road.obj'), new File([mtl + '\nmap_Kd textures/Glass.tga'], 'surface.mtl'),
        new File([tga], 'Glass.tga'),
      ]);
      const decoded = await decodeTextureImage(model.materials[1].texture);
      expect(decoded?.pixels.slice(0, 4)).toEqual(new Uint8ClampedArray([33, 22, 11, 155]));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('loads GLB and local glTF sidecars and corrects reflected winding', async () => {
    if (!globalThis.ProgressEvent) vi.stubGlobal('ProgressEvent', class {});
    try {
      for (const files of [[glb()], [new File([gltf('buffers/surface%20data.bin')], 'Road.gltf'), new File([positions], 'surface data.bin')]]) {
        const model = await importModelFiles(files);
        expect(model.bounds).toEqual({ min: [3, 2, 0], max: [5, 2, 2] });
        expect([...model.meshes[0].positions]).toEqual([5, 2, 0, 3, 2, 0, 5, 2, 2]);
        expect(model.meshes[0].normals[1]).toBe(1);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('supports ASCII FBX meshes', async () => {
    const text = `;${' '.repeat(400)}
FBXHeaderExtension:  {
	FBXVersion: 7400
}
Objects:  {
	Geometry: 100, "Geometry::Deck", "Mesh" {
		Vertices: *9 {
			a: 0,0,0,0,0,1,1,0,0
		}
		PolygonVertexIndex: *3 {
			a: 0,1,-3
		}
	}
	Model: 101, "Model::Deck", "Mesh" {
		Version: 232
	}
}
Connections:  {
	C: "OO",100,101
	C: "OO",101,0
}
`;
    const model = await importModelFiles([new File([text], 'Deck.fbx')]);
    expect(model.triangleCount).toBe(1);
    expect(model.bounds.max).toEqual([1, 0, 1]);
  });

  it('rejects ambiguous selections, missing buffers and empty meshes', async () => {
    await expect(importModelFiles([glb(), glb()])).rejects.toThrow('Select one');
    await expect(importModelFiles([new File([gltf('missing.bin')], 'Road.gltf')])).rejects.toThrow('missing.bin');
    await expect(importModelFiles([new File(['v 0 0 0'], 'empty.obj')])).rejects.toThrow('No visible triangles');
  });

  it('never fetches remote glTF resources', async () => {
    const fetch = vi.fn().mockRejectedValue(new Error('Unexpected request'));
    vi.stubGlobal('fetch', fetch);
    try {
      await expect(importModelFiles([new File([gltf('https://example.invalid/road.bin')], 'Road.gltf')])).rejects.toThrow('road.bin');
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('splits shapes before u16 indices wrap', async () => {
    const model = await importModelFiles([glb()]);
    const mesh = model.meshes[0];
    const corners = 65538;
    mesh.positions = new Float32Array(corners * 3);
    for (let i = 0; i < corners * 3; i += 9) mesh.positions.set(positions, i);
    mesh.normals = new Float32Array(corners * 3);
    mesh.uvs = new Float32Array(corners * 2);
    mesh.colors = new Uint8Array(corners * 4).fill(255);
    const bytes = buildImportedModel(model, 1, 'course');
    expect(listCourseMeshes(bytes)?.meshes.map(m => m.vertexCount)).toEqual([65535, 3]);
    expect((await parseWithNoclip(bytes)).mdl0[0].shapes).toHaveLength(2);
  });
});
