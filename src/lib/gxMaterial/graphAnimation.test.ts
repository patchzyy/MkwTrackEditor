// Texture coordinates and material animation as graph nodes.
//
// Two promises are tested here. The compiler's: a coordinate chain, a flipbook and an animated
// colour lower to exactly the generator, texture matrix, layer and SRT0 / PAT0 / CLR0 entry they
// say, sharing and allocating the hardware's eight matrices sensibly. And the decompiler's: every
// retail material, with every animation the archive holds for it, comes back from
// `compile(decompile(m, a), m, { animations: a })` exactly — while still reading as Panners and
// Rotators wherever the file really is a constant-speed scroll or spin.

import { describe, expect, it } from 'vitest';
import * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import { compileShaderGraph } from './shaderGraph';
import { animationMismatches, decompileShader, decompileShaderReport } from './decompile';
import { classifyTrack, colorKeys } from './decompileAnimation';
import {
  LOOP_SPEED_TOLERANCE,
  bakeColorAnimation,
  chooseLoopLength,
  createEmptyAnimDoc,
  offsetQuantum,
  sameData,
} from './graphAnimation';
import { createDefaultMaterialDoc, createDefaultTexGen } from './defaults';
import { acceptsInlineValue } from './graphLiterals';
import { defaultGraphNodeSize } from './graphLayout';
import { SHADER_GRAPH_PRESETS } from './presets';
import { listMaterialArchives, listMaterialsIn } from './materialFixtures.testdata';
import { decodeMaterial } from './archive';
import { applyMaterialAnimations, decodeMaterialAnimations } from './materialAnim';
import type {
  GraphCompileContext,
  GraphEdge,
  GraphNode,
  GxAnimTimebase,
  GxColorAnimDoc,
  GxMaterialAnimDoc,
  GxMaterialDoc,
  GxPatternAnimDoc,
  GxTexSrtAnimDoc,
  ShaderGraph,
} from './types';

const f32 = Math.fround;

function wire(nodes: GraphNode[], edges: Array<[string, string, string, string]>): ShaderGraph {
  return {
    version: 2,
    nodes,
    edges: edges.map(([from, socket, to, input], index): GraphEdge => ({ id: `e${index}`, from: { node: from, socket }, to: { node: to, socket: input } })),
  };
}

/** `texture(sampler) x vertex colour`, with `chain` (base first) wired into the texture's UV. */
function textured(chain: GraphNode[], sampler = 0): ShaderGraph {
  const links: Array<[string, string, string, string]> = [];
  for (let index = 1; index < chain.length; index++) links.push([chain[index - 1].id, 'uv', chain[index].id, 'uv']);
  if (chain.length > 0) links.push([chain[chain.length - 1].id, 'uv', 't', 'uv']);
  return wire(
    [
      ...chain,
      { id: 't', type: 'texture', sampler, texCoord: 0, x: 0, y: 0 },
      { id: 'v', type: 'vertexColor', channel: 0, x: 0, y: 0 },
      { id: 'm', type: 'multiply', x: 0, y: 0 },
      { id: 'ma', type: 'multiply', x: 0, y: 0 },
      { id: 'o', type: 'output', x: 0, y: 0 },
    ],
    [...links, ['t', 'rgb', 'm', 'a'], ['v', 'rgb', 'm', 'b'], ['t', 'alpha', 'ma', 'a'], ['v', 'alpha', 'ma', 'b'], ['m', 'out', 'o', 'color'], ['ma', 'out', 'o', 'alpha']],
  );
}

const uv0 = (extra: Partial<Extract<GraphNode, { type: 'texCoord' }>> = {}): GraphNode => ({
  id: 'c', type: 'texCoord', source: { kind: 'uvSet', set: 0 }, tilingU: 1, tilingV: 1, offsetU: 0, offsetV: 0, rotation: 0, x: 0, y: 0, ...extra,
} as GraphNode);

function context(timebase?: GxAnimTimebase, animations: GxMaterialAnimDoc = createEmptyAnimDoc()): GraphCompileContext {
  return timebase ? { animations, timebase } : { animations };
}

const courseFiles = (...files: Array<[string, number, boolean?]>): GxAnimTimebase => ({
  canCreateFiles: true,
  files: files.map(([name, duration, loop]) => ({ kind: 'srt0' as const, name, duration, loop: loop ?? true, materials: [] })),
});

const objectFiles = (...files: Array<[string, number]>): GxAnimTimebase => ({
  canCreateFiles: false,
  files: files.map(([name, duration]) => ({ kind: 'srt0' as const, name, duration, loop: true, materials: [] })),
});

function linear(start: number, delta: number, frames: number) {
  const slope = f32(delta / frames);
  return { kind: 'keys' as const, keys: [{ frame: 0, value: f32(start), tangent: slope }, { frame: frames, value: f32(start + delta), tangent: slope }] };
}

function srtEntry(duration: number, tracks: Partial<GxTexSrtAnimDoc>, extra: Partial<GxTexSrtAnimDoc> = {}): GxTexSrtAnimDoc {
  return {
    duration,
    loop: true,
    scaleS: { kind: 'constant', value: 1 },
    scaleT: { kind: 'constant', value: 1 },
    rotation: { kind: 'constant', value: 0 },
    translateS: { kind: 'constant', value: 0 },
    translateT: { kind: 'constant', value: 0 },
    texMatrixMode: 'maya',
    ...tracks,
    ...extra,
  };
}

describe('compiling texture coordinates', () => {
  const material = createDefaultMaterialDoc('m', 1);

  it.each(['scrolling', 'pulse'])('warns about %s when there is no animation file of that kind', (id) => {
    const look = SHADER_GRAPH_PRESETS.find((entry) => entry.id === id)!;
    const object = compileShaderGraph(look.graph, material, context(objectFiles()));
    expect(object.ok).toBe(true);
    expect(object.diagnostics.filter((entry) => entry.message.includes('may not play in game'))).toHaveLength(1);
    const course = compileShaderGraph(look.graph, material, context(courseFiles()));
    expect(course.diagnostics.some((entry) => entry.message.includes('may not play in game'))).toBe(false);
  });

  it('compiles TEV only, with no material patch, when there is no context', () => {
    const compiled = compileShaderGraph(textured([]), material);
    expect(compiled.ok).toBe(true);
    expect(compiled.materialPatch).toBeUndefined();
    expect(compiled.animations).toBeUndefined();
  });

  it('reads an unwired UV input as the texture\'s UV set, untransformed, reusing the generator there', () => {
    const compiled = compileShaderGraph(textured([]), material, context());
    expect(compiled.ok).toBe(true);
    expect(compiled.diagnostics).toEqual([]);
    expect(compiled.materialPatch).toEqual({ texGens: material.texGens, texSrts: material.texSrts, samplers: material.samplers });
    expect(compiled.animations).toEqual(createEmptyAnimDoc());
    expect(compiled.textureCoordinates).toEqual({ t: 0 });
    expect(compiled.tevStages).toEqual(compileShaderGraph(textured([]), material).tevStages);
  });

  it('turns a reflection coordinate into an env-camera generator, matrix and layer mapping', () => {
    const compiled = compileShaderGraph(textured([uv0({ source: { kind: 'reflection' }, tilingU: 2, rotation: 30 })]), material, context());
    expect(compiled.ok).toBe(true);
    const patch = compiled.materialPatch!;
    expect(patch.texGens[0]).toEqual({ type: GX.TexGenType.MTX3x4, source: GX.TexGenSrc.NRM, matrix: GX.TexGenMatrix.TEXMTX0, normalize: true, postMatrix: GX.PostTexGenMatrix.PTTEXMTX0 });
    expect(patch.samplers[0].mapMode).toBe('envCamera');
    expect(patch.texSrts[0]).toEqual({ scaleS: 2, scaleT: 1, rotation: 30, translateS: 0, translateT: 0, refCamera: -1, refLight: -1 });
    expect(compiled.animations!.texSrt[0]).toBeNull();
  });

  it('scrolls with a Panner on the shortest seamless loop: whole tiles, tangent equal to the slope', () => {
    const compiled = compileShaderGraph(textured([uv0({ offsetV: 0.5 }), { id: 'p', type: 'panner', speedU: 0, speedV: 0.25, x: 0, y: 0 }]), material, context());
    expect(compiled.diagnostics).toEqual([]);
    expect(compiled.animations!.texSrt[0]).toEqual(srtEntry(240, { translateT: linear(0.5, 1, 240), translateS: { kind: 'constant', value: 0 } }));
    // The static SRT is what shows when the animation is not playing: the start of the scroll.
    expect(compiled.materialPatch!.texSrts[0].translateT).toBe(0.5);
  });

  it('lands a scroll on a length a file in the archive already has, and names the file', () => {
    const compiled = compileShaderGraph(textured([uv0(), { id: 'p', type: 'panner', speedU: 0.25, speedV: 0, x: 0, y: 0 }]), material, context(courseFiles(['course', 480], ['course2', 333])));
    const entry = compiled.animations!.texSrt[0]!;
    expect(entry.duration).toBe(480);
    expect(entry.file).toBe('course');
    expect(entry.translateS).toEqual(linear(0, 2, 480));
  });

  it('measures whole tiles in texture repeats at a whole-number tiling', () => {
    expect(offsetQuantum(1)).toBe(1);
    expect(offsetQuantum(2)).toBe(0.5);
    expect(offsetQuantum(0.5)).toBe(2);
    expect(offsetQuantum(3.3)).toBe(1);
    // At tiling 2 half a unit of offset is a whole repeat, so a quarter unit a second loops in 2 s.
    const compiled = compileShaderGraph(textured([uv0({ tilingU: 2 }), { id: 'p', type: 'panner', speedU: 0.25, speedV: 0, x: 0, y: 0 }]), material, context());
    expect(compiled.animations!.texSrt[0]!.duration).toBe(120);
  });

  it('rounds the speed to the object archive\'s own animation length, and says what it became', () => {
    const compiled = compileShaderGraph(textured([uv0(), { id: 'p', type: 'panner', speedU: 0.25, speedV: 0, x: 0, y: 0 }]), material, context(objectFiles(['itembox', 250])));
    const entry = compiled.animations!.texSrt[0]!;
    expect(entry.duration).toBe(250);
    expect(entry.file).toBe('itembox');
    expect(entry.translateS).toEqual(linear(0, 1, 250));
    const warning = compiled.diagnostics.find((entry) => entry.nodeId === 'p');
    expect(warning?.severity).toBe('warning');
    expect(warning?.message).toMatch(/rounded to 0\.24 tiles per second/);
    expect(compiled.ok).toBe(true);
  });

  it('keeps the speed and says the loop jumps when rounding would change it too much', () => {
    const compiled = compileShaderGraph(textured([uv0(), { id: 'p', type: 'panner', speedU: 0.25, speedV: 0, x: 0, y: 0, loopFrames: 100 }]), material, context());
    const entry = compiled.animations!.texSrt[0]!;
    expect(entry.duration).toBe(100);
    expect(entry.translateS).toEqual(linear(0, 0.25 * 100 / 60, 100));
    expect(compiled.diagnostics.some((entry) => /jumps back/.test(entry.message))).toBe(true);
  });

  it('honours loopFrames, rounding the speed to whole tiles in it', () => {
    const exact = compileShaderGraph(textured([uv0(), { id: 'p', type: 'panner', speedU: 0.25, speedV: 0, x: 0, y: 0, loopFrames: 480 }]), material, context());
    expect(exact.animations!.texSrt[0]!.duration).toBe(480);
    expect(exact.diagnostics).toEqual([]);
    const rounded = compileShaderGraph(textured([uv0(), { id: 'p', type: 'panner', speedU: 0.25, speedV: 0, x: 0, y: 0, loopFrames: 250 }]), material, context());
    expect(rounded.animations!.texSrt[0]!.translateS).toEqual(linear(0, 1, 250));
    expect(rounded.diagnostics.find((entry) => entry.nodeId === 'p')?.message).toMatch(/to loop seamlessly in 250 frames/);
  });

  it('spins with a Rotator in whole turns', () => {
    const compiled = compileShaderGraph(textured([uv0({ rotation: 10 }), { id: 'r', type: 'rotator', speed: 90, x: 0, y: 0 }]), material, context());
    expect(compiled.diagnostics).toEqual([]);
    expect(compiled.animations!.texSrt[0]).toEqual(srtEntry(240, { rotation: linear(10, 360, 240) }));
  });

  it('chooses one length for a Panner and a Rotator in the same chain', () => {
    const choice = chooseLoopLength([{ rate: 0.5 / 60, quantum: 1 }, { rate: 45 / 60, quantum: 360 }], [], { canCreate: true });
    expect(choice.frames).toBe(480);
    expect(choice.counts).toEqual([4, 1]);
    expect(choice.error).toBeLessThanOrEqual(LOOP_SPEED_TOLERANCE);
  });

  it('plays a UV animation\'s tracks as given, filling the rest from the static values and the Panner', () => {
    const scale = { kind: 'keys' as const, keys: [{ frame: 0, value: 1, tangent: 0 }, { frame: 30, value: 2, tangent: 0 }, { frame: 60, value: 1, tangent: 0 }] };
    const graph = textured([
      uv0({ tilingV: 3, rotation: 5 }),
      { id: 'k', type: 'uvAnimation', duration: 60, loop: true, tracks: { scaleU: scale }, x: 0, y: 0 },
      { id: 'p', type: 'panner', speedU: 1, speedV: 0, x: 0, y: 0 },
    ]);
    const compiled = compileShaderGraph(graph, material, context());
    expect(compiled.diagnostics).toEqual([]);
    expect(compiled.animations!.texSrt[0]).toEqual(srtEntry(60, {
      scaleS: scale,
      scaleT: { kind: 'constant', value: 3 },
      rotation: { kind: 'constant', value: 5 },
      translateS: linear(0, 1, 60),
    }));
  });

  it('warns when two nodes drive the same component, and lets the one nearer the texture win', () => {
    const offset = { kind: 'keys' as const, keys: [{ frame: 0, value: 0, tangent: 0 }, { frame: 60, value: 0.5, tangent: 0 }] };
    const graph = textured([
      uv0(),
      { id: 'p', type: 'panner', speedU: 1, speedV: 0, x: 0, y: 0 },
      { id: 'k', type: 'uvAnimation', duration: 60, loop: true, tracks: { offsetU: offset }, x: 0, y: 0 },
    ]);
    const compiled = compileShaderGraph(graph, material, context());
    expect(compiled.ok).toBe(true);
    expect(compiled.diagnostics.find((entry) => entry.nodeId === 'k')?.message).toMatch(/both drive the U offset/);
    expect(compiled.animations!.texSrt[0]!.translateS).toEqual(offset);
  });

  it('refuses a colour wired into a UV input and a coordinate wired into a colour input', () => {
    const intoUv = wire(
      [{ id: 'v', type: 'vertexColor', channel: 0, x: 0, y: 0 }, { id: 't', type: 'texture', sampler: 0, texCoord: 0, x: 0, y: 0 }, { id: 'o', type: 'output', x: 0, y: 0 }],
      [['v', 'rgb', 't', 'uv'], ['t', 'rgb', 'o', 'color']],
    );
    expect(compileShaderGraph(intoUv, material, context()).diagnostics.some((entry) => entry.severity === 'error' && /not a texture coordinate/.test(entry.message))).toBe(true);
    const intoColor = wire([uv0(), { id: 'o', type: 'output', x: 0, y: 0 }], [['c', 'uv', 'o', 'color']]);
    expect(compileShaderGraph(intoColor, material, context()).diagnostics.some((entry) => entry.severity === 'error' && /makes a texture coordinate/.test(entry.message))).toBe(true);
    expect(acceptsInlineValue({ type: 'texture' }, 'uv')).toBe(false);
  });

  it('carries an indirect warp anywhere in the chain onto the stage', () => {
    const doc = createDefaultMaterialDoc('m', 2);
    doc.indTexStages = [{ texCoordId: 1, texMap: 1, scaleS: GX.IndTexScale._1, scaleT: GX.IndTexScale._1 }];
    const graph = textured([
      uv0(),
      { id: 'w', type: 'indirectWarp', indStage: 0, matrix: GX.IndTexMtxID._0, format: GX.IndTexFormat._8, bias: GX.IndTexBiasSel.STU, wrapS: GX.IndTexWrap.OFF, wrapT: GX.IndTexWrap.OFF, addPrevious: false, x: 0, y: 0 },
      { id: 'p', type: 'panner', speedU: 0.25, speedV: 0, x: 0, y: 0 },
    ]);
    const compiled = compileShaderGraph(graph, doc, context());
    expect(compiled.ok).toBe(true);
    expect(compiled.tevStages[0].indTexMatrix).toBe(GX.IndTexMtxID._0);
    expect(compiled.animations!.texSrt[0]!.duration).toBe(240);
    // The indirect stage's own generator is not the graph's: it stays as it was.
    expect(compiled.materialPatch!.texGens[1]).toEqual(doc.texGens[1]);
  });
});

describe('allocating generators and texture matrices', () => {
  /** Two textures, each with its own chain, in two stages. */
  function twoTextures(first: GraphNode[], second: GraphNode[], samplers: [number, number] = [0, 1]): ShaderGraph {
    const rename = (chain: GraphNode[], suffix: string) => chain.map((node) => ({ ...node, id: `${node.id}${suffix}` }) as GraphNode);
    const a = rename(first, '1');
    const b = rename(second, '2');
    const links: Array<[string, string, string, string]> = [];
    for (const [chain, target] of [[a, 't1'], [b, 't2']] as const) {
      for (let index = 1; index < chain.length; index++) links.push([chain[index - 1].id, 'uv', chain[index].id, 'uv']);
      if (chain.length > 0) links.push([chain[chain.length - 1].id, 'uv', target, 'uv']);
    }
    return wire(
      [
        ...a, ...b,
        { id: 't1', type: 'texture', sampler: samplers[0], texCoord: 0, x: 0, y: 0 },
        { id: 't2', type: 'texture', sampler: samplers[1], texCoord: 0, x: 0, y: 0 },
        { id: 'base', type: 'add', x: 0, y: 0 },
        { id: 'mix', type: 'lerp', x: 0, y: 0 },
        { id: 'o', type: 'output', x: 0, y: 0 },
      ],
      [...links, ['t1', 'rgb', 'base', 'a'], ['base', 'out', 'mix', 'a'], ['t2', 'rgb', 'mix', 'b'], ['mix', 'out', 'o', 'color'], ['t1', 'alpha', 'o', 'alpha']],
    );
  }
  const pan = (speedU: number): GraphNode => ({ id: 'p', type: 'panner', speedU, speedV: 0, x: 0, y: 0 });

  it('shares one generator and one matrix between textures fed by identical chains', () => {
    const doc = createDefaultMaterialDoc('m', 2);
    const compiled = compileShaderGraph(twoTextures([uv0(), pan(0.5)], [uv0(), pan(0.5)]), doc, context());
    expect(compiled.ok).toBe(true);
    expect(compiled.textureCoordinates).toEqual({ t1: 0, t2: 0 });
    expect(compiled.animations!.texSrt.filter((entry) => entry !== null)).toHaveLength(1);
    // Generator 1, which nothing reads, is kept as it was.
    expect(compiled.materialPatch!.texGens).toEqual(doc.texGens);
  });

  it('gives textures with different chains their own generators', () => {
    const doc = createDefaultMaterialDoc('m', 2);
    const compiled = compileShaderGraph(twoTextures([uv0(), pan(0.5)], [uv0(), pan(-1)]), doc, context());
    expect(compiled.textureCoordinates).toEqual({ t1: 0, t2: 1 });
    expect(compiled.tevStages.map((stage) => stage.texCoordId)).toEqual([0, 1]);
    expect(compiled.animations!.texSrt[0]!.translateS).toEqual(linear(0, 1, 120));
    expect(compiled.animations!.texSrt[1]!.translateS).toEqual(linear(0, -1, 60));
  });

  it('grows the layer list when one layer needs two texture matrices, rather than drop motion', () => {
    const doc = createDefaultMaterialDoc('m', 1);
    doc.samplers[0].texture = 'water';
    const compiled = compileShaderGraph(twoTextures([uv0(), pan(0.5)], [uv0({ tilingU: 2, tilingV: 2 }), pan(-1)], [0, 0]), doc, context());
    expect(compiled.ok).toBe(true);
    const patch = compiled.materialPatch!;
    expect(patch.samplers).toHaveLength(2);
    expect(patch.samplers[1]).toEqual({ ...doc.samplers[0], mapMode: 'texcoord' });
    expect(patch.texSrts).toHaveLength(2);
    expect(patch.texSrts[1].scaleS).toBe(2);
    expect(patch.texGens).toHaveLength(2);
    expect(compiled.tevStages.map((stage) => [stage.texMap, stage.texCoordId])).toEqual([[0, 0], [0, 1]]);
    expect(compiled.animations!.texSrt[1]).not.toBeNull();
  });

  it('refuses a ninth texture matrix', () => {
    const doc = createDefaultMaterialDoc('m', 1);
    const nodes: GraphNode[] = [{ id: 'o', type: 'output', x: 0, y: 0 }];
    const edges: Array<[string, string, string, string]> = [];
    let previous: string | null = null;
    for (let index = 0; index < 9; index++) {
      nodes.push({ id: `c${index}`, type: 'texCoord', source: { kind: 'uvSet', set: 0 }, tilingU: 1, tilingV: 1, offsetU: 0, offsetV: 0, rotation: 0, x: 0, y: 0 });
      nodes.push({ id: `p${index}`, type: 'panner', speedU: index + 1, speedV: 0, x: 0, y: 0 });
      nodes.push({ id: `t${index}`, type: 'texture', sampler: 0, texCoord: 0, x: 0, y: 0 });
      edges.push([`c${index}`, 'uv', `p${index}`, 'uv'], [`p${index}`, 'uv', `t${index}`, 'uv']);
      if (previous === null) {
        previous = `t${index}`;
        continue;
      }
      nodes.push({ id: `a${index}`, type: 'add', x: 0, y: 0, outputRegister: 'prev' });
      edges.push([previous, previous.startsWith('t') ? 'rgb' : 'out', `a${index}`, 'a'], [`t${index}`, 'rgb', `a${index}`, 'b']);
      previous = `a${index}`;
    }
    edges.push([previous!, 'out', 'o', 'color']);
    const compiled = compileShaderGraph(wire(nodes, edges), doc, context());
    expect(compiled.ok).toBe(false);
    expect(compiled.diagnostics.some((entry) => entry.severity === 'error' && /8 texture matrices/.test(entry.message))).toBe(true);
  });

  it('keeps generators only an indirect stage reads, or nothing reads, and the animation no node owns', () => {
    const doc = createDefaultMaterialDoc('m', 3);
    doc.texGens[2] = { ...createDefaultTexGen(2), source: GX.TexGenSrc.TEX1 };
    doc.indTexStages = [{ texCoordId: 1, texMap: 1, scaleS: GX.IndTexScale._1, scaleT: GX.IndTexScale._1 }];
    const animations = createEmptyAnimDoc();
    animations.texSrt[1] = srtEntry(60, { translateS: linear(0, 1, 60) }, { file: 'course' });
    animations.texSrt[8] = srtEntry(30, { rotation: linear(0, 360, 30) });
    animations.color[0] = { duration: 10, loop: true, mask: 0, frames: [0xff0000ff], constant: true };
    animations.pattern[2] = { duration: 10, loop: true, keys: [{ frame: 0, texture: 'x', palette: '' }] };
    const compiled = compileShaderGraph(textured([uv0({ source: { kind: 'reflection' } })]), doc, { animations });
    expect(compiled.ok).toBe(true);
    const patch = compiled.materialPatch!;
    expect(patch.texGens[0].source).toBe(GX.TexGenSrc.NRM);
    expect(patch.texGens.slice(1)).toEqual(doc.texGens.slice(1));
    expect(compiled.animations!.texSrt[1]).toEqual(animations.texSrt[1]);
    expect(compiled.animations!.texSrt[8]).toEqual(animations.texSrt[8]);
    expect(compiled.animations!.color[0]).toEqual(animations.color[0]);
    // A layer's flipbook is the graph's, though: no Flipbook card, no PAT0 entry.
    expect(compiled.animations!.pattern[2]).toBeNull();
  });

  it('stops animating a generator the graph took the motion off', () => {
    const doc = createDefaultMaterialDoc('m', 1);
    const animations = createEmptyAnimDoc();
    animations.texSrt[0] = srtEntry(60, { translateS: linear(0, 1, 60) });
    const compiled = compileShaderGraph(textured([]), doc, { animations });
    expect(compiled.animations!.texSrt[0]).toBeNull();
  });
});

describe('compiling flipbooks and animated colours', () => {
  it('writes a flipbook\'s PAT0 entry and shows its first image on the layer', () => {
    const doc = createDefaultMaterialDoc('m', 1);
    doc.samplers[0].texture = 'old';
    const flipbook: GraphNode = {
      id: 't', type: 'flipbook', sampler: 0, texCoord: 0, duration: 20, loop: true, x: 0, y: 0,
      frames: [{ frame: 0, texture: 'a', palette: '' }, { frame: 10, texture: 'b', palette: '' }],
    };
    const graph = textured([]);
    graph.nodes = graph.nodes.map((node) => (node.id === 't' ? flipbook : node));
    const compiled = compileShaderGraph(graph, doc, context());
    expect(compiled.ok).toBe(true);
    expect(compiled.animations!.pattern[0]).toEqual({ duration: 20, loop: true, keys: [{ frame: 0, texture: 'a', palette: '' }, { frame: 10, texture: 'b', palette: '' }] });
    expect(compiled.materialPatch!.samplers[0].texture).toBe('a');
    expect(compiled.tevStages).toEqual(compileShaderGraph(textured([]), doc, context()).tevStages);
  });

  it('refuses two different flipbooks on one layer', () => {
    const doc = createDefaultMaterialDoc('m', 1);
    const graph = wire(
      [
        { id: 'f1', type: 'flipbook', sampler: 0, texCoord: 0, duration: 20, loop: true, frames: [{ frame: 0, texture: 'a', palette: '' }], x: 0, y: 0 },
        { id: 'f2', type: 'flipbook', sampler: 0, texCoord: 0, duration: 30, loop: true, frames: [{ frame: 0, texture: 'b', palette: '' }], x: 0, y: 0 },
        { id: 'o', type: 'output', x: 0, y: 0 },
      ],
      [['f1', 'rgb', 'o', 'color'], ['f2', 'alpha', 'o', 'alpha']],
    );
    const compiled = compileShaderGraph(graph, doc, context());
    expect(compiled.diagnostics.some((entry) => entry.severity === 'error' && /layer 1/.test(entry.message))).toBe(true);
  });

  it('bakes an animated konst colour into CLR0 on K(n), and reads it like a constant', () => {
    const doc = createDefaultMaterialDoc('m', 1);
    const node: GraphNode = {
      id: 'k', type: 'animatedColor', target: { kind: 'konst', slot: 1 }, duration: 10, loop: true, animateRgb: true, animateAlpha: false, x: 0, y: 0,
      keys: [{ frame: 0, color: { r: 0, g: 0, b: 0, a: 1 } }, { frame: 10, color: { r: 1, g: 0.5, b: 0, a: 1 } }],
    };
    const graph = wire(
      [{ id: 't', type: 'texture', sampler: 0, texCoord: 0, x: 0, y: 0 }, node, { id: 'm', type: 'multiply', x: 0, y: 0 }, { id: 'o', type: 'output', x: 0, y: 0 }],
      [['t', 'rgb', 'm', 'a'], ['k', 'rgb', 'm', 'b'], ['m', 'out', 'o', 'color']],
    );
    const compiled = compileShaderGraph(graph, doc, context());
    expect(compiled.ok).toBe(true);
    expect(compiled.tevStages[0].konstColorSel).toBe(GX.KonstColorSel.KCSEL_K1);
    const entry = compiled.animations!.color[8]!;
    expect(entry.mask).toBe(0xff);
    expect(entry.constant).toBe(false);
    expect(entry.frames).toHaveLength(11);
    expect(entry.frames[0]).toBe(0x000000ff);
    expect(entry.frames[10]).toBe(0xff8000ff);
    expect(entry.frames[5]).toBe(((128 << 24) | (64 << 16) | 0xff) >>> 0);
    expect(compiled.usage.konstColors).toEqual([1]);
  });

  it('animates a start colour as CLR0 on C(n), and one key is a constant entry', () => {
    const doc = createDefaultMaterialDoc('m', 1);
    const graph = wire(
      [
        { id: 'k', type: 'animatedColor', target: { kind: 'register', slot: 2 }, duration: 30, loop: false, animateRgb: true, animateAlpha: true, x: 0, y: 0, keys: [{ frame: 0, color: { r: 1, g: 1, b: 1, a: 1 } }] },
        { id: 'a', type: 'add', x: 0, y: 0 },
        { id: 'o', type: 'output', x: 0, y: 0 },
      ],
      [['k', 'rgb', 'a', 'a'], ['a', 'out', 'o', 'color']],
    );
    const compiled = compileShaderGraph(graph, doc, context());
    expect(compiled.ok).toBe(true);
    expect(compiled.tevStages[0].colorInD).toBe(GX.CC.C2);
    expect(compiled.animations!.color[6]).toEqual({ duration: 30, loop: false, mask: 0, frames: [0xffffffff], constant: true });
  });

  it('drops a colour animation when the graph reads the colour as a plain constant again', () => {
    const doc = createDefaultMaterialDoc('m', 1);
    const animations = createEmptyAnimDoc();
    animations.color[7] = { duration: 10, loop: true, mask: 0, frames: [0], constant: true };
    const graph = wire(
      [{ id: 'k', type: 'constant', slot: 0, x: 0, y: 0 }, { id: 'a', type: 'add', x: 0, y: 0 }, { id: 'o', type: 'output', x: 0, y: 0 }],
      [['k', 'rgb', 'a', 'a'], ['a', 'out', 'o', 'color']],
    );
    expect(compileShaderGraph(graph, doc, { animations }).animations!.color[7]).toBeNull();
  });
});

describe('reading animations back into nodes', () => {
  it('reads a constant-speed track as linear even when its tangents are retail-sloppy, and an ease as not', () => {
    // `0 -> 1` over 719 frames with tangent 0.001 against a slope of 0.00139: a retail scroll.
    expect(classifyTrack({ kind: 'keys', keys: [{ frame: 0, value: 0, tangent: 0.001 }, { frame: 719, value: 1, tangent: 0.001 }] }, 719, true))
      .toEqual({ kind: 'linear', start: 0, delta: 1 });
    // Tangent 0 at both ends: the item box's ease in and out.
    expect(classifyTrack({ kind: 'keys', keys: [{ frame: 0, value: 0, tangent: 0 }, { frame: 300, value: 2, tangent: 0 }] }, 300, true).kind).toBe('other');
    // A once-only move is not a scroll that goes on forever.
    expect(classifyTrack(linear(0, 1, 60), 60, false).kind).toBe('other');
    // Collinear multi-key, and the exporter's one-frame-short last key.
    expect(classifyTrack({ kind: 'keys', keys: [{ frame: 0, value: 0, tangent: 2 }, { frame: 90, value: 180, tangent: 2 }, { frame: 180, value: 360, tangent: 2 }] }, 180, true).kind).toBe('linear');
    expect(classifyTrack({ kind: 'keys', keys: [{ frame: 0, value: 0, tangent: 1 / 59 }, { frame: 59, value: 1, tangent: 1 / 59 }] }, 60, true).kind).toBe('linear');
    expect(classifyTrack({ kind: 'keys', keys: [{ frame: 0, value: 3, tangent: 0 }, { frame: 10, value: 3, tangent: 0 }] }, 10, true)).toEqual({ kind: 'still', value: 3 });
  });

  it('draws the fewest colour keys that redraw a CLR0 table', () => {
    const frames = Array.from({ length: 21 }, (_, frame) => {
      const level = frame <= 10 ? Math.round((frame / 10) * 255) : Math.round(((20 - frame) / 10) * 255);
      return ((level << 24) | (level << 16) | (level << 8) | 0xff) >>> 0;
    });
    const entry: GxColorAnimDoc = { duration: 20, loop: true, mask: 0, frames, constant: false };
    expect(colorKeys(entry).map((key) => key.frame)).toEqual([0, 10, 20]);
    const rebaked = bakeColorAnimation({ id: 'k', type: 'animatedColor', target: { kind: 'konst', slot: 0 }, duration: 20, loop: true, animateRgb: true, animateAlpha: true, keys: colorKeys(entry), x: 0, y: 0 }, createDefaultMaterialDoc('m', 1));
    expect(rebaked.frames).toEqual(frames);
  });

  /** A material with a bit of everything, the way a retail course model has it. */
  function animatedMaterial(): { doc: GxMaterialDoc; animations: GxMaterialAnimDoc } {
    const doc = createDefaultMaterialDoc('m', 3);
    doc.samplers.forEach((sampler, index) => { sampler.texture = `tex${index}`; });
    doc.samplers[1].mapMode = 'envCamera';
    doc.texGens[1] = { type: GX.TexGenType.MTX3x4, source: GX.TexGenSrc.NRM, matrix: GX.TexGenMatrix.TEXMTX1, normalize: true, postMatrix: GX.PostTexGenMatrix.PTTEXMTX1 };
    doc.texGens[2] = { ...createDefaultTexGen(2), source: GX.TexGenSrc.TEX0 };
    doc.texSrts[2] = { ...doc.texSrts[2], scaleS: 4, scaleT: 4 };
    const stage = (texMap: number, d: GX.CC, alpha: GX.CA) => ({
      ...doc.tevStages[0], texMap, texCoordId: texMap, colorInA: GX.CC.ZERO, colorInB: GX.CC.TEXC, colorInC: GX.CC.KONST, colorInD: d,
      alphaInA: GX.CA.ZERO, alphaInB: GX.CA.TEXA, alphaInC: GX.CA.RASA, alphaInD: alpha, konstColorSel: GX.KonstColorSel.KCSEL_K0,
    });
    doc.tevStages = [stage(0, GX.CC.ZERO, GX.CA.ZERO), stage(1, GX.CC.CPREV, GX.CA.APREV), stage(2, GX.CC.CPREV, GX.CA.APREV)];
    const animations = createEmptyAnimDoc();
    // A retail scroll: `0 -> 1` in 719 frames with tangent 0.001.
    animations.texSrt[0] = srtEntry(719, { translateS: { kind: 'keys', keys: [{ frame: 0, value: 0, tangent: f32(0.001) }, { frame: 719, value: 1, tangent: f32(0.001) }] } }, { file: 'course' });
    animations.texSrt[2] = srtEntry(120, {
      scaleS: { kind: 'constant', value: 4 },
      scaleT: { kind: 'constant', value: 4 },
      rotation: linear(0, -360, 120),
      translateT: { kind: 'keys', keys: [{ frame: 0, value: 0, tangent: 0 }, { frame: 60, value: 0.5, tangent: 0 }, { frame: 120, value: 0, tangent: 0 }] },
    }, { file: 'course2', texMatrixMode: 'max' });
    animations.pattern[1] = { duration: 30, loop: true, file: 'course', keys: [{ frame: 0, texture: 'tex1', palette: '' }, { frame: 15, texture: 'tex1b', palette: '' }] } as GxPatternAnimDoc;
    animations.color[7] = { duration: 40, loop: true, file: 'course', mask: 0xff, frames: Array.from({ length: 41 }, (_, frame) => (((frame * 6) << 24) | 0xff) >>> 0), constant: false };
    return { doc, animations };
  }

  it('draws Panners, Rotators, reflections, UV animations, flipbooks and animated colours, and compiles back exactly', () => {
    const { doc, animations } = animatedMaterial();
    // The `plain` tier: the reading before the wave and distortion recognisers (graphTime.test.ts has the rich one).
    const report = decompileShaderReport(doc, animations, { tier: 'plain' });
    const graph = report.graph;
    const types = graph.nodes.map((node) => node.type);
    expect(types.filter((type) => type === 'panner')).toHaveLength(1);
    expect(types.filter((type) => type === 'rotator')).toHaveLength(1);
    expect(types.filter((type) => type === 'uvAnimation')).toHaveLength(1);
    expect(types).toContain('flipbook');
    expect(types).toContain('animatedColor');
    expect(graph.nodes.some((node) => node.type === 'texCoord' && node.source.kind === 'reflection')).toBe(true);
    const panner = graph.nodes.find((node) => node.type === 'panner');
    expect(panner?.type === 'panner' && panner.speedU).toBeCloseTo(60 / 719, 12);
    expect(report.animation).toMatchObject({ literal: false, mismatches: [] });
    expect(animationMismatches(graph, doc, animations)).toEqual([]);
    // And without a context the same graph is still exactly the same TEV.
    expect(compileShaderGraph(graph, doc).tevStages).toEqual(doc.tevStages);
  });

  it('lays a chain out left of its texture, every wire running left to right', () => {
    const { doc, animations } = animatedMaterial();
    const graph = decompileShader(doc, animations);
    const xOf = new Map(graph.nodes.map((node) => [node.id, node.x]));
    for (const edge of graph.edges) expect(xOf.get(edge.from.node)!).toBeLessThan(xOf.get(edge.to.node)!);
    const boxes = graph.nodes.map((node) => ({ node, ...defaultGraphNodeSize(node) }));
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const overlap = a.node.x < b.node.x + b.width && b.node.x < a.node.x + a.width && a.node.y < b.node.y + b.height && b.node.y < a.node.y + a.height;
        expect(overlap, `${a.node.id}/${b.node.id}`).toBe(false);
      }
    }
  });

  it('re-encodes only what an edit touched', () => {
    const { doc, animations } = animatedMaterial();
    const graph = decompileShader(doc, animations);
    const edited: ShaderGraph = {
      ...graph,
      // The steady scroll; the rich tier reads the other slot's bob as a Panner on a Wave.
      nodes: graph.nodes.map((node) => (node.type === 'panner' && node.speedU !== 0 ? { ...node, speedU: 0.1 } : node)),
    };
    const compiled = compileShaderGraph(edited, doc, { animations, timebase: courseFiles(['course', 719], ['course2', 120]) });
    expect(compiled.ok).toBe(true);
    const scroll = compiled.animations!.texSrt[0]!;
    // 0.1 tiles a second is 1.198 tiles in the file's 719 frames, so it gets a length of its own.
    expect(scroll.duration).toBe(600);
    expect(scroll.translateS).toEqual(linear(0, 1, 600));
    expect(scroll.file).toBeUndefined();
    expect(compiled.animations!.texSrt[2]).toEqual(animations.texSrt[2]);
    expect(compiled.animations!.pattern).toEqual(animations.pattern);
    expect(compiled.animations!.color).toEqual(animations.color);
    expect(compiled.materialPatch!.texGens).toEqual(doc.texGens);
    expect(compiled.tevStages).toEqual(doc.tevStages);
  });

  it('goes back to the file\'s exact encoding when an edit is undone', () => {
    const { doc, animations } = animatedMaterial();
    const graph = decompileShader(doc, animations);
    const roundTrip = (value: ShaderGraph) => JSON.parse(JSON.stringify(value)) as ShaderGraph;
    const compiled = compileShaderGraph(roundTrip(graph), doc, { animations });
    expect(sameData(compiled.animations, animations)).toBe(true);
  });

  it('keeps a texture read by two far-apart stages on one shared chain, so an edit moves both', () => {
    const doc = createDefaultMaterialDoc('m', 1);
    const first = { ...doc.tevStages[0] };
    const scale = (konst: GX.KonstColorSel) => ({
      ...first, texMap: GX.TexMapID.TEXMAP_NULL, colorInA: GX.CC.ZERO, colorInB: GX.CC.CPREV, colorInC: GX.CC.KONST, colorInD: GX.CC.ZERO,
      alphaInA: GX.CA.ZERO, alphaInB: GX.CA.ZERO, alphaInC: GX.CA.ZERO, alphaInD: GX.CA.APREV, konstColorSel: konst,
    });
    const last = { ...first, colorInA: GX.CC.CPREV, colorInB: GX.CC.TEXC, colorInC: GX.CC.HALF, colorInD: GX.CC.ZERO, alphaInA: GX.CA.ZERO, alphaInB: GX.CA.ZERO, alphaInC: GX.CA.ZERO, alphaInD: GX.CA.APREV };
    doc.tevStages = [first, scale(GX.KonstColorSel.KCSEL_K0), scale(GX.KonstColorSel.KCSEL_K1), scale(GX.KonstColorSel.KCSEL_K2), last];
    const animations = createEmptyAnimDoc();
    animations.texSrt[0] = srtEntry(240, { translateS: linear(0, 1, 240) }, { file: 'course' });
    const graph = decompileShader(doc, animations);
    expect(graph.nodes.filter((node) => node.type === 'texture' && node.sampler === 0).length).toBeGreaterThanOrEqual(2);
    const panners = graph.nodes.filter((node) => node.type === 'panner');
    expect(panners).toHaveLength(1);
    expect(animationMismatches(graph, doc, animations)).toEqual([]);
    const edited: ShaderGraph = { ...graph, nodes: graph.nodes.map((node) => (node.type === 'panner' ? { ...node, speedU: 0.5 } : node)) };
    const compiled = compileShaderGraph(edited, doc, { animations });
    expect(compiled.ok).toBe(true);
    expect(compiled.tevStages[0].texCoordId).toBe(compiled.tevStages[4].texCoordId);
    expect(compiled.materialPatch!.texGens).toHaveLength(1);
    expect(compiled.animations!.texSrt[0]!.translateS).toEqual(linear(0, 1, 120));
    expect(compiled.animations!.texSrt.filter((entry) => entry !== null)).toHaveLength(1);
  });

  it('draws an animation no stage reads as an unwired card, and deleting a card removes its animation', () => {
    const doc = createDefaultMaterialDoc('m', 2);
    const animations = createEmptyAnimDoc();
    animations.pattern[0] = { duration: 20, loop: true, keys: [{ frame: 0, texture: 'a', palette: '' }, { frame: 10, texture: 'b', palette: '' }] };
    animations.pattern[1] = { duration: 30, loop: true, keys: [{ frame: 0, texture: 'c', palette: '' }] };
    animations.color[9] = { duration: 10, loop: true, mask: 0, frames: [0x112233ff], constant: true };
    animations.color[5] = { duration: 10, loop: true, mask: 0xff, frames: [0x445566ff], constant: true };
    animations.color[1] = { duration: 10, loop: true, mask: 0, frames: [0x778899ff], constant: true };
    animations.texSrt[9] = srtEntry(30, { rotation: linear(0, 360, 30) });
    const graph = decompileShader(doc, animations);
    const unused = graph.nodes.filter((node) => node.unusedResult === true);
    expect(unused.map((node) => node.type).sort()).toEqual(['animatedColor', 'animatedColor', 'flipbook']);
    expect(graph.nodes.filter((node) => node.type === 'flipbook')).toHaveLength(2);
    expect(animationMismatches(graph, doc, animations)).toEqual([]);
    expect(compileShaderGraph(graph, doc, { animations }).diagnostics).toEqual([]);

    // Delete the unwired cards, and turn the sampled flipbook back into a plain texture.
    const without: ShaderGraph = {
      ...graph,
      nodes: graph.nodes
        .filter((node) => node.unusedResult !== true)
        .map((node) => (node.type === 'flipbook' ? { id: node.id, type: 'texture', sampler: node.sampler, texCoord: node.texCoord, x: node.x, y: node.y } : node)),
    };
    const compiled = compileShaderGraph(without, doc, { animations });
    expect(compiled.ok).toBe(true);
    expect(compiled.animations!.pattern.every((entry) => entry === null)).toBe(true);
    expect(compiled.animations!.color[9]).toBeNull();
    expect(compiled.animations!.color[5]).toBeNull();
    // Lighting colours and indirect matrices are not graph nodes: they pass through.
    expect(compiled.animations!.color[1]).toEqual(animations.color[1]);
    expect(compiled.animations!.texSrt[9]).toEqual(animations.texSrt[9]);
  });

  it('keeps a stage that names a generator the material does not have', () => {
    const doc = createDefaultMaterialDoc('m', 1);
    doc.texGens = [];
    const animations = createEmptyAnimDoc();
    const graph = decompileShader(doc, animations);
    expect(animationMismatches(graph, doc, animations)).toEqual([]);
  });
});

describe('shader graph presets with coordinates', () => {
  for (const preset of SHADER_GRAPH_PRESETS) {
    it(`compiles "${preset.title}" with a context and without complaint`, () => {
      const material = createDefaultMaterialDoc(preset.id, Math.max(1, preset.samplerCount));
      const compiled = compileShaderGraph(preset.graph, material, context());
      expect(compiled.diagnostics).toEqual([]);
      expect(compiled.ok).toBe(true);
      expect(compiled.materialPatch!.samplers).toHaveLength(Math.max(1, preset.samplerCount));
    });
  }

  it('scrolls, reflects and pulses where the presets say so', () => {
    const byId = (id: string) => SHADER_GRAPH_PRESETS.find((preset) => preset.id === id)!;
    const compile = (id: string) => compileShaderGraph(byId(id).graph, createDefaultMaterialDoc(id, Math.max(1, byId(id).samplerCount)), context());
    expect(compile('scrolling').animations!.texSrt[0]!.duration).toBe(240);
    expect(compile('shiny').materialPatch!.samplers[1].mapMode).toBe('envCamera');
    const water = compile('water');
    expect(water.animations!.texSrt.filter((entry) => entry !== null)).toHaveLength(2);
    expect(compile('pulse').animations!.color[7]!.frames).toHaveLength(61);
  });
});

// ---------------------------------------------------------------------------------------------
// Real archives
// ---------------------------------------------------------------------------------------------

// `Common.szs` ships with the editor and has object SRT0 / PAT0 / CLR0 (the item box scrolls and
// flips), so CI runs this too; on the development machine course models join in.
const archives = listMaterialArchives(6, 12);

describe.skipIf(archives.length === 0)('decompile / compile round trip with animations', () => {
  it('reproduces every material\'s generators, SRTs, layers and animations exactly', () => {
    const failures: string[] = [];
    let panners = 0;
    let chains = 0;
    let animated = 0;
    for (const archive of archives) {
      for (const fixture of listMaterialsIn(archive)) {
        let doc: GxMaterialDoc;
        let animations: GxMaterialAnimDoc;
        try {
          doc = decodeMaterial(fixture.data, fixture.modelName, fixture.materialName);
          animations = decodeMaterialAnimations(fixture.data, fixture.modelName, fixture.materialName);
        } catch {
          continue;
        }
        const report = decompileShaderReport(doc, animations);
        const stats = report.animation!.stats;
        panners += stats.panners;
        chains += stats.friendly + stats.keyed;
        if ([...animations.texSrt, ...animations.pattern, ...animations.color].some((entry) => entry !== null)) animated++;
        const mismatches = animationMismatches(report.graph, doc, animations);
        if (mismatches.length > 0 || report.animation!.literal) failures.push(`${archive.label}/${fixture.modelName}/${fixture.materialName}: ${mismatches.join(', ') || 'literal fallback'}`);
        // And through the animation writer: an untouched graph leaves the archive byte for byte.
        const compiled = compileShaderGraph(report.graph, doc, { animations });
        if (compiled.animations && [...animations.texSrt, ...animations.pattern, ...animations.color].some((entry) => entry !== null)) {
          const written = applyMaterialAnimations(fixture.data, fixture.modelName, fixture.materialName, compiled.animations).brres;
          if (written.length !== fixture.data.length || written.some((byte, index) => byte !== fixture.data[index])) {
            failures.push(`${archive.label}/${fixture.modelName}/${fixture.materialName}: animation bytes changed`);
          }
        }
      }
    }
    expect(failures).toEqual([]);
    expect(animated).toBeGreaterThan(0);
    expect(chains).toBeGreaterThan(0);
    expect(panners).toBeGreaterThan(0);
  }, 60_000);
});
