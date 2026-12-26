// The looks: ready-made shader graphs a modder picks from a gallery, Blueprint style.
//
// Each look is a hand-built graph rather than a decompiled one, so it has no stage templates and
// compiles from first principles. The nodes an author would want to change carry `parameter`
// metadata, so the Details panel lists those controls the moment the look is applied. Colours live
// in the material's colour slots (`konstColors`), so applying a look also sets those slots to the
// look's defaults; speeds and tiling live on the nodes. `layers` says what each texture layer holds:
// the material's current main texture, a reflection map, or a second texture it already had.

import type { GraphEdge, GraphNode, GxColor, ShaderGraph, ShaderGraphPreset } from './types';

interface Draft {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

type Add = (node: GraphNode) => string;
type Wire = (from: string, socket: string, to: string, input: string) => void;

function graph(build: (add: Add, wire: Wire) => void): ShaderGraph {
  const draft: Draft = { nodes: [], edges: [] };
  const add = (node: GraphNode) => {
    draft.nodes.push(node);
    return node.id;
  };
  const wire = (from: string, socket: string, to: string, input: string) => {
    draft.edges.push({ id: `e${draft.edges.length}`, from: { node: from, socket }, to: { node: to, socket: input } });
  };
  build(add, wire);
  return { version: 2, nodes: draft.nodes, edges: draft.edges };
}

const WHITE: GxColor = { r: 1, g: 1, b: 1, a: 1 };

/** Main texture × Tint into the Material node, alpha from the texture and the vertex alpha. */
function tintedTexture(lit: boolean): ShaderGraph {
  return graph((add, wire) => {
    const tex = add({ id: 'tex0', type: 'texture', sampler: 0, texCoord: 0, x: 0, y: 0, parameter: { name: 'Texture', priority: 0 } });
    const tint = add({ id: 'tint', type: 'constant', slot: 0, x: 0, y: 200, parameter: { name: 'Tint', field: 'rgb', priority: 1 } });
    const vertex = add({ id: 'vc0', type: 'vertexColor', channel: 0, x: 0, y: 340 });
    const color = add({ id: 'tinted', type: 'multiply', x: 300, y: 40 });
    const alpha = add({ id: 'alpha', type: 'multiply', x: 300, y: 300 });
    const out = add({ id: 'out', type: 'output', ...(lit ? { shadingModel: 'lit' as const } : {}), x: 600, y: 140 });
    wire(tex, 'rgb', color, 'a');
    wire(tint, 'rgb', color, 'b');
    wire(tex, 'alpha', alpha, 'a');
    wire(vertex, 'alpha', alpha, 'b');
    wire(color, 'out', out, 'color');
    wire(alpha, 'out', out, 'alpha');
  });
}

/** Tinted texture whose opacity is the texture's alpha times an Opacity slider (the tint's alpha). */
function glass(): ShaderGraph {
  return graph((add, wire) => {
    const tex = add({ id: 'tex0', type: 'texture', sampler: 0, texCoord: 0, x: 0, y: 0, parameter: { name: 'Texture', priority: 0 } });
    const tint = add({
      id: 'tint', type: 'constant', slot: 0, x: 0, y: 200,
      parameter: { name: 'Tint', field: 'rgb', priority: 1 },
      extraParameters: [{ name: 'Opacity', field: 'alpha', priority: 2 }],
    });
    const color = add({ id: 'tinted', type: 'multiply', x: 300, y: 40 });
    const alpha = add({ id: 'alpha', type: 'multiply', x: 300, y: 300 });
    const out = add({ id: 'out', type: 'output', shadingModel: 'lit', x: 600, y: 140 });
    wire(tex, 'rgb', color, 'a');
    wire(tint, 'rgb', color, 'b');
    wire(tex, 'alpha', alpha, 'a');
    wire(tint, 'alpha', alpha, 'b');
    wire(color, 'out', out, 'color');
    wire(alpha, 'out', out, 'alpha');
  });
}

/**
 * Lit, tinted texture with a reflection added on top through the Material node's Emissive, so the
 * shine stays bright in the shade. The reflection's coordinates follow the camera.
 */
function shiny(metal = false): ShaderGraph {
  return graph((add, wire) => {
    const tex = add({ id: 'tex0', type: 'texture', sampler: 0, texCoord: 0, x: 240, y: 0, parameter: { name: 'Texture', priority: 0 } });
    const tint = add({ id: 'tint', type: 'constant', slot: 0, x: 240, y: 200, parameter: { name: 'Tint', field: 'rgb', priority: 1 } });
    const follow = add({
      id: 'uvReflect', type: 'texCoord', source: { kind: 'reflection' }, tilingU: 1, tilingV: 1, offsetU: 0, offsetV: 0, rotation: 0,
      x: 0, y: 360, label: 'Follows the camera',
    });
    const env = add({ id: 'tex1', type: 'texture', sampler: 1, texCoord: 1, x: 240, y: 360, parameter: { name: 'Reflection', priority: 2 } });
    const strength = add({ id: 'shine', type: 'constant', slot: 1, x: 240, y: 560, parameter: { name: 'Shine strength', field: 'amount', priority: 3 } });
    const vertex = add({ id: 'vc0', type: 'vertexColor', channel: 0, x: 240, y: 700 });
    const color = add({ id: 'tinted', type: 'multiply', x: 540, y: 40 });
    const shine = add({ id: 'reflection', type: 'multiply', x: 540, y: 400 });
    const alpha = add({ id: 'alpha', type: 'multiply', x: 540, y: 640 });
    const out = add({ id: 'out', type: 'output', shadingModel: metal ? 'unlit' : 'lit', x: 840, y: 260 });
    wire(follow, 'uv', env, 'uv');
    wire(tex, 'rgb', color, 'a');
    wire(tint, 'rgb', color, 'b');
    wire(env, 'rgb', shine, 'a');
    wire(strength, 'rgb', shine, 'b');
    wire(tex, 'alpha', alpha, 'a');
    wire(vertex, 'alpha', alpha, 'b');
    wire(color, 'out', out, 'color');
    wire(shine, 'out', out, 'emissive');
    wire(alpha, 'out', out, 'alpha');
  });
}

/** Full-bright texture × Glow colour, made brighter: stays solid, ignores the lighting. */
function glow(): ShaderGraph {
  return graph((add, wire) => {
    const tex = add({ id: 'tex0', type: 'texture', sampler: 0, texCoord: 0, x: 0, y: 0, parameter: { name: 'Texture', priority: 0 } });
    const color = add({ id: 'glowColour', type: 'constant', slot: 0, x: 0, y: 200, parameter: { name: 'Glow colour', field: 'rgb', priority: 1 } });
    const tinted = add({ id: 'tinted', type: 'multiply', x: 300, y: 40 });
    const boost = add({ id: 'brightness', type: 'scale', scale: 2, bias: 0, clamp: true, x: 560, y: 40, parameter: { name: 'Brightness', field: 'factor', priority: 2 } });
    const out = add({ id: 'out', type: 'output', x: 840, y: 120 });
    wire(tex, 'rgb', tinted, 'a');
    wire(color, 'rgb', tinted, 'b');
    wire(tinted, 'out', boost, 'x');
    wire(boost, 'out', out, 'color');
    wire(tex, 'alpha', out, 'alpha');
  });
}

/** Texture × Glow colour added over what is behind it: it can only brighten. */
function lightBeam(): ShaderGraph {
  return graph((add, wire) => {
    const tex = add({ id: 'tex0', type: 'texture', sampler: 0, texCoord: 0, x: 0, y: 0, parameter: { name: 'Texture', priority: 0 } });
    const color = add({ id: 'glowColour', type: 'constant', slot: 0, x: 0, y: 200, parameter: { name: 'Glow colour', field: 'rgb', priority: 1 } });
    const tinted = add({ id: 'tinted', type: 'multiply', x: 300, y: 40 });
    const out = add({ id: 'out', type: 'output', x: 600, y: 120 });
    wire(tex, 'rgb', tinted, 'a');
    wire(color, 'rgb', tinted, 'b');
    wire(tinted, 'out', out, 'color');
    wire(tex, 'alpha', out, 'alpha');
  });
}

/** Texture coordinate -> Panner -> Texture, tinted and lit. */
function scrolling(kind: 'scroll' | 'grass' | 'sign' | 'lava' = 'scroll'): ShaderGraph {
  return graph((add, wire) => {
    const coord = add({
      id: 'uv0', type: 'texCoord', source: { kind: 'uvSet', set: 0 }, tilingU: kind === 'grass' ? 3 : 1, tilingV: kind === 'grass' ? 3 : 1, offsetU: 0, offsetV: 0, rotation: 0,
      x: 0, y: 0, parameter: { name: 'Tiling', priority: 3 },
    });
    const pan = kind === 'grass' ? null : add({ id: 'pan0', type: 'panner', speedU: kind === 'sign' ? -0.5 : 0,
      speedV: kind === 'lava' ? 0.08 : kind === 'sign' ? 0 : 0.25, x: 220, y: 0, parameter: { name: 'Speed', priority: 2 } });
    const tex = add({ id: 'tex0', type: 'texture', sampler: 0, texCoord: 0, x: 440, y: 0, parameter: { name: 'Texture', priority: 0 } });
    const tint = add({ id: 'tint', type: 'constant', slot: 0, x: 440, y: 200, parameter: { name: 'Tint', field: 'rgb', priority: 1 } });
    const vertex = add({ id: 'vc0', type: 'vertexColor', channel: 0, x: 440, y: 340 });
    const color = add({ id: 'tinted', type: 'multiply', x: 720, y: 40 });
    const alpha = add({ id: 'alpha', type: 'multiply', x: 720, y: 300 });
    const out = add({ id: 'out', type: 'output', shadingModel: kind === 'grass' || kind === 'scroll' ? 'lit' : 'unlit', x: 1000, y: 140 });
    if (pan) wire(coord, 'uv', pan, 'uv');
    wire(pan ?? coord, 'uv', tex, 'uv');
    wire(tex, 'rgb', color, 'a');
    wire(tint, 'rgb', color, 'b');
    wire(tex, 'alpha', alpha, 'a');
    wire(vertex, 'alpha', alpha, 'b');
    if (kind === 'lava') {
      const heat = add({ id: 'heat', type: 'scale', scale: 2, bias: 0, clamp: true, x: 920, y: 40, parameter: { name: 'Heat', field: 'factor', priority: 4 } });
      wire(color, 'out', heat, 'x');
      wire(heat, 'out', out, 'color');
    } else wire(color, 'out', out, 'color');
    wire(alpha, 'out', out, 'alpha');
  });
}

/** The texture tinted by a colour that fades between two colours and back, full-bright. */
function pulse(): ShaderGraph {
  return graph((add, wire) => {
    const tex = add({ id: 'tex0', type: 'texture', sampler: 0, texCoord: 0, x: 0, y: 0, parameter: { name: 'Texture', priority: 0 } });
    const colours = add({
      id: 'pulse', type: 'animatedColor', target: { kind: 'konst', slot: 0 }, duration: 60, loop: true,
      keys: [
        { frame: 0, color: { r: 1, g: 0.35, b: 0.1, a: 1 } },
        { frame: 30, color: { r: 1, g: 1, b: 0.6, a: 1 } },
        { frame: 60, color: { r: 1, g: 0.35, b: 0.1, a: 1 } },
      ],
      animateRgb: true, animateAlpha: false, x: 0, y: 200,
      parameter: { name: 'Colours', field: 'colours', priority: 1 },
      extraParameters: [{ name: 'Speed', field: 'duration', priority: 2 }],
    });
    const tinted = add({ id: 'tinted', type: 'multiply', x: 300, y: 60 });
    const out = add({ id: 'out', type: 'output', x: 600, y: 120 });
    wire(tex, 'rgb', tinted, 'a');
    wire(colours, 'rgb', tinted, 'b');
    wire(tinted, 'out', out, 'color');
    wire(tex, 'alpha', out, 'alpha');
  });
}

/**
 * A second texture over the first where the second's alpha says so, faded in by Blend strength.
 * One stage binds one texture, so the base is parked in a register and read back.
 */
function twoTextures(): ShaderGraph {
  return graph((add, wire) => {
    const base = add({ id: 'tex0', type: 'texture', sampler: 0, texCoord: 0, x: 0, y: 0, parameter: { name: 'Base', priority: 0 } });
    const overlay = add({ id: 'tex1', type: 'texture', sampler: 1, texCoord: 0, x: 0, y: 200, parameter: { name: 'Overlay', priority: 1 } });
    const mask = add({ id: 'mask', type: 'alphaAsColor', x: 260, y: 260 });
    const strength = add({ id: 'strength', type: 'constant', slot: 0, x: 0, y: 400, parameter: { name: 'Blend strength', field: 'amount', priority: 2 } });
    const vertex = add({ id: 'vc0', type: 'vertexColor', channel: 0, x: 0, y: 540 });
    const decal = add({ id: 'decal', type: 'lerp', x: 520, y: 60, label: 'Overlay where it is opaque' });
    const mix = add({ id: 'mix', type: 'lerp', x: 800, y: 60, label: 'Fade by strength' });
    const alpha = add({ id: 'alpha', type: 'multiply', x: 520, y: 480 });
    const out = add({ id: 'out', type: 'output', shadingModel: 'lit', x: 1080, y: 200 });
    wire(overlay, 'alpha', mask, 'alpha');
    wire(base, 'rgb', decal, 'a');
    wire(overlay, 'rgb', decal, 'b');
    wire(mask, 'rgb', decal, 't');
    wire(base, 'rgb', mix, 'a');
    wire(decal, 'out', mix, 'b');
    wire(strength, 'rgb', mix, 't');
    wire(base, 'alpha', alpha, 'a');
    wire(vertex, 'alpha', alpha, 'b');
    wire(mix, 'out', out, 'color');
    wire(alpha, 'out', out, 'alpha');
  });
}

/**
 * Two layers of one water texture scrolling at different speeds and sizes, averaged: the shimmer
 * of a Mario Kart river. Each layer has its own Panner, so each gets its own texture matrix.
 */
function water(): ShaderGraph {
  return graph((add, wire) => {
    const slowCoord = add({ id: 'uv0', type: 'texCoord', source: { kind: 'uvSet', set: 0 }, tilingU: 1, tilingV: 1, offsetU: 0, offsetV: 0, rotation: 0, x: 0, y: 0 });
    const slow = add({ id: 'pan0', type: 'panner', speedU: 0.05, speedV: 0.1, x: 220, y: 0, label: 'Slow', parameter: { name: 'Current', priority: 1 } });
    const fastCoord = add({ id: 'uv1', type: 'texCoord', source: { kind: 'uvSet', set: 0 }, tilingU: 2, tilingV: 2, offsetU: 0, offsetV: 0, rotation: 0, x: 0, y: 220 });
    const fast = add({ id: 'pan1', type: 'panner', speedU: -0.1, speedV: 0.2, x: 220, y: 220, label: 'Fast and finer', parameter: { name: 'Ripples', priority: 2 } });
    const first = add({ id: 'tex0', type: 'texture', sampler: 0, texCoord: 0, x: 440, y: 0, parameter: { name: 'Texture', priority: 0 } });
    const second = add({ id: 'tex1', type: 'texture', sampler: 1, texCoord: 0, x: 440, y: 220, parameter: { name: 'Texture', priority: 0 } });
    const vertex = add({ id: 'vc0', type: 'vertexColor', channel: 0, x: 440, y: 440 });
    const base = add({ id: 'base', type: 'add', x: 720, y: 0, label: 'First layer' });
    const mix = add({ id: 'mix', type: 'lerp', x: 1000, y: 100, label: 'Half and half' });
    const tint = add({ id: 'tint', type: 'multiply', x: 1280, y: 140 });
    const alpha = add({ id: 'alpha', type: 'multiply', x: 720, y: 460 });
    const out = add({ id: 'out', type: 'output', x: 1560, y: 240 });
    wire(slowCoord, 'uv', slow, 'uv');
    wire(slow, 'uv', first, 'uv');
    wire(fastCoord, 'uv', fast, 'uv');
    wire(fast, 'uv', second, 'uv');
    wire(first, 'rgb', base, 'a');
    wire(base, 'out', mix, 'a');
    wire(second, 'rgb', mix, 'b');
    wire(mix, 'out', tint, 'a');
    wire(vertex, 'rgb', tint, 'b');
    wire(first, 'alpha', alpha, 'a');
    wire(vertex, 'alpha', alpha, 'b');
    wire(tint, 'out', out, 'color');
    wire(alpha, 'out', out, 'alpha');
  });
}

/** One colour, shaded by the lighting. No texture. */
function solidColour(): ShaderGraph {
  return graph((add, wire) => {
    const color = add({ id: 'colour', type: 'constant', slot: 0, x: 0, y: 0, parameter: { name: 'Colour', field: 'rgb', priority: 0 } });
    const out = add({ id: 'out', type: 'output', shadingModel: 'lit', inputValues: { alpha: 1 }, x: 300, y: 0 });
    wire(color, 'rgb', out, 'color');
  });
}

export const SHADER_GRAPH_PRESETS: ShaderGraphPreset[] = [
  {
    id: 'standard',
    title: 'Standard',
    description: 'Normal shaded surface.',
    samplerCount: 1,
    graph: tintedTexture(true),
    attributes: { blendMode: 'opaque' },
    konstColors: { 0: WHITE },
    controls: ['Texture', 'Tint'],
  },
  {
    id: 'flat',
    title: 'Flat',
    description: 'Full-bright, ignores lighting.',
    samplerCount: 1,
    graph: tintedTexture(false),
    attributes: { blendMode: 'opaque' },
    konstColors: { 0: WHITE },
    controls: ['Texture', 'Tint'],
  },
  {
    id: 'cutout',
    title: 'Cutout',
    description: 'Hard see-through edges: hair, leaves, fences.',
    samplerCount: 1,
    graph: tintedTexture(true),
    attributes: { blendMode: 'masked', twoSided: true },
    konstColors: { 0: WHITE },
    controls: ['Texture', 'Tint', 'Edge'],
  },
  {
    id: 'glass',
    title: 'Glass',
    description: 'See-through: visors, windows, ghosts.',
    samplerCount: 1,
    graph: glass(),
    attributes: { blendMode: 'translucent' },
    konstColors: { 0: { r: 1, g: 1, b: 1, a: 0.5 } },
    controls: ['Texture', 'Tint', 'Opacity'],
  },
  {
    id: 'shiny',
    title: 'Shiny',
    description: 'Glossy paint, chrome, gold.',
    samplerCount: 2,
    graph: shiny(),
    attributes: { blendMode: 'opaque' },
    layers: ['main', 'reflection'],
    konstColors: { 0: WHITE, 1: { r: 0.6, g: 0.6, b: 0.6, a: 1 } },
    controls: ['Texture', 'Tint', 'Reflection', 'Shine strength'],
  },
  {
    id: 'glow',
    title: 'Glow',
    description: 'Stays solid and glows: neon, eyes, boost pads.',
    samplerCount: 1,
    graph: glow(),
    attributes: { blendMode: 'opaque' },
    konstColors: { 0: WHITE },
    controls: ['Texture', 'Glow colour', 'Brightness'],
  },
  {
    id: 'light-beam',
    title: 'Light beam',
    description: 'Additive light: flames, beams, sparkles.',
    samplerCount: 1,
    graph: lightBeam(),
    attributes: { blendMode: 'additive', twoSided: true },
    konstColors: { 0: WHITE },
    controls: ['Texture', 'Glow colour'],
  },
  {
    id: 'scrolling',
    title: 'Scrolling',
    description: 'Moving surface: conveyors, waterfalls, arrows.',
    samplerCount: 1,
    graph: scrolling(),
    attributes: { blendMode: 'opaque' },
    konstColors: { 0: WHITE },
    controls: ['Texture', 'Tint', 'Speed', 'Tiling'],
    animated: true,
  },
  {
    id: 'pulse',
    title: 'Pulse',
    description: 'Flashing or colour-cycling.',
    samplerCount: 1,
    graph: pulse(),
    attributes: { blendMode: 'opaque' },
    controls: ['Texture', 'Colours', 'Speed'],
    animated: true,
  },
  {
    id: 'two-textures',
    title: 'Two textures',
    description: 'Dirt over road, decal over paint.',
    samplerCount: 2,
    graph: twoTextures(),
    attributes: { blendMode: 'opaque' },
    layers: ['main', 'overlay'],
    konstColors: { 0: WHITE },
    controls: ['Base', 'Overlay', 'Blend strength'],
  },
  {
    id: 'water',
    title: 'Water',
    description: 'Two layers of the texture flowing at different speeds.',
    samplerCount: 2,
    graph: water(),
    attributes: { blendMode: 'opaque' },
    layers: ['main', 'main'],
    controls: ['Texture', 'Current', 'Ripples'],
    animated: true,
  },
  {
    id: 'solid-colour',
    title: 'Solid colour',
    description: 'One colour, no texture.',
    samplerCount: 0,
    graph: solidColour(),
    attributes: { blendMode: 'opaque' },
    konstColors: { 0: { r: 0.85, g: 0.2, b: 0.2, a: 1 } },
    controls: ['Colour'],
  },
  {
    id: 'lava', title: 'Lava', description: 'Slow, glowing flow. Use a seamless rock or lava texture.',
    graph: scrolling('lava'), samplerCount: 1, animated: true, attributes: { blendMode: 'opaque' },
    konstColors: { 0: { r: 1, g: 0.34, b: 0.08, a: 1 } }, controls: ['Texture', 'Tint', 'Speed', 'Tiling', 'Heat'],
  },
  {
    id: 'grass', title: 'Grass', description: 'Fine repeating, shaded turf. Adjust the tile size for the scale of the ground.',
    graph: scrolling('grass'), samplerCount: 1, attributes: { blendMode: 'opaque' },
    konstColors: { 0: { r: 0.68, g: 1, b: 0.55, a: 1 } }, controls: ['Texture', 'Tint', 'Tiling'],
  },
  {
    id: 'metal', title: 'Metal', description: 'Polished dark base with a bright camera-following reflection.',
    graph: shiny(true), samplerCount: 2, layers: ['main', 'reflection'], attributes: { blendMode: 'opaque' },
    konstColors: { 0: { r: 0.3, g: 0.34, b: 0.38, a: 1 }, 1: { r: 0.9, g: 0.9, b: 0.9, a: 1 } },
    controls: ['Texture', 'Tint', 'Reflection', 'Shine strength'],
  },
  {
    id: 'sign', title: 'Moving sign', description: 'A bright horizontal ticker. Use a repeating sign or arrow texture.',
    graph: scrolling('sign'), samplerCount: 1, animated: true, attributes: { blendMode: 'opaque', twoSided: true },
    konstColors: { 0: WHITE }, controls: ['Texture', 'Tint', 'Speed', 'Tiling'],
  },
];

/**
 * Presets whose look needs the track's light. Kept for older callers: `ShaderGraphPreset.attributes`
 * says this and more (blend mode, sides), and the editor applies it with the Details panel's own
 * setters.
 */
export const PRESET_WANTS_LIGHTING: ReadonlySet<string> = new Set(
  SHADER_GRAPH_PRESETS.filter((preset) => preset.attributes?.lightFrom === 'scene' || preset.attributes?.lightFrom === 'sceneBaked').map((preset) => preset.id),
);
