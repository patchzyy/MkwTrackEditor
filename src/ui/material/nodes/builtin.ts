// The built-in node types, editor half: names, palette places, captions, defaults. What used to be
// `NODE_CATEGORY`, `NODE_SUMMARY`, `PALETTE_GROUPS`, `nodeTypeTitle`, `nodeTitle`, `nodeCaption`,
// `nodeBodyHeight` and `createNode` in `graphModel.ts`, one entry per type. Their cards and Details
// are in `builtin.views.tsx`.

import type { ShaderGraph } from '../../../lib/gxMaterial/types';
import { defaultTrack, formatSeconds } from '../animationModel';
import { TEV_OP_OPTIONS, channelName, colorRegisterName, konstColorName, storedSlotName } from '../gxOptions';
import { outputCaption, outputSocketDimmed, outputSocketLabels, vertexColorTitle } from './lighting';
import {
  ANIMATED_COLOURS_PARAMETER,
  ANIMATED_DURATION_PARAMETER,
  KONST_ALPHA_PARAMETER,
  KONST_AMOUNT_PARAMETER,
  KONST_PARAMETER,
  KONST_RGB_PARAMETER,
  PANNER_PARAMETER,
  REGISTER_PARAMETER,
  ROTATOR_PARAMETER,
  SCALE_FACTOR_PARAMETER,
  TEXTURE_PARAMETER,
  TILING_PARAMETER,
} from './builtinParameters';
import { defineNodeUi, type NodeRecipe, type NodeUiDef } from './uiRegistry';

/** A new animation's length: two seconds, which reads as "moving" without looking frantic. */
export const DEFAULT_ANIMATION_FRAMES = 120;

/** The first konst colour no Colour or Animated colour node reads, so a new animation does not hijack one. */
export function freeKonstSlot(graph: ShaderGraph | null | undefined): number {
  const used = new Set<number>();
  for (const node of graph?.nodes ?? []) {
    if (node.type === 'constant') used.add(node.slot);
    if (node.type === 'animatedColor' && node.target.kind === 'konst') used.add(node.target.slot);
  }
  return [0, 1, 2, 3].find((slot) => !used.has(slot)) ?? 0;
}

const STEP_KEYWORDS = { multiply: ['times', '*', 'x', 'tint', 'mask', 'modulate'], add: ['+', 'plus', 'sum', 'brighten'], subtract: ['-', 'minus', 'difference'] };

export const BUILTIN_NODE_UI: readonly NodeUiDef[] = [
  defineNodeUi({
    type: 'output',
    title: 'Material',
    summary: 'What the material draws. Base Color is lit when the Shading Model is Lit; Emissive glows, never darkened by light; Opacity is what the Blend Mode uses.',
    category: 'output',
    keywords: ['result', 'output', 'emissive', 'base color', 'opacity', 'opacity mask'],
    // Pin names follow the Shading Model and the Blend Mode (the lighting area's wording).
    caption: outputCaption,
    socketLabels: outputSocketLabels,
    socketDimmed: outputSocketDimmed,
    // The result node says what it is, which also gives it the presence of Unreal's result node.
    bodyHeight: () => 22,
  }),
  defineNodeUi({
    type: 'texture',
    title: 'Texture',
    summary: 'Reads one of the material\'s textures.',
    category: 'source',
    palette: { group: 'inputs', order: 10 },
    hotkey: 'T',
    keywords: ['texture sample', 'image', 'picture', 'sample', 'map'],
    nodeTitle: (node) => `Texture ${node.sampler + 1}`,
    caption: (node, doc) => doc?.samplers[node.sampler]?.texture || 'no image',
    create: (base) => ({ ...base, type: 'texture', sampler: 0, texCoord: 0 }),
    parameter: TEXTURE_PARAMETER,
    bodyHeight: () => 60,
  }),
  defineNodeUi({
    type: 'flipbook',
    title: 'Flipbook',
    summary: 'A texture that swaps between images over time, like the pages of a flip book.',
    category: 'source',
    palette: { group: 'inputs', order: 20 },
    keywords: ['frames', 'sprite', 'animation', 'pattern'],
    nodeTitle: (node) => `Flipbook ${node.sampler + 1}`,
    caption: (node) => `${node.frames.length} image${node.frames.length === 1 ? '' : 's'}`,
    create: (base, { doc }) => {
      const texture = doc?.samplers[0]?.texture ?? '';
      return { ...base, type: 'flipbook', sampler: 0, texCoord: 0, duration: 60, loop: true, frames: [{ frame: 0, texture, palette: '' }] };
    },
    // Pages through its images like the texture card's thumbnail.
    bodyHeight: () => 60,
  }),
  defineNodeUi({
    type: 'vertexColor',
    title: 'Vertex colour',
    summary: "The light reaching the surface: the mesh's vertex colours, the track's light on them, or a flat colour. The Lighting settings decide which.",
    category: 'source',
    palette: { group: 'inputs', order: 30 },
    keywords: ['vertex color', 'lighting', 'shading', 'shadow', 'baked light'],
    // "Lighting", "Lit vertex colour", "Vertex colour", "Bump alpha": what the channel hands over.
    nodeTitle: (node, _graph, doc) => vertexColorTitle(node.channel, doc, channelName(node.channel)),
    create: (base) => ({ ...base, type: 'vertexColor', channel: 0 }),
  }),
  defineNodeUi({
    type: 'constant',
    title: 'Colour',
    summary: 'One of the material\'s four colours. The swatch on the card edits it, live.',
    category: 'source',
    palette: { group: 'inputs', order: 40 },
    keywords: ['color', 'colour', 'constant', 'vector', 'tint', 'paint'],
    nodeTitle: (node) => konstColorName(node.slot),
    create: (base) => ({ ...base, type: 'constant', slot: 0 }),
    parameter: KONST_PARAMETER,
    parameterFields: { rgb: KONST_RGB_PARAMETER, alpha: KONST_ALPHA_PARAMETER, amount: KONST_AMOUNT_PARAMETER },
    bodyHeight: () => 28,
  }),
  defineNodeUi({
    type: 'animatedColor',
    title: 'Animated colour',
    summary: 'A colour that changes over time — pulsing lights, flashing signs.',
    category: 'source',
    palette: { group: 'inputs', order: 50 },
    keywords: ['pulse', 'flash', 'color animation', 'blink', 'cycle', 'rainbow'],
    // "Animated colour 2", "Animated start colour 1": which colour it drives, like the static ones.
    nodeTitle: (node) => {
      const name = node.target.kind === 'konst' ? konstColorName(node.target.slot) : colorRegisterName(node.target.slot);
      return `Animated ${name.charAt(0).toLowerCase()}${name.slice(1)}`;
    },
    caption: (node) => formatSeconds(node.duration),
    create: (base, { doc, graph }) => {
      const slot = freeKonstSlot(graph);
      const start = doc?.konstColors[slot] ?? { r: 1, g: 1, b: 1, a: 1 };
      // A pulse: from the colour the slot holds now, up to white and back.
      return {
        ...base,
        type: 'animatedColor',
        target: { kind: 'konst', slot },
        duration: DEFAULT_ANIMATION_FRAMES,
        loop: true,
        keys: [
          { frame: 0, color: { ...start } },
          { frame: DEFAULT_ANIMATION_FRAMES / 2, color: { r: 1, g: 1, b: 1, a: start.a } },
          { frame: DEFAULT_ANIMATION_FRAMES, color: { ...start } },
        ],
        animateRgb: true,
        animateAlpha: false,
      };
    },
    parameterFields: { colours: ANIMATED_COLOURS_PARAMETER, duration: ANIMATED_DURATION_PARAMETER },
    bodyHeight: () => 26,
  }),
  defineNodeUi({
    type: 'register',
    title: 'Start colour',
    summary: 'The colour a scratch slot starts at, before any step writes to it.',
    category: 'source',
    palette: { group: 'inputs', order: 60 },
    keywords: ['register', 'initial colour'],
    nodeTitle: (node) => colorRegisterName(node.slot),
    create: (base) => ({ ...base, type: 'register', slot: 0 }),
    parameter: REGISTER_PARAMETER,
    bodyHeight: () => 28,
  }),
  defineNodeUi({
    type: 'value',
    title: 'Value',
    summary: 'A plain number — 0, a half or 1 — for feeding several inputs at once. A single input can hold one inline instead.',
    category: 'source',
    palette: { group: 'inputs', order: 70 },
    keywords: ['number', 'constant', 'scalar', '0', '1', 'half'],
    caption: (node) => String(node.value),
    create: (base) => ({ ...base, type: 'value', value: 1 }),
    bodyHeight: () => 26,
  }),
  defineNodeUi({
    type: 'texCoord',
    title: 'Texture coordinate',
    summary: 'Where a texture sits on the surface: the mesh\'s UVs, a reflection or a projection, with tiling, offset and rotation.',
    category: 'coordinate',
    palette: { group: 'coordinates', order: 10 },
    hotkey: 'U',
    keywords: ['uv', 'texcoord', 'tiling', 'repeat', 'tile', 'offset', 'reflection', 'projection'],
    create: (base) => ({ ...base, type: 'texCoord', source: { kind: 'uvSet', set: 0 }, tilingU: 1, tilingV: 1, offsetU: 0, offsetV: 0, rotation: 0 }),
    parameter: TILING_PARAMETER,
    bodyHeight: () => 20,
  }),
  defineNodeUi({
    type: 'panner',
    title: 'Panner',
    summary: 'Scrolls a texture at a steady speed — flowing water, moving roads, conveyor belts.',
    category: 'coordinate',
    palette: { group: 'coordinates', order: 20 },
    hotkey: 'P',
    keywords: ['scroll', 'pan', 'move', 'flow', 'conveyor', 'waterfall'],
    // A gentle scroll across, the commonest thing a course texture does.
    create: (base) => ({ ...base, type: 'panner', speedU: 0.1, speedV: 0 }),
    parameter: PANNER_PARAMETER,
    bodyHeight: () => 22,
  }),
  defineNodeUi({
    type: 'rotator',
    title: 'Rotator',
    summary: 'Spins a texture at a steady speed around its centre.',
    category: 'coordinate',
    palette: { group: 'coordinates', order: 30 },
    hotkey: 'R',
    keywords: ['rotate', 'spin', 'turn', 'wheel'],
    create: (base) => ({ ...base, type: 'rotator', speed: 30 }),
    parameter: ROTATOR_PARAMETER,
    bodyHeight: () => 22,
  }),
  defineNodeUi({
    type: 'uvAnimation',
    title: 'UV animation',
    summary: 'Moves, spins or stretches a texture along keyframes, for motion that is not a steady speed.',
    category: 'coordinate',
    palette: { group: 'coordinates', order: 40 },
    keywords: ['keyframe', 'bob', 'wobble', 'texture animation'],
    caption: (node) => formatSeconds(node.duration),
    create: (base) => ({
      ...base,
      type: 'uvAnimation',
      duration: DEFAULT_ANIMATION_FRAMES,
      loop: true,
      tracks: { offsetU: defaultTrack(0, DEFAULT_ANIMATION_FRAMES) },
    }),
    bodyHeight: () => 26,
  }),
  defineNodeUi({
    type: 'multiply',
    title: 'Multiply',
    summary: 'Multiplies two things together. Tinting and masking are both this.',
    category: 'math',
    palette: { group: 'maths', order: 10 },
    hotkey: 'M',
    keywords: STEP_KEYWORDS.multiply,
    stepResult: true,
    create: (base) => ({ ...base, type: 'multiply' }),
  }),
  defineNodeUi({
    type: 'add',
    title: 'Add',
    summary: 'Adds two things together. Brightens, and stacks glows.',
    category: 'math',
    palette: { group: 'maths', order: 20 },
    hotkey: 'A',
    keywords: STEP_KEYWORDS.add,
    stepResult: true,
    create: (base) => ({ ...base, type: 'add' }),
  }),
  defineNodeUi({
    type: 'subtract',
    title: 'Subtract',
    summary: 'Takes one thing away from another.',
    category: 'math',
    palette: { group: 'maths', order: 30 },
    keywords: STEP_KEYWORDS.subtract,
    stepResult: true,
    create: (base) => ({ ...base, type: 'subtract' }),
  }),
  defineNodeUi({
    type: 'lerp',
    title: 'Lerp',
    summary: 'Fades between two things by a third. One whole hardware step, exactly.',
    category: 'math',
    palette: { group: 'maths', order: 40 },
    hotkey: 'L',
    keywords: ['mix', 'blend', 'fade', 'linear interpolate', 'interpolate'],
    stepResult: true,
    create: (base) => ({ ...base, type: 'lerp' }),
  }),
  defineNodeUi({
    type: 'scale',
    title: 'Scale',
    summary: 'Brightens or darkens by a fixed amount, with an optional shift and clamp. Free.',
    category: 'math',
    palette: { group: 'maths', order: 50 },
    keywords: ['brightness', 'brighter', 'glow', 'multiply by', 'double', 'halve', 'clamp'],
    stepResult: true,
    caption: (node) => `x${node.scale}${node.bias === 0 ? '' : node.bias > 0 ? ' +0.5' : ' -0.5'}`,
    create: (base) => ({ ...base, type: 'scale', scale: 2, bias: 0, clamp: true }),
    parameter: SCALE_FACTOR_PARAMETER,
    parameterFields: { factor: SCALE_FACTOR_PARAMETER },
  }),
  defineNodeUi({
    type: 'alphaAsColor',
    title: 'Alpha as colour',
    summary: 'Uses an alpha where a colour is wanted, so one image\'s transparency can tint or blend another.',
    category: 'source',
    palette: { group: 'advanced', order: 10 },
    keywords: ['alpha', 'transparency', 'see-through', 'mask', 'component mask'],
    create: (base) => ({ ...base, type: 'alphaAsColor' }),
  }),
  defineNodeUi({
    type: 'storedValue',
    title: 'Stored value',
    summary: 'Reads a slot back: whatever the steps before this one left in it.',
    category: 'source',
    palette: { group: 'advanced', order: 20 },
    keywords: ['register', 'slot', 'previous'],
    nodeTitle: (node) => storedSlotName(node.slot),
    create: (base) => ({ ...base, type: 'storedValue', slot: 'prev' }),
  }),
  defineNodeUi({
    type: 'compare',
    title: 'Compare',
    summary: 'Picks one of two things depending on how two others compare.',
    category: 'math',
    palette: { group: 'advanced', order: 30 },
    keywords: ['if', 'greater', 'equal', 'condition'],
    stepResult: true,
    caption: (node) => {
      const option = TEV_OP_OPTIONS.find((entry) => entry.numeric === node.op);
      return option ? String(option.label) : null;
    },
    create: (base) => ({ ...base, type: 'compare', op: 8 as never }),
  }),
  defineNodeUi({
    type: 'indirectWarp',
    title: 'Warp coordinates',
    summary: 'Uses one texture to push another texture\'s coordinates about — water, heat haze.',
    category: 'math',
    palette: { group: 'advanced', order: 40 },
    keywords: ['distortion', 'indirect', 'refraction', 'heat haze', 'bump offset'],
    caption: (node) => `stage ${node.indStage + 1}`,
    create: (base) => ({
      ...base,
      type: 'indirectWarp',
      indStage: 0,
      matrix: 1 as never,
      format: 0 as never,
      bias: 0 as never,
      wrapS: 0 as never,
      wrapT: 0 as never,
      addPrevious: false,
    }),
  }),
  defineNodeUi({
    type: 'comment',
    title: 'Comment',
    summary: 'A note to yourself. Never becomes anything in the material.',
    category: 'note',
    palette: { group: 'notes', order: 10 },
    hotkey: 'C',
    keywords: ['note', 'frame', 'group', 'box'],
    shape: 'frame',
    create: (base) => ({ ...base, type: 'comment', width: 240, height: 120, text: 'Note' }),
  }),
  defineNodeUi({
    // Never in the palette and never made by hand: only the decompiler has a stage to put in one.
    type: 'rawStage',
    title: 'Special step',
    summary: 'A step this editor cannot draw as nodes, copied out of the file exactly as it was.',
    category: 'raw',
    caption: () => 'from the file',
    // The decompiler's one sentence (clamped to four lines) and the "Convert to nodes" button.
    bodyHeight: () => 92,
  }),
];

/** Palette entries that insert several wired nodes at once. */
export const BUILTIN_RECIPES: readonly NodeRecipe[] = [];
