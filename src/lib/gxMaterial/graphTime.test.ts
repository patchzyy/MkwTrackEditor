// The texture area's pass-2 nodes, compile side: Wave (folded into an animated konst colour, or
// driving a Panner's / Rotator's clock), Animated colour's Wave mode, Flipbook sheet and Distortion.

import { describe, expect, it } from 'vitest';
import * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import { compileShaderGraph } from './compilePipeline';
import { createDefaultMaterialDoc } from './defaults';
import { createEmptyAnimDoc, sheetCellOffset } from './graphAnimation';
import { distortionMatrix, distortionStageFields } from './graphDistortion';
import { bakeColorWaveFrames, bakeWaveKeys, sampleHermite, waveValue } from './graphWave';
import type { GraphDistortionNode, GraphFlipbookSheetNode, GraphWaveNode } from './nodes/texture';
import type { GraphCompileContext, GraphEdge, GraphNode, GxAnimTimebase, GxMaterialDoc, ShaderGraph } from './types';

function wire(nodes: GraphNode[], edges: Array<[string, string, string, string]>): ShaderGraph {
  return {
    version: 2,
    nodes,
    edges: edges.map(([from, socket, to, input], index): GraphEdge => ({ id: `e${index}`, from: { node: from, socket }, to: { node: to, socket: input } })),
  };
}

const at = { x: 0, y: 0 };
const course: GxAnimTimebase = { canCreateFiles: true, files: [] };
const ctx = (timebase: GxAnimTimebase = course): GraphCompileContext => ({ animations: createEmptyAnimDoc(), timebase });

function material(samplers = 1): GxMaterialDoc {
  const doc = createDefaultMaterialDoc('m', samplers);
  doc.konstColors = [
    { r: 1, g: 0, b: 0, a: 1 },
    { r: 0, g: 0, b: 1, a: 1 },
    { r: 1, g: 1, b: 1, a: 1 },
    { r: 1, g: 1, b: 1, a: 1 },
  ];
  return doc;
}

const wave = (extra: Partial<GraphWaveNode> = {}): GraphWaveNode => ({ id: 'w', type: 'wave', shape: 'sine', period: 1, phase: 0, min: 0, max: 1, ...at, ...extra });

describe('foldWaves: a wave feeding a colour becomes one animated konst read', () => {
  // Lerp(Colour 1, Colour 2, Wave) x Texture -> Material.
  const graph = wire(
    [
      wave(),
      { id: 'k1', type: 'constant', slot: 0, ...at },
      { id: 'k2', type: 'constant', slot: 1, ...at },
      { id: 'l', type: 'lerp', ...at },
      { id: 't', type: 'texture', sampler: 0, texCoord: 0, ...at },
      { id: 'm', type: 'multiply', ...at },
      { id: 'o', type: 'output', ...at },
    ],
    [['k1', 'rgb', 'l', 'a'], ['k2', 'rgb', 'l', 'b'], ['w', 'out', 'l', 't'], ['l', 'out', 'm', 'a'], ['t', 'rgb', 'm', 'b'], ['m', 'out', 'o', 'color'], ['t', 'alpha', 'o', 'alpha']],
  );

  it('costs no stage for the lerp and bakes it into a free colour slot', () => {
    const compiled = compileShaderGraph(graph, material(), ctx());
    expect(compiled.ok).toBe(true);
    expect(compiled.tevStages).toHaveLength(1);
    const stage = compiled.tevStages[0];
    expect([stage.colorInA, stage.colorInB, stage.colorInC, stage.colorInD]).toContain(GX.CC.KONST);
    // Colour 1 and 2 are the Colour nodes'; the allocator hands waves the top slot first.
    const slot = stage.konstColorSel - GX.KonstColorSel.KCSEL_K0;
    expect(slot).toBe(3);
    const entry = compiled.animations!.color[7 + slot]!;
    expect(entry.duration).toBe(60);
    expect(entry.loop).toBe(true);
    expect(entry.mask).toBe(0x000000ff);
    expect(entry.frames).toHaveLength(61);
    // Frame 15 is a quarter cycle: halfway between red and blue.
    const quarter = entry.frames[15];
    expect(Math.abs(((quarter >>> 24) & 0xff) - 128)).toBeLessThanOrEqual(1);
    expect(Math.abs(((quarter >>> 8) & 0xff) - 128)).toBeLessThanOrEqual(1);
    expect(entry.frames[0] >>> 8).toBe(0xff0000);
    expect(entry.frames[30] >>> 8).toBe(0x0000ff);
    expect(compiled.bakedValues).toMatchObject({ w: { konstSlot: 3, frames: 60 }, l: { konstSlot: 3, frames: 60 } });
    expect(compiled.konstColors![3]).toMatchObject({ r: 1, g: 0, b: 0 });
    expect(compiled.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
  });

  it('bakes an alpha-only wave into the alpha half', () => {
    const fade = wire(
      [wave({ min: 0.25, max: 1 }), { id: 't', type: 'texture', sampler: 0, texCoord: 0, ...at }, { id: 'm', type: 'multiply', ...at }, { id: 'o', type: 'output', ...at }],
      [['t', 'alpha', 'm', 'a'], ['w', 'out', 'm', 'b'], ['t', 'rgb', 'o', 'color'], ['m', 'out', 'o', 'alpha']],
    );
    const compiled = compileShaderGraph(fade, material(), ctx());
    expect(compiled.ok).toBe(true);
    const stage = compiled.tevStages[0];
    expect([stage.alphaInA, stage.alphaInB, stage.alphaInC, stage.alphaInD]).toContain(GX.CA.KONST);
    const slot = (stage.konstAlphaSel - GX.KonstAlphaSel.KASEL_K0_A);
    const entry = compiled.animations!.color[7 + slot]!;
    expect(entry.mask).toBe(0xffffff00);
    expect(entry.frames[0] & 0xff).toBe(64);
    expect(entry.frames[30] & 0xff).toBe(255);
  });

  it('rounds the period so the loop is seamless, and pins it with loopFrames', () => {
    const compiled = compileShaderGraph({ ...graph, nodes: graph.nodes.map((node) => (node.id === 'w' ? wave({ period: 0.7 }) : node)) }, material(), ctx());
    expect(compiled.animations!.color[10]!.duration).toBe(42);
    const pinned = compileShaderGraph({ ...graph, nodes: graph.nodes.map((node) => (node.id === 'w' ? wave({ period: 1, loopFrames: 120 }) : node)) }, material(), ctx());
    expect(pinned.animations!.color[10]!.duration).toBe(120);
  });

  it('leaves a graph without waves alone', () => {
    const plain = wire([{ id: 'k', type: 'constant', slot: 0, ...at }, { id: 'o', type: 'output', ...at }], [['k', 'rgb', 'o', 'color']]);
    const compiled = compileShaderGraph(plain, material(), ctx());
    expect(compiled.bakedValues).toBeUndefined();
    expect(compiled.konstColors).toBeUndefined();
  });

  it('still compiles without a context: the konst read, no animation', () => {
    const compiled = compileShaderGraph(graph, material());
    expect(compiled.ok).toBe(true);
    expect(compiled.tevStages[0].konstColorSel).toBe(GX.KonstColorSel.KCSEL_K3);
    expect(compiled.animations).toBeUndefined();
  });
});

describe('a Wave on a Panner\'s or Rotator\'s time', () => {
  const chain = (time: GraphNode, mover: GraphNode): ShaderGraph => wire(
    [
      { id: 'c', type: 'texCoord', source: { kind: 'uvSet', set: 0 }, tilingU: 1, tilingV: 1, offsetU: 0.5, offsetV: 0, rotation: 0, ...at },
      mover,
      time,
      { id: 't', type: 'texture', sampler: 0, texCoord: 0, ...at },
      { id: 'o', type: 'output', ...at },
    ],
    [['c', 'uv', 'p', 'uv'], ['w', 'out', 'p', 'time'], ['p', 'uv', 't', 'uv'], ['t', 'rgb', 'o', 'color'], ['t', 'alpha', 'o', 'alpha']],
  );

  it('swings the offset by the speed times the wave', () => {
    const graph = chain(wave({ shape: 'smooth', period: 100 / 60, min: -1, max: 1 }), { id: 'p', type: 'panner', speedU: 0.1, speedV: 0, ...at });
    const compiled = compileShaderGraph(graph, material(), ctx());
    expect(compiled.ok).toBe(true);
    const entry = compiled.animations!.texSrt[0]!;
    expect(entry.duration).toBe(100);
    expect(entry.translateS.kind).toBe('keys');
    const keys = (entry.translateS as { keys: Array<{ frame: number; value: number; tangent: number }> }).keys;
    expect(keys).toEqual(bakeWaveKeys({ shape: 'smooth', period: 100 / 60, phase: 0 }, { min: 0.4, max: 0.6 }, 100));
    expect(entry.translateT).toEqual({ kind: 'constant', value: 0 });
    expect(compiled.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    // No "not wired" warning for the wave.
    expect(compiled.diagnostics.some((d) => d.nodeId === 'w')).toBe(false);
  });

  it('rocks a Rotator back and forth', () => {
    const graph = chain(wave({ period: 2, min: -1, max: 1 }), { id: 'p', type: 'rotator', speed: 15, ...at });
    const compiled = compileShaderGraph(graph, material(), ctx());
    const entry = compiled.animations!.texSrt[0]!;
    expect(entry.duration).toBe(120);
    const keys = (entry.rotation as { keys: Array<{ frame: number; value: number; tangent: number }> }).keys;
    expect(sampleHermite(keys, 60)).toBeCloseTo(15, 3);
    expect(sampleHermite(keys, 0)).toBeCloseTo(-15, 3);
  });

  it('refuses anything but a Wave on the clock', () => {
    const graph = chain({ id: 'w', type: 'constant', slot: 0, ...at } as GraphNode, { id: 'p', type: 'panner', speedU: 0.1, speedV: 0, ...at });
    const compiled = compileShaderGraph(graph, material(), ctx());
    expect(compiled.ok).toBe(false);
  });

  it('regenerates when the wave changes, and only then', () => {
    const a = compileShaderGraph(chain(wave({ period: 1 }), { id: 'p', type: 'panner', speedU: 0.1, speedV: 0, ...at }), material(), ctx());
    const b = compileShaderGraph(chain(wave({ period: 2 }), { id: 'p', type: 'panner', speedU: 0.1, speedV: 0, ...at }), material(), ctx());
    expect(a.animations!.texSrt[0]!.duration).toBe(60);
    expect(b.animations!.texSrt[0]!.duration).toBe(120);
  });
});

describe('Animated colour, Wave mode', () => {
  it('bakes the two colours by the wave, on whole cycles', () => {
    const red = { r: 1, g: 0, b: 0, a: 1 };
    const blue = { r: 0, g: 0, b: 1, a: 1 };
    const graph = wire(
      [
        { id: 'a', type: 'animatedColor', target: { kind: 'konst', slot: 0 }, duration: 100, loop: true, keys: [{ frame: 0, color: red }, { frame: 100, color: blue }], animateRgb: true, animateAlpha: false, wave: { shape: 'triangle', period: 1.5, phase: 0 }, ...at } as GraphNode,
        { id: 'o', type: 'output', ...at },
      ],
      [['a', 'rgb', 'o', 'color']],
    );
    const compiled = compileShaderGraph(graph, material(), ctx());
    const entry = compiled.animations!.color[7]!;
    expect(entry.duration).toBe(90);
    expect(entry.frames).toEqual(bakeColorWaveFrames({ shape: 'triangle', period: 1.5, phase: 0 }, red, blue, 90));
    expect(entry.mask).toBe(0x000000ff);
  });
});

describe('Flipbook sheet', () => {
  const sheet = (extra: Partial<GraphFlipbookSheetNode> = {}): GraphFlipbookSheetNode => ({
    id: 's', type: 'flipbookSheet', columns: 4, rows: 2, frameCount: 8, startCell: 0, framesPerSecond: 8, loop: true, ...at, ...extra,
  });
  const graphOf = (node: GraphNode) => wire(
    [node, { id: 't', type: 'texture', sampler: 0, texCoord: 0, ...at }, { id: 'o', type: 'output', ...at }],
    [['s', 'uv', 't', 'uv'], ['t', 'rgb', 'o', 'color']],
  );

  it('tiles one cell and steps the offset from cell to cell', () => {
    const compiled = compileShaderGraph(graphOf(sheet()), material(), ctx());
    expect(compiled.ok).toBe(true);
    const entry = compiled.animations!.texSrt[0]!;
    expect(entry.duration).toBe(60);
    expect(entry.scaleS).toEqual({ kind: 'constant', value: Math.fround(0.25) });
    expect(entry.scaleT).toEqual({ kind: 'constant', value: 0.5 });
    const u = (entry.translateS as { keys: Array<{ frame: number; value: number; tangent: number }> }).keys;
    const v = (entry.translateT as { keys: Array<{ frame: number; value: number; tangent: number }> }).keys;
    const mode = material().texMatrixMode;
    // Cell 5 (column 1, row 1) shows from 37.5 frames on.
    expect(sampleHermite(u, 40)).toBeCloseTo(sheetCellOffset(mode, 4, 2, 1, 1).s, 6);
    expect(sampleHermite(v, 40)).toBeCloseTo(sheetCellOffset(mode, 4, 2, 1, 1).t, 6);
    expect(sampleHermite(u, 3)).toBeCloseTo(sheetCellOffset(mode, 4, 2, 0, 0).s, 6);
    expect(u.every((key) => key.tangent === 0)).toBe(true);
  });

  it('solves the cell offset for every matrix convention', () => {
    // u' = (u + column) / columns with noclip's texture matrices, rotation 0.
    for (const mode of ['maya', 'xsi', 'max'] as const) {
      const { s, t } = sheetCellOffset(mode, 4, 2, 3, 1);
      const sS = 1 / 4;
      const sT = 1 / 2;
      const uv = (u: number, v: number) => {
        if (mode === 'max') return [sS * (u - s - 0.5) + 0.5, sT * (v + t - 0.5) + 0.5];
        if (mode === 'maya') return [sS * (u - s), sT * v + sT * (t - 1) + 1];
        return [sS * u - sS * s, sT * (v + t - 1) + 1];
      };
      const [u0, v0] = uv(0, 0);
      expect(u0).toBeCloseTo(3 / 4, 9);
      expect(v0).toBeCloseTo(1 / 2, 9);
    }
  });
});

describe('Distortion', () => {
  const distortion = (extra: Partial<GraphDistortionNode> = {}): GraphDistortionNode => ({
    id: 'd', type: 'distortion', sampler: 1, texCoord: 0, strengthU: 4, strengthV: 4, angle: 0, centered: true, ...at, ...extra,
  });
  const graphOf = (node: GraphDistortionNode, mapChain: GraphNode[] = []) => {
    const edges: Array<[string, string, string, string]> = [['d', 'uv', 't', 'uv'], ['t', 'rgb', 'o', 'color']];
    for (let index = 0; index < mapChain.length; index++) {
      edges.push([mapChain[index].id, 'uv', index + 1 < mapChain.length ? mapChain[index + 1].id : 'd', index + 1 < mapChain.length ? 'uv' : 'mapUv']);
    }
    return wire([node, ...mapChain, { id: 't', type: 'texture', sampler: 0, texCoord: 0, ...at }, { id: 'o', type: 'output', ...at }], edges);
  };

  it('owns a fresh indirect stage and matrix and binds them on the texture\'s stage', () => {
    const compiled = compileShaderGraph(graphOf(distortion()), material(2), ctx());
    expect(compiled.ok).toBe(true);
    expect(compiled.materialPatch!.indTexStages).toEqual([{ texCoordId: 0, texMap: 1, scaleS: GX.IndTexScale._1, scaleT: GX.IndTexScale._1 }]);
    expect(compiled.materialPatch!.indMatrices![0]).toEqual(distortionMatrix({ strengthU: 4, strengthV: 4, angle: 0 }));
    expect(compiled.tevStages[0]).toMatchObject(distortionStageFields(0, 0, true));
    expect(compiled.usage.indTexStages).toEqual([0]);
  });

  it('gives a scrolling map its own generator and SRT0 entry', () => {
    const map: GraphNode[] = [
      { id: 'mc', type: 'texCoord', source: { kind: 'uvSet', set: 0 }, tilingU: 2, tilingV: 2, offsetU: 0, offsetV: 0, rotation: 0, ...at },
      { id: 'mp', type: 'panner', speedU: 0, speedV: 0.25, ...at },
    ];
    const compiled = compileShaderGraph(graphOf(distortion(), map), material(2), ctx());
    expect(compiled.ok).toBe(true);
    const generator = compiled.materialPatch!.indTexStages![0].texCoordId;
    expect(generator).not.toBe(compiled.tevStages[0].texCoordId);
    expect(compiled.animations!.texSrt[generator]).not.toBeNull();
    expect(compiled.diagnostics.some((d) => d.nodeId === 'mp' || d.nodeId === 'mc')).toBe(false);
  });

  it('shares one indirect stage between textures distorted by the same map', () => {
    const graph = wire(
      [
        distortion(),
        { ...distortion(), id: 'd2' },
        { id: 't', type: 'texture', sampler: 0, texCoord: 0, ...at },
        { id: 't2', type: 'texture', sampler: 2, texCoord: 0, ...at },
        { id: 'o', type: 'output', ...at },
      ],
      [['d', 'uv', 't', 'uv'], ['d2', 'uv', 't2', 'uv'], ['t', 'rgb', 'o', 'color'], ['t2', 'alpha', 'o', 'alpha']],
    );
    const compiled = compileShaderGraph(graph, material(3), ctx());
    expect(compiled.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(compiled.materialPatch!.indTexStages).toHaveLength(1);
  });

  it('drops what it owned once it is deleted', () => {
    const owner = material(2);
    owner.indTexStages = [{ texCoordId: 1, texMap: 1, scaleS: GX.IndTexScale._1, scaleT: GX.IndTexScale._1 }];
    owner.indMatrices = [distortionMatrix({ strengthU: 4, strengthV: 4, angle: 0 }), owner.indMatrices[1], owner.indMatrices[2]];
    owner.texGens = [owner.texGens[0], { ...owner.texGens[0], postMatrix: GX.PostTexGenMatrix.PTTEXMTX1 }];
    owner.tevStages = [{ ...owner.tevStages[0], ...distortionStageFields(0, 0, true) }];
    const plain = wire([{ id: 't', type: 'texture', sampler: 0, texCoord: 0, ...at }, { id: 'o', type: 'output', ...at }], [['t', 'rgb', 'o', 'color']]);
    const compiled = compileShaderGraph(plain, owner, ctx());
    expect(compiled.ok).toBe(true);
    expect(compiled.materialPatch!.indTexStages).toEqual([]);
    expect(compiled.materialPatch!.indMatrices![0]).toEqual({ m: [0, 0, 0, 0, 0, 0], scaleExp: -27 });
    expect(compiled.tevStages[0].indTexMatrix).toBe(GX.IndTexMtxID.OFF);
  });

  it('keeps an indirect setup a stage template still names, exactly', () => {
    const owner = material(2);
    owner.indTexStages = [{ texCoordId: 0, texMap: 1, scaleS: GX.IndTexScale._1, scaleT: GX.IndTexScale._1 }];
    owner.tevStages = [{ ...owner.tevStages[0], ...distortionStageFields(0, 0, true) }];
    const graph = wire(
      [{ id: 't', type: 'texture', sampler: 0, texCoord: 0, ...at }, { id: 'k', type: 'multiply', stageTemplate: owner.tevStages[0], ...at }, { id: 'o', type: 'output', ...at }],
      [['t', 'rgb', 'k', 'a'], ['k', 'out', 'o', 'color']],
    );
    const compiled = compileShaderGraph(graph, owner, ctx());
    expect(compiled.materialPatch!.indTexStages).toBeUndefined();
    expect(compiled.tevStages[0].indTexMatrix).toBe(GX.IndTexMtxID._0);
  });
});

describe('wave values', () => {
  it('match what the panner bake samples', () => {
    expect(waveValue({ shape: 'sine', period: 1, phase: 0 }, { min: 0, max: 1 }, 30)).toBeCloseTo(1, 9);
  });
});
