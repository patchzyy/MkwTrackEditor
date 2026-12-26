// Maths and colour operations (One minus, Clamp, blend modes, desaturate, constants...), editor half:
// names, palette places, defaults. Their Details settings are in `math.views.tsx`, their compiler
// half in `src/lib/gxMaterial/nodes/math.ts`.

import type { GraphBlendMode, GraphChannel } from '../../../lib/gxMaterial/nodes/math';
import { defineNodeUi, type NodeRecipe, type NodeUiDef } from './uiRegistry';

export const BLEND_MODE_LABELS: Record<GraphBlendMode, string> = {
  multiply: 'Multiply',
  screen: 'Screen',
  overlay: 'Overlay',
  softLight: 'Soft light',
  hardLight: 'Hard light',
  darken: 'Darken',
  lighten: 'Lighten',
  difference: 'Difference',
  exclusion: 'Exclusion',
  linearDodge: 'Linear dodge (add)',
  linearBurn: 'Linear burn',
  linearLight: 'Linear light',
  subtract: 'Subtract',
};

const CHANNEL_LETTER: Record<GraphChannel, string> = { r: 'R', g: 'G', b: 'B', a: 'A' };

/** "×0.25" style number, short enough for a caption. */
function short(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** A maths node with nothing to set but its inputs: the common shape below. */
function simple(
  type: 'oneMinus' | 'saturate' | 'clamp' | 'min' | 'max' | 'divide' | 'difference' | 'if' | 'step' | 'smoothstep' | 'makeColor',
  fields: Pick<NodeUiDef, 'title' | 'summary' | 'keywords' | 'palette' | 'hotkey' | 'socketLabels'> & { category?: NodeUiDef['category'] },
): NodeUiDef {
  return defineNodeUi({
    type,
    category: 'math',
    stepResult: true,
    create: (base) => ({ ...base, type }),
    ...fields,
  });
}

export const MATH_NODE_UI: readonly NodeUiDef[] = [
  defineNodeUi({
    type: 'colorValue',
    title: 'Constant colour',
    summary: 'A colour typed straight into the graph. The compiler finds it a free colour slot by itself.',
    category: 'source',
    palette: { group: 'inputs', order: 45 },
    hotkey: '3',
    keywords: ['constant3vector', 'constant4vector', 'color', 'rgb', 'rgba', 'vector'],
    create: (base) => ({ ...base, type: 'colorValue', color: { r: 1, g: 1, b: 1, a: 1 } }),
    bodyHeight: () => 28,
  }),
  simple('oneMinus', {
    title: 'One minus',
    summary: 'Flips a value: white becomes black, opaque becomes clear. Usually free.',
    palette: { group: 'maths', order: 60 },
    hotkey: 'O',
    keywords: ['1-x', 'invert', 'inverse', 'flip', 'negate'],
  }),
  simple('saturate', {
    title: 'Saturate',
    summary: 'Keeps a value between 0 and 1. Every step clamps already, so this is nearly always free.',
    palette: { group: 'maths', order: 70 },
    keywords: ['clamp 0 1', 'limit'],
  }),
  simple('clamp', {
    title: 'Clamp',
    summary: 'Keeps a value between a lowest and a highest value.',
    palette: { group: 'maths', order: 80 },
    keywords: ['limit', 'range', 'min max'],
    socketLabels: { min: 'Min', max: 'Max' },
  }),
  simple('min', {
    title: 'Min',
    summary: 'Takes the darker (smaller) of two values, channel by channel.',
    palette: { group: 'maths', order: 90 },
    keywords: ['minimum', 'smaller', 'darken', 'lowest'],
  }),
  simple('max', {
    title: 'Max',
    summary: 'Takes the brighter (larger) of two values, channel by channel.',
    palette: { group: 'maths', order: 100 },
    keywords: ['maximum', 'larger', 'lighten', 'highest'],
  }),
  defineNodeUi({
    type: 'power',
    title: 'Power',
    summary: 'Multiplies a value by itself a few times: makes the darks darker and tightens highlights.',
    category: 'math',
    palette: { group: 'maths', order: 110 },
    hotkey: 'E',
    keywords: ['exponent', 'pow', 'square', 'gamma', 'falloff'],
    stepResult: true,
    caption: (node) => `^${node.exponent}`,
    create: (base) => ({ ...base, type: 'power', exponent: 2 }),
  }),
  simple('divide', {
    title: 'Divide',
    summary: 'Divides by a fixed number typed into B. The hardware cannot divide by a texture or another result.',
    palette: { group: 'maths', order: 120 },
    keywords: ['/', 'over', 'ratio'],
  }),
  simple('difference', {
    title: 'Difference',
    summary: 'How far apart two values are, always positive: |A − B|.',
    palette: { group: 'maths', order: 130 },
    keywords: ['abs', 'absolute', 'distance', '|a-b|'],
  }),
  simple('if', {
    title: 'If',
    summary: 'Compares A with B and picks one of three inputs: one for above, one for equal, one for below.',
    palette: { group: 'logic', order: 10 },
    hotkey: 'I',
    keywords: ['compare', 'branch', 'condition', 'greater', 'less', 'equal', 'select'],
    socketLabels: { above: 'A > B', equal: 'A = B', below: 'A < B' },
  }),
  simple('step', {
    title: 'Step',
    summary: 'A hard edge: 1 where the input reaches the edge value, 0 below it.',
    palette: { group: 'logic', order: 20 },
    keywords: ['threshold', 'cutoff', 'edge', 'mask'],
    socketLabels: { edge: 'Edge' },
  }),
  simple('smoothstep', {
    title: 'Smoothstep',
    summary: 'A soft edge: fades smoothly from 0 to 1 as the input goes from Min to Max.',
    palette: { group: 'logic', order: 30 },
    keywords: ['smooth step', 'soft threshold', 'fade', 'feather'],
    socketLabels: { min: 'Min', max: 'Max' },
  }),
  defineNodeUi({
    type: 'remap',
    title: 'Remap',
    summary: 'Stretches a value from one range into another, like turning 0.2..0.8 into 0..1.',
    category: 'math',
    palette: { group: 'maths', order: 140 },
    keywords: ['range', 'map range', 'rescale', 'normalize', 'fit'],
    stepResult: true,
    caption: (node) => `${short(node.inMin)}–${short(node.inMax)} → ${short(node.outMin)}–${short(node.outMax)}`,
    create: (base) => ({ ...base, type: 'remap', inMin: 0, inMax: 1, outMin: 0, outMax: 1 }),
  }),
  defineNodeUi({
    type: 'cheapContrast',
    title: 'Cheap contrast',
    summary: 'Pushes darks darker and lights lighter around the middle grey.',
    category: 'colour',
    palette: { group: 'colour', order: 10 },
    keywords: ['contrast', 'punch', 'levels'],
    stepResult: true,
    caption: (node) => `${node.contrast >= 0 ? '+' : ''}${short(node.contrast)}`,
    create: (base) => ({ ...base, type: 'cheapContrast', contrast: 0.5 }),
  }),
  defineNodeUi({
    type: 'blend',
    title: 'Blend',
    summary: 'Layers one colour over another the way an image editor does: Screen, Overlay, Soft light and more.',
    category: 'colour',
    palette: { group: 'colour', order: 20 },
    keywords: ['blend mode', 'screen', 'overlay', 'soft light', 'hard light', 'dodge', 'burn', 'layer', 'photoshop'],
    stepResult: true,
    caption: (node) => BLEND_MODE_LABELS[node.mode] ?? node.mode,
    socketLabels: { base: 'Base', blend: 'Blend', opacity: 'Opacity' },
    create: (base) => ({ ...base, type: 'blend', mode: 'overlay' }),
  }),
  defineNodeUi({
    type: 'desaturate',
    title: 'Desaturation',
    summary: 'Drains the colour towards grey. Fraction 1 is fully grey, 0 leaves it alone.',
    category: 'colour',
    palette: { group: 'colour', order: 30 },
    keywords: ['grayscale', 'greyscale', 'black and white', 'luminance', 'saturation'],
    stepResult: true,
    socketLabels: { in: 'In', fraction: 'Fraction' },
    create: (base) => ({ ...base, type: 'desaturate', luminance: [0.3, 0.59, 0.11] }),
  }),
  defineNodeUi({
    type: 'breakOut',
    title: 'Break out channels',
    summary: 'Splits a texture or vertex colour into its red, green, blue and alpha, each as its own grey value.',
    category: 'colour',
    palette: { group: 'colour', order: 40 },
    keywords: ['component mask', 'split', 'channels', 'red', 'green', 'blue', 'separate'],
    socketLabels: { in: 'In', r: 'R', g: 'G', b: 'B', a: 'A' },
    create: (base) => ({ ...base, type: 'breakOut' }),
  }),
  defineNodeUi({
    type: 'swizzle',
    title: 'Swizzle',
    summary: 'Reorders a texture\'s channels: show its alpha as colour, swap red and blue, and so on. Wire it straight from a texture.',
    category: 'colour',
    palette: { group: 'colour', order: 50 },
    hotkey: 'X',
    keywords: ['channel mask', 'component mask', 'reorder', 'swap channels', 'rgba'],
    caption: (node) => `${node.channels.map((channel) => CHANNEL_LETTER[channel]).join('')}${CHANNEL_LETTER[node.alpha]}`,
    socketLabels: { in: 'In' },
    create: (base) => ({ ...base, type: 'swizzle', channels: ['r', 'g', 'b'], alpha: 'a' }),
  }),
  simple('makeColor', {
    title: 'Make colour',
    summary: 'Builds a colour out of separate red, green, blue and alpha values.',
    category: 'colour',
    palette: { group: 'colour', order: 60 },
    keywords: ['append', 'combine', 'merge channels', 'make float4', 'rgba'],
    socketLabels: { r: 'R', g: 'G', b: 'B', a: 'A' },
  }),
];

export const MATH_RECIPES: readonly NodeRecipe[] = [];
