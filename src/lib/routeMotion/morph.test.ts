import { existsSync, readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { parseU8 } from '../u8';
import { decodeYaz0 } from '../yaz0';

const course = 'public/dev-tracks/old_mario_gc.szs';

afterEach(() => vi.unstubAllGlobals());

it.skipIf(!existsSync(course))('blends the Chomp mouth and restores the original mesh after a seek', async () => {
  // noclip's save manager clears obsolete keys when render.ts loads.
  vi.stubGlobal('window', { localStorage: { length: 0, removeItem: vi.fn(), getItem: () => null } });
  // @ts-ignore the noclip modules live outside the application tsconfig.
  const { default: ArrayBufferSlice } = await import('../../../vendor/noclip.website/src/ArrayBufferSlice.js');
  // @ts-ignore the noclip modules live outside the application tsconfig.
  const { parse, parseSHP0, sampleSHP0 } = await import('../../../vendor/noclip.website/src/rres/brres.js');
  // @ts-ignore the noclip modules live outside the application tsconfig.
  const { MDL0Model, ShapeInstance } = await import('../../../vendor/noclip.website/src/rres/render.js');
  const entries = parseU8(decodeYaz0(new Uint8Array(readFileSync(course))));
  const data = entries.find(e => e.path.endsWith('wanwan.brres'))!.data!;
  const rres = parse(new ArrayBufferSlice(data.buffer, data.byteOffset, data.byteLength));
  const clip = rres.shp0[0];
  expect(clip).toMatchObject({ name: 'wanwan', duration: 14 });
  const model = rres.mdl0.find((m: { name: string }) => m.name === 'wanwan');
  const shapes = model.shapes.filter((shape: any) => shape.morphs?.has(clip));
  expect(shapes.length).toBeGreaterThanOrEqual(3);
  for (const shape of shapes) {
    const source = new Uint8Array(shape.loadedVertexData.vertexBuffers[0]);
    const original = source.slice();
    const output = new Uint8Array(source.length);
    sampleSHP0(shape, clip, 5, output);
    expect(output.some((byte, i) => byte !== original[i])).toBe(true);
    const pose = output.slice();
    sampleSHP0(shape, clip, 9, output);
    expect(output.every((byte, i) => byte === original[i])).toBe(true);
    sampleSHP0(shape, clip, 19, output);
    expect(output.every((byte, i) => byte === pose[i])).toBe(true);
    expect(source.every((byte, i) => byte === original[i])).toBe(true);
  }

  const uploads: unknown[] = [];
  const device = {
    createBuffer: () => ({}), destroyBuffer: vi.fn(),
    uploadBufferData: (buffer: unknown) => uploads.push(buffer),
  };
  const gpuModel = Object.assign(Object.create(MDL0Model.prototype), {
    morphBuffers: new Set(), bufferCoalescer: { destroy: vi.fn() },
  });
  const release = vi.spyOn(gpuModel, 'releaseMorphBuffer');
  const first = new ShapeInstance(shapes[0], null, null, null);
  const second = new ShapeInstance(shapes[0], null, null, null);
  first.applyMorph(device, gpuModel, clip, 5);
  first.applyMorph(device, gpuModel, clip, 5);
  second.applyMorph(device, gpuModel, clip, 9);
  expect(uploads).toHaveLength(2);
  expect(uploads[0]).not.toBe(uploads[1]);
  first.releaseMorphBuffer(device, gpuModel);
  first.releaseMorphBuffer(device, gpuModel);
  expect(release).toHaveBeenCalledTimes(1);
  expect(device.destroyBuffer).toHaveBeenCalledWith(uploads[0]);
  first.applyMorph(device, gpuModel, clip, 5);
  expect(uploads).toHaveLength(3);
  expect(uploads[2]).not.toBe(uploads[0]);
  gpuModel.destroy(device);
  first.releaseMorphBuffer(device, gpuModel);
  second.releaseMorphBuffer(device, gpuModel);
  expect(device.destroyBuffer).toHaveBeenCalledTimes(3);

  const offset = Buffer.from(data).indexOf('SHP0');
  const invalid = data.slice(offset);
  const view = new DataView(invalid.buffer, invalid.byteOffset, invalid.byteLength);
  const dictionary = view.getUint32(16);
  const group = dictionary + view.getUint32(dictionary + 36);
  view.setUint16(group + 8, 0xffff);
  expect(() => parseSHP0(new ArrayBufferSlice(invalid.buffer, invalid.byteOffset, invalid.byteLength))).toThrow();
});
