import { describe, expect, it } from 'vitest';
import type { CompiledShader, GxAnimKey, GxTexGenDoc, GxTexSrtAnimDoc } from '../../lib/gxMaterial';
import {
  addKey,
  colorAtFrame,
  compiledCoordinate,
  compiledMotion,
  coordinateChain,
  describeCoordinateChain,
  describeLoop,
  detectTangentPreset,
  evaluateKeys,
  flipbookPageAt,
  flipbookRate,
  formatSeconds,
  glyphPeriod,
  gradientCss,
  moveKey,
  normalizeColorKeys,
  pannerAngle,
  pannerSpeedLabel,
  removeKey,
  rescaleFrames,
  rescaleTrack,
  sampleTrack,
  samplingNodes,
  secondsToFrames,
  spaceFlipbook,
  sparklinePoints,
  texCoordSummary,
  trackSpeed,
  withTangentPreset,
} from './animationModel';
import type { EditorGraphNode, EditorShaderGraph } from './graphModel';

const keys = (...pairs: Array<[number, number]>): GxAnimKey[] => pairs.map(([frame, value]) => ({ frame, value, tangent: 0 }));

describe('time in words', () => {
  it('says seconds the way a person does', () => {
    expect(formatSeconds(720)).toBe('12 s');
    expect(formatSeconds(90)).toBe('1.5 s');
    expect(formatSeconds(15)).toBe('0.25 s');
    expect(describeLoop(720, true)).toBe('Loops every 12 s');
    expect(describeLoop(120, false)).toBe('Plays once, 2 s');
    expect(secondsToFrames(0.5)).toBe(30);
    expect(secondsToFrames(0)).toBe(1);
  });
});

describe('curves', () => {
  it('plays a Hermite curve the way NW4R does: held before the first key and after the last', () => {
    const linear = withTangentPreset(keys([0, 0], [100, 1]), 'linear');
    expect(evaluateKeys(linear, -5)).toBe(0);
    expect(evaluateKeys(linear, 50)).toBeCloseTo(0.5, 9);
    expect(evaluateKeys(linear, 25)).toBeCloseTo(0.25, 9);
    expect(evaluateKeys(linear, 500)).toBe(1);
    // Flat slopes ease in and out: still half way at the middle, but slower near the keys.
    const eased = keys([0, 0], [100, 1]);
    expect(evaluateKeys(eased, 50)).toBeCloseTo(0.5, 9);
    expect(evaluateKeys(eased, 10)).toBeLessThan(0.1);
  });

  it('samples a track for the sparkline and the plot, constants included', () => {
    expect(sampleTrack({ kind: 'constant', value: 3 }, 60, 3)).toEqual([3, 3, 3]);
    const samples = sampleTrack({ kind: 'keys', keys: withTangentPreset(keys([0, 0], [60, 2]), 'linear') }, 60, 3);
    expect(samples.map((value) => Math.round(value * 1000) / 1000)).toEqual([0, 1, 2]);
    expect(sparklinePoints([0, 1, 2], 64, 16)).toBe('0,16 32,8 64,0');
    expect(sparklinePoints([5, 5], 10, 10)).toBe('0,5 10,5');
  });

  it('sets slopes from the three presets and recognises them again', () => {
    const base = keys([0, 0], [60, 1], [120, 0]);
    const linear = withTangentPreset(base, 'linear');
    expect(linear.map((key) => key.tangent)).toEqual([1 / 60, -1 / 60, -1 / 60]);
    expect(detectTangentPreset(linear)).toBe('linear');
    const smooth = withTangentPreset(base, 'smooth');
    expect(smooth[1].tangent).toBe(0);
    expect(smooth[0].tangent).toBe(1 / 60);
    expect(detectTangentPreset(smooth)).toBe('smooth');
    expect(detectTangentPreset(withTangentPreset(base, 'ease'))).toBe('ease');
    // A retail scroll whose slope is a hair off the true one is hand-set ("Custom").
    expect(detectTangentPreset([{ frame: 0, value: 0, tangent: 0.001 }, { frame: 719, value: 1, tangent: 0.001 }])).toBeNull();
  });

  it('adds a key on the curve, keeping the preset the track follows', () => {
    const linear = withTangentPreset(keys([0, 0], [100, 1]), 'linear');
    const added = addKey(linear, 50);
    expect(added.map((key) => key.frame)).toEqual([0, 50, 100]);
    expect(added[1].value).toBeCloseTo(0.5, 9);
    expect(detectTangentPreset(added)).toBe('linear');
    // On an existing frame it sets that key's value instead of adding a second one there.
    expect(addKey(linear, 100, 3).map((key) => [key.frame, key.value])).toEqual([[0, 0], [100, 3]]);
  });

  it('moves a key, keeping the keys sorted and never stacking two on one frame', () => {
    const base = keys([0, 0], [50, 1], [100, 0]);
    const moved = moveKey(base, 1, 120, 2);
    expect(moved.keys.map((key) => key.frame)).toEqual([0, 100, 120]);
    expect(moved.index).toBe(2);
    expect(moved.keys[2].value).toBe(2);
    const blocked = moveKey(base, 1, 100, 1);
    expect(new Set(blocked.keys.map((key) => key.frame)).size).toBe(3);
    expect(moveKey(base, 1, -20, 1).keys[0].frame).toBe(0);
    expect(moveKey(base, 1, -20, 1).keys.every((key) => key.frame >= 0)).toBe(true);
  });

  it('removes a key but never the last one', () => {
    expect(removeKey(keys([0, 0], [60, 1]), 0)).toEqual(keys([60, 1]).map((key) => ({ ...key, tangent: 0 })));
    expect(removeKey(keys([0, 0]), 0)).toHaveLength(1);
  });

  it('stretches a clip without changing its shape', () => {
    const linear = withTangentPreset(keys([0, 0], [60, 1]), 'linear');
    const stretched = rescaleTrack({ kind: 'keys', keys: linear }, 2);
    expect(stretched).toEqual({ kind: 'keys', keys: [{ frame: 0, value: 0, tangent: 1 / 120 }, { frame: 120, value: 1, tangent: 1 / 120 }] });
    expect(rescaleTrack({ kind: 'constant', value: 4 }, 2)).toEqual({ kind: 'constant', value: 4 });
    expect(rescaleFrames([{ frame: 30, texture: 'a' }], 0.5)).toEqual([{ frame: 15, texture: 'a' }]);
  });

  it('measures the speed a track averages over the clip', () => {
    const scroll = { kind: 'keys' as const, keys: withTangentPreset(keys([0, 0], [600, 1]), 'linear') };
    expect(trackSpeed(scroll, 600)).toBeCloseTo(0.1, 9);
    expect(trackSpeed({ kind: 'constant', value: 2 }, 600)).toBe(0);
  });
});

describe('coordinate cards', () => {
  const texCoord = (fields: Partial<Extract<EditorGraphNode, { type: 'texCoord' }>> = {}): Extract<EditorGraphNode, { type: 'texCoord' }> => ({
    id: 'uv', type: 'texCoord', x: 0, y: 0, source: { kind: 'uvSet', set: 0 }, tilingU: 1, tilingV: 1, offsetU: 0, offsetV: 0, rotation: 0, ...fields,
  });

  it('says where a coordinate comes from and how it is tiled', () => {
    expect(texCoordSummary(texCoord())).toBe('UV set 1');
    expect(texCoordSummary(texCoord({ tilingU: 2, tilingV: 2 }))).toBe('UV set 1 · ×2 tiling');
    expect(texCoordSummary(texCoord({ tilingU: 2, tilingV: 4, source: { kind: 'uvSet', set: 1 } }))).toBe('UV set 2 · ×2/4 tiling');
    expect(texCoordSummary(texCoord({ source: { kind: 'reflection' }, rotation: 90 }))).toBe('Reflection (shiny) · 90°');
    expect(texCoordSummary(texCoord({ source: { kind: 'projection' }, offsetU: 0.5 }))).toBe('Projected · offset');
  });

  it('says a scroll speed and points its arrow the way it goes', () => {
    expect(pannerSpeedLabel(0.1, 0)).toBe('0.1 tiles/s →');
    expect(pannerSpeedLabel(0, 0.25)).toBe('0.25 tiles/s ↓');
    expect(pannerSpeedLabel(0.1, -0.05)).toBe('0.1 / -0.05 tiles/s');
    expect(pannerSpeedLabel(0, 0)).toBe('still');
    expect(pannerAngle(1, 0)).toBe(0);
    expect(pannerAngle(0, 1)).toBe(90);
    expect(pannerAngle(-1, 0)).toBe(180);
  });

  it('times the card glyph by the speed, within readable bounds', () => {
    expect(glyphPeriod(0, 1)).toBe(0);
    expect(glyphPeriod(45, 360)).toBe(8);
    expect(glyphPeriod(180, 360)).toBe(2);
    expect(glyphPeriod(10000, 360)).toBe(0.4);
  });
});

/** Texture coordinate → Panner → Texture, and a Rotator feeding nothing. */
function chainGraph(): EditorShaderGraph {
  return {
    version: 2,
    nodes: [
      { id: 'uv', type: 'texCoord', x: 0, y: 0, source: { kind: 'uvSet', set: 0 }, tilingU: 2, tilingV: 2, offsetU: 0, offsetV: 0, rotation: 0 },
      { id: 'pan', type: 'panner', x: 0, y: 0, speedU: 0.1, speedV: 0 },
      { id: 'tex', type: 'texture', x: 0, y: 0, sampler: 1, texCoord: 0 },
      { id: 'spin', type: 'rotator', x: 0, y: 0, speed: 30 },
      { id: 'out', type: 'output', x: 0, y: 0 },
    ],
    edges: [
      { id: 'e0', from: { node: 'uv', socket: 'uv' }, to: { node: 'pan', socket: 'uv' } },
      { id: 'e1', from: { node: 'pan', socket: 'uv' }, to: { node: 'tex', socket: 'uv' } },
      { id: 'e2', from: { node: 'tex', socket: 'rgb' }, to: { node: 'out', socket: 'color' } },
    ],
  };
}

describe('coordinate chains', () => {
  it('walks up a texture\'s UV input, nearest node first', () => {
    expect(coordinateChain(chainGraph(), 'tex').map((node) => node.id)).toEqual(['pan', 'uv']);
    expect(coordinateChain(chainGraph(), 'uv')).toEqual([]);
  });

  it('describes the chain from the source out, and an empty one as the mesh\'s UVs', () => {
    const graph = chainGraph();
    expect(describeCoordinateChain(coordinateChain(graph, 'tex'), 0)).toEqual([
      { nodeId: 'uv', text: 'UV set 1 · ×2 tiling' },
      { nodeId: 'pan', text: 'Scrolls 0.1 tiles/s →' },
    ]);
    expect(describeCoordinateChain([], 2)).toEqual([{ nodeId: null, text: 'UV set 3, as the mesh has it' }]);
  });

  it('finds the textures a coordinate node feeds, through the rest of the chain', () => {
    expect(samplingNodes(chainGraph(), 'uv').map((node) => node.id)).toEqual(['tex']);
    expect(samplingNodes(chainGraph(), 'spin')).toEqual([]);
  });
});

describe('what the compiler chose', () => {
  const texGen = (source: number): GxTexGenDoc => ({ type: 1 as never, source: source as never, matrix: 33 as never, normalize: false, postMatrix: 125 as never });
  const scroll: GxTexSrtAnimDoc = {
    duration: 600,
    loop: true,
    texMatrixMode: 'maya',
    scaleS: { kind: 'constant', value: 1 },
    scaleT: { kind: 'constant', value: 1 },
    rotation: { kind: 'constant', value: 0 },
    translateS: { kind: 'keys', keys: withTangentPreset(keys([0, 0], [600, 1]), 'linear') },
    translateT: { kind: 'constant', value: 0 },
  };
  // The texture binds generator 1, so its matrix, map mode and animation slot are all index 1.
  const compiled = (bound: Record<string, number> = { tex: 1 }): CompiledShader => ({
    ok: true,
    tevStages: [{ texMap: 1, texCoordId: 1 } as never],
    materialPatch: { texGens: [texGen(4), texGen(5)], texSrts: [], samplers: [{ mapMode: 'texcoord' } as never, { mapMode: 'envCamera' } as never] },
    animations: { texSrt: [null, scroll], pattern: [], color: [] },
    textureCoordinates: bound,
    diagnostics: [],
    usage: { samplers: [], texCoords: [], channels: [], konstColors: [], registers: [], indTexStages: [] },
  });

  it('follows the chain to the generator the texture binds, and the animation in the same slot', () => {
    expect(compiledCoordinate(chainGraph(), 'pan', compiled())).toMatchObject({ index: 1, mapMode: 'envCamera', texGen: { source: 5 } });
    expect(compiledCoordinate(chainGraph(), 'tex', compiled())).toMatchObject({ index: 1 });
    expect(compiledMotion(chainGraph(), 'pan', compiled())).toBe(scroll);
    expect(compiledMotion(chainGraph(), 'uv', compiled())).toBe(scroll);
  });

  it('has nothing to say for a still generator, a node that feeds nothing, or no compile', () => {
    expect(compiledMotion(chainGraph(), 'pan', compiled({ tex: 0 }))).toBeNull();
    expect(compiledMotion(chainGraph(), 'spin', compiled())).toBeNull();
    expect(compiledMotion(chainGraph(), 'pan', compiled({}))).toBeNull();
    expect(compiledMotion(chainGraph(), 'pan', null)).toBeNull();
    expect(compiledMotion(chainGraph(), 'pan', { ...compiled(), ok: false })).toBeNull();
  });
});

describe('colour over time', () => {
  const red = { r: 1, g: 0, b: 0, a: 1 };
  const blue = { r: 0, g: 0, b: 1, a: 0 };

  it('fades linearly between stops, like the baked frames', () => {
    expect(colorAtFrame([{ frame: 0, color: red }, { frame: 100, color: blue }], 50)).toEqual({ r: 0.5, g: 0, b: 0.5, a: 0.5 });
    expect(colorAtFrame([{ frame: 100, color: blue }, { frame: 0, color: red }], -1)).toEqual(red);
    expect(colorAtFrame([{ frame: 0, color: red }], 500)).toEqual(red);
  });

  it('draws the clip as a CSS gradient', () => {
    expect(gradientCss([{ frame: 60, color: blue }, { frame: 0, color: red }], 120)).toBe('linear-gradient(90deg, rgb(255 0 0) 0%, rgb(0 0 255) 50%)');
    expect(gradientCss([{ frame: 0, color: red }], 120)).toBe('linear-gradient(90deg, rgb(255 0 0) 0%, rgb(255 0 0) 100%)');
  });

  it('keeps stops sorted and inside the clip', () => {
    expect(normalizeColorKeys([{ frame: 200, color: red }, { frame: 10.4, color: blue }], 120).map((key) => key.frame)).toEqual([10, 120]);
  });
});

describe('flipbooks', () => {
  const pages = (...frames: number[]) => frames.map((frame, index) => ({ frame, texture: `page${index}`, palette: '' }));

  it('knows which page shows when', () => {
    expect(flipbookPageAt(pages(0, 10, 20), 15)).toBe(1);
    expect(flipbookPageAt(pages(0, 10, 20), 99)).toBe(2);
  });

  it('reads an even spacing as images per second, and an uneven one as none', () => {
    expect(flipbookRate(pages(0, 10, 20), 30)).toBe(6);
    expect(flipbookRate(pages(0, 5, 20), 30)).toBeNull();
  });

  it('spaces the pages evenly, one pass per clip', () => {
    expect(spaceFlipbook(pages(0, 3, 50), 12)).toEqual({ frames: pages(0, 5, 10), duration: 15 });
  });
});
