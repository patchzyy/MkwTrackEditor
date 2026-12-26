// Texture, UV, time and procedural nodes, editor half: names, palette places, defaults. Their
// Details settings are in `texture.views.tsx`, their compiler half in
// `src/lib/gxMaterial/nodes/texture.ts`.

import type { WaveShape } from '../../../lib/gxMaterial/graphWave';
import { defineNodeUi, type NodeRecipe, type NodeUiDef } from './uiRegistry';

export const WAVE_SHAPE_LABELS: Record<WaveShape, string> = {
  sine: 'Sine',
  smooth: 'Smooth',
  triangle: 'Triangle',
  sawtooth: 'Sawtooth',
  square: 'Square',
};

export const TEXTURE_NODE_UI: readonly NodeUiDef[] = [
  defineNodeUi({
    type: 'wave',
    title: 'Wave',
    summary: 'A value that swings back and forth over time. Wire it into an Animated colour, Panner or Rotator to make it pulse.',
    category: 'time',
    palette: { group: 'time', order: 10 },
    hotkey: 'W',
    keywords: ['time', 'sine', 'sin', 'oscillate', 'pulse', 'bob', 'triangle', 'sawtooth', 'square'],
    caption: (node) => `${WAVE_SHAPE_LABELS[node.shape] ?? node.shape}, ${Math.round(node.period * 100) / 100} s`,
    socketLabels: { out: 'Wave' },
    create: (base) => ({ ...base, type: 'wave', shape: 'sine', period: 2, phase: 0, min: 0, max: 1 }),
  }),
  defineNodeUi({
    type: 'distortion',
    title: 'Distortion',
    summary: 'Pushes a texture about by a distortion map: heat haze, rippling water, wobbly glass. Put a Panner on the map to make it move.',
    category: 'coordinate',
    palette: { group: 'coordinates', order: 60 },
    hotkey: 'B',
    keywords: ['bump offset', 'refraction', 'heat haze', 'ripple', 'warp', 'dudv', 'normal map', 'indirect'],
    nodeTitle: (node) => `Distortion (texture ${node.sampler + 1})`,
    caption: (node) => `${Math.round(Math.hypot(node.strengthU, node.strengthV) * 10) / 10} px`,
    socketLabels: { uv: 'UV', mapUv: 'Map UV' },
    create: (base, { doc }) => ({
      ...base,
      type: 'distortion',
      // The second layer, if there is one: the first is usually the texture being distorted.
      sampler: (doc?.samplers.length ?? 0) > 1 ? 1 : 0,
      texCoord: 0,
      strengthU: 4,
      strengthV: 4,
      angle: 0,
      centered: true,
    }),
  }),
  defineNodeUi({
    type: 'flipbookSheet',
    title: 'Flipbook sheet',
    summary: 'Plays the cells of one image laid out as a grid, one after another, like a sprite sheet.',
    category: 'coordinate',
    palette: { group: 'coordinates', order: 70 },
    keywords: ['subuv', 'sub uv', 'sprite sheet', 'atlas', 'cells', 'frames'],
    caption: (node) => `${node.columns}×${node.rows}, ${node.framesPerSecond} fps`,
    create: (base) => ({ ...base, type: 'flipbookSheet', columns: 4, rows: 4, frameCount: 16, startCell: 0, framesPerSecond: 12, loop: true }),
  }),
];

export const TEXTURE_RECIPES: readonly NodeRecipe[] = [];
