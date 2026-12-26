// What the built-in nodes can expose as a named parameter, and how each value is read and written.
// A Colour node's colour and a Texture node's image live in the material; a Panner's speed lives on
// the node. Either way the binding hands back the replacement.

import type { GxMaterialDoc, ShaderGraph } from '../../../lib/gxMaterial/types';
import type { ParameterBinding } from './uiRegistry';

const clamp01 = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value);

/** The texture slot a coordinate node ends up feeding, followed through reroutes and other coordinate nodes. */
export function coordinateTarget(graph: ShaderGraph, nodeId: string, seen = new Set<string>()): string {
  if (seen.has(nodeId)) return `node:${nodeId}`;
  seen.add(nodeId);
  for (const edge of graph.edges) {
    if (edge.from.node !== nodeId) continue;
    const to = graph.nodes.find((node) => node.id === edge.to.node);
    if (!to) continue;
    if (to.type === 'texture' || to.type === 'flipbook') return `sampler:${to.sampler}`;
    const deeper = coordinateTarget(graph, to.id, seen);
    if (!deeper.startsWith('node:')) return deeper;
  }
  return `node:${nodeId}`;
}

export const KONST_PARAMETER: ParameterBinding<'constant'> = {
  kind: 'colour',
  identity: (node) => `konst:${node.slot}`,
  read: (node, doc) => {
    const color = doc.konstColors[node.slot];
    return color ? { kind: 'colour', color: { ...color } } : null;
  },
  write: (node, doc, value) => {
    if (value.kind !== 'colour' || !doc.konstColors[node.slot]) return {};
    const konstColors = [...doc.konstColors] as GxMaterialDoc['konstColors'];
    const { r, g, b, a } = value.color;
    konstColors[node.slot] = { r: clamp01(r), g: clamp01(g), b: clamp01(b), a: clamp01(a) };
    return { doc: { ...doc, konstColors } };
  },
};

function withKonst(doc: GxMaterialDoc, slot: number, patch: Partial<GxMaterialDoc['konstColors'][number]>): GxMaterialDoc | undefined {
  const current = doc.konstColors[slot];
  if (!current) return undefined;
  const konstColors = [...doc.konstColors] as GxMaterialDoc['konstColors'];
  konstColors[slot] = { ...current, ...patch };
  return { ...doc, konstColors };
}

/** A colour slot's colour without its alpha: a Tint, where the alpha is something else's business. */
export const KONST_RGB_PARAMETER: ParameterBinding<'constant'> = {
  kind: 'colour',
  alpha: false,
  identity: (node) => `konst:${node.slot}:rgb`,
  read: KONST_PARAMETER.read,
  write: (node, doc, value) => {
    if (value.kind !== 'colour') return {};
    const next = withKonst(doc, node.slot, { r: clamp01(value.color.r), g: clamp01(value.color.g), b: clamp01(value.color.b) });
    return next ? { doc: next } : {};
  },
};

/** A colour slot's alpha alone, as 0..1: Opacity. */
export const KONST_ALPHA_PARAMETER: ParameterBinding<'constant'> = {
  kind: 'scalar',
  slider: true,
  step: 0.01,
  min: 0,
  max: 1,
  identity: (node) => `konst:${node.slot}:alpha`,
  read: (node, doc) => (doc.konstColors[node.slot] ? { kind: 'scalar', value: doc.konstColors[node.slot].a } : null),
  write: (node, doc, value) => {
    if (value.kind !== 'scalar') return {};
    const next = withKonst(doc, node.slot, { a: clamp01(value.value) });
    return next ? { doc: next } : {};
  },
};

/** A colour slot used as one grey amount, 0..1: a strength. */
export const KONST_AMOUNT_PARAMETER: ParameterBinding<'constant'> = {
  kind: 'scalar',
  slider: true,
  step: 0.01,
  min: 0,
  max: 1,
  identity: (node) => `konst:${node.slot}:amount`,
  read: (node, doc) => {
    const color = doc.konstColors[node.slot];
    return color ? { kind: 'scalar', value: (color.r + color.g + color.b) / 3 } : null;
  },
  write: (node, doc, value) => {
    if (value.kind !== 'scalar') return {};
    const amount = clamp01(value.value);
    const next = withKonst(doc, node.slot, { r: amount, g: amount, b: amount });
    return next ? { doc: next } : {};
  },
};

/** A Scale node's factor, as Brightness. */
export const SCALE_FACTOR_PARAMETER: ParameterBinding<'scale'> = {
  kind: 'choice',
  options: [
    { value: 1, label: '×1' },
    { value: 2, label: '×2' },
    { value: 4, label: '×4' },
  ],
  identity: (node, graph) => `scale:${graph.nodes.indexOf(node)}`,
  read: (node) => ({ kind: 'choice', value: node.scale }),
  write: (node, _doc, value) => {
    if (value.kind !== 'choice' || ![0.5, 1, 2, 4].includes(value.value)) return {};
    return { node: { ...node, scale: value.value as 0.5 | 1 | 2 | 4 } };
  },
};

/** The two colours an Animated colour fades between: the first and last key, and the middle one. */
export const ANIMATED_COLOURS_PARAMETER: ParameterBinding<'animatedColor'> = {
  kind: 'colourPair',
  identity: (node) => `animated:${node.target.kind}:${node.target.slot}:colours`,
  read: (node) => {
    if (node.keys.length === 0) return null;
    const first = node.keys[0].color;
    const second = node.keys[Math.floor(node.keys.length / 2)]?.color ?? first;
    return { kind: 'colourPair', first: { ...first }, second: { ...second } };
  },
  write: (node, _doc, value) => {
    if (value.kind !== 'colourPair' || node.keys.length === 0) return {};
    const middle = Math.floor(node.keys.length / 2);
    const keys = node.keys.map((key, index) => ({
      ...key,
      color: index === middle && node.keys.length > 1 ? { ...value.second } : index === 0 || index === node.keys.length - 1 ? { ...value.first } : key.color,
    }));
    return { node: { ...node, keys } };
  },
};

/** How long one cycle of an Animated colour takes, in seconds; the keys are stretched to fit. */
export const ANIMATED_DURATION_PARAMETER: ParameterBinding<'animatedColor'> = {
  kind: 'scalar',
  unit: 's',
  step: 0.1,
  min: 0.1,
  max: 60,
  identity: (node) => `animated:${node.target.kind}:${node.target.slot}:duration`,
  read: (node) => ({ kind: 'scalar', value: Math.round((node.duration / 60) * 100) / 100 }),
  write: (node, _doc, value) => {
    if (value.kind !== 'scalar') return {};
    const duration = Math.max(6, Math.min(3600, Math.round(value.value * 60)));
    if (duration === node.duration) return {};
    const factor = duration / node.duration;
    return { node: { ...node, duration, keys: node.keys.map((key) => ({ ...key, frame: Math.round(key.frame * factor) })) } };
  },
};

/** Start colours are stored as hardware integers, 255 meaning 1; the parameter shows them as 0..1. */
export const REGISTER_PARAMETER: ParameterBinding<'register'> = {
  kind: 'colour',
  identity: (node) => `register:${node.slot}`,
  read: (node, doc) => {
    const color = doc.colorRegisters[node.slot];
    return color ? { kind: 'colour', color: { r: clamp01(color.r / 255), g: clamp01(color.g / 255), b: clamp01(color.b / 255), a: clamp01(color.a / 255) } } : null;
  },
  write: (node, doc, value) => {
    if (value.kind !== 'colour' || !doc.colorRegisters[node.slot]) return {};
    const colorRegisters = [...doc.colorRegisters] as GxMaterialDoc['colorRegisters'];
    const to = (channel: number) => Math.round(clamp01(channel) * 255);
    colorRegisters[node.slot] = { r: to(value.color.r), g: to(value.color.g), b: to(value.color.b), a: to(value.color.a) };
    return { doc: { ...doc, colorRegisters } };
  },
};

export const TEXTURE_PARAMETER: ParameterBinding<'texture'> = {
  kind: 'texture',
  identity: (node) => `sampler:${node.sampler}`,
  read: (node, doc) => (doc.samplers[node.sampler] ? { kind: 'texture', texture: doc.samplers[node.sampler].texture } : null),
  write: (node, doc, value) => {
    if (value.kind !== 'texture' || !doc.samplers[node.sampler]) return {};
    const samplers = doc.samplers.map((layer, index) => (index === node.sampler ? { ...layer, texture: value.texture } : layer));
    return { doc: { ...doc, samplers } };
  },
};

export const PANNER_PARAMETER: ParameterBinding<'panner'> = {
  kind: 'vector2',
  unit: 'tiles/s',
  step: 0.01,
  axes: ['Across', 'Down'],
  identity: (node, graph) => `panner@${coordinateTarget(graph, node.id)}`,
  read: (node) => ({ kind: 'vector2', x: node.speedU, y: node.speedV }),
  write: (node, _doc, value) => (value.kind === 'vector2' ? { node: { ...node, speedU: value.x, speedV: value.y } } : {}),
};

export const ROTATOR_PARAMETER: ParameterBinding<'rotator'> = {
  kind: 'scalar',
  unit: '°/s',
  step: 1,
  identity: (node, graph) => `rotator@${coordinateTarget(graph, node.id)}`,
  read: (node) => ({ kind: 'scalar', value: node.speed }),
  write: (node, _doc, value) => (value.kind === 'scalar' ? { node: { ...node, speed: value.value } } : {}),
};

export const TILING_PARAMETER: ParameterBinding<'texCoord'> = {
  kind: 'vector2',
  unit: '×',
  step: 0.1,
  axes: ['Across', 'Down'],
  identity: (node, graph) => `tiling@${coordinateTarget(graph, node.id)}`,
  read: (node) => ({ kind: 'vector2', x: node.tilingU, y: node.tilingV }),
  write: (node, _doc, value) => (value.kind === 'vector2' ? { node: { ...node, tilingU: value.x, tilingV: value.y } } : {}),
};
