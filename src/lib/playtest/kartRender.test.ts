import { mat4 } from 'gl-matrix';
import { expect, it, vi } from 'vitest';
import { DebugDraw, DebugDrawFlags } from '../../../vendor/noclip.website/src/gfx/helpers/DebugDraw';
import type { GfxRenderCache } from '../../../vendor/noclip.website/src/gfx/render/GfxRenderCache';
import type { GfxRenderDynamicUniformBuffer } from '../../../vendor/noclip.website/src/gfx/render/GfxRenderDynamicUniformBuffer';
import type { GfxrGraphBuilder, GfxrRenderTargetID } from '../../../vendor/noclip.website/src/gfx/render/GfxRenderGraph';
import { GfxRenderInst } from '../../../vendor/noclip.website/src/gfx/render/GfxRenderInstManager';
import { GXMaterialBuilder } from '../../../vendor/noclip.website/src/gx/GXMaterialBuilder';
import * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import { LightSetting } from '../../../vendor/noclip.website/src/rres/brres';
import { MaterialInstance } from '../../../vendor/noclip.website/src/rres/render';

vi.mock('../../../vendor/noclip.website/src/SaveManager.js', () => ({ GlobalSaveManager: {} }));

it('selects the shader and material buffer from the same light mask on the first draw', () => {
  const builder = new GXMaterialBuilder();
  builder.setChanCtrl(GX.ColorChannelID.COLOR0, true, GX.ColorSrc.REG, GX.ColorSrc.REG, 1, GX.DiffuseFunction.CLAMP, GX.AttenuationFunction.NONE);
  builder.setTevOrder(0, GX.TexCoordID.TEXCOORD_NULL, GX.TexMapID.TEXMAP_NULL, GX.RasColorChannelID.COLOR0A0);
  builder.setTevColorIn(0, GX.CC.ZERO, GX.CC.ZERO, GX.CC.ZERO, GX.CC.RASC);
  builder.setTevAlphaIn(0, GX.CA.ZERO, GX.CA.ZERO, GX.CA.ZERO, GX.CA.RASA);
  const material = { gxMaterial: builder.finish(), lightSetIdx: 0, translucent: false };
  const instance = new MaterialInstance(null!, { material } as ConstructorParameters<typeof MaterialInstance>[1]);
  const litSize = instance.materialHelper.materialParamsBufferSize;
  const lights = new LightSetting(1, 1);
  lights.lightSet[0].lightObjIndexes[0] = 0;
  const createProgram = vi.fn((_program: { vert: string }) => ({ ResourceUniqueId: 1 }));
  const cache = { createProgram } as unknown as GfxRenderCache;

  instance.setOnRenderInst(cache, new GfxRenderInst(), lights);
  expect(createProgram.mock.calls[0][0].vert).not.toContain('Light u_LightParams[8]');
  expect(instance.materialHelper.materialParamsBufferSize).toBe(litSize - 8 * 5 * 4);
  lights.lightObj[0].enable();
  lights.lightObj[0].enableColor();
  instance.setOnRenderInst(cache, new GfxRenderInst(), lights);
  expect(createProgram.mock.calls[1][0].vert).toContain('Light u_LightParams[8]');
  expect(instance.materialHelper.materialParamsBufferSize).toBe(litSize);
});

it('draws only the expanded vertices uploaded for each page when a particle batch shrinks', () => {
  const draw = vi.fn();
  const pass = {
    setPipeline() {}, setBindings() {},
    setVertexInput(layout: { indexBufferFormat: unknown }, vertices: { buffer: Uint8Array }[], indexBuffer: unknown) {
      expect(layout.indexBufferFormat).toBeNull();
      expect(indexBuffer).toBeNull();
      uploaded = vertices[0].buffer.byteLength;
    },
    draw(count: number, start: number) {
      expect(count * 7 * 4).toBe(uploaded);
      expect(start).toBe(0);
      draw(count);
    },
  };
  let uploaded = 0;
  const allocateData = vi.fn((_usage: number, buffer: Uint8Array) => ({ buffer, byteOffset: 0 }));
  const cache = {
    device: {
      queryVendorInfo: () => ({ clipSpaceNearZ: -1 }),
      queryRenderPass: () => ({ colorAttachments: [{ renderTarget: {} }], depthStencilAttachment: null }),
      queryRenderTarget: () => ({ sampleCount: 1 }),
      pipelineQueryReady: () => true,
    },
    createProgramSimple: () => ({}), createSampler: () => ({}), createBindings: () => ({}), createRenderPipeline: () => ({}),
    createInputLayout: (layout: unknown) => layout,
    dynamicBufferCache: { allocateData },
  } as unknown as GfxRenderCache;
  const uniforms = { allocateChunk: () => 0, mapBufferF32: () => new Float32Array(32), gfxBuffer: {} } as unknown as GfxRenderDynamicUniformBuffer;
  const graph = {
    pushPass(callback: (builder: unknown) => void) {
      callback({ setDebugName() {}, attachRenderTargetID() {}, exec: (run: (renderer: unknown) => void) => run(pass) });
    },
  } as unknown as GfxrGraphBuilder;
  const debug = new DebugDraw(cache, uniforms);
  const identity = mat4.create();
  const vertices = new Float32Array(1026 * 7);
  for (const count of [1026, 3, 0]) {
    debug.beginFrame(identity, identity, 800, 600);
    debug.drawTrianglesPC(vertices, count, { flags: DebugDrawFlags.WorldSpace });
    debug.pushPasses(graph, 0 as GfxrRenderTargetID, 1 as GfxrRenderTargetID);
  }
  expect(draw.mock.calls).toEqual([[1023], [3], [3]]);
  expect(allocateData).toHaveBeenCalledTimes(3);
});
