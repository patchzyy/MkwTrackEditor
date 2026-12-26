// The simple half of material editing: looks, and the small graph edits behind the plain controls.
//
// Everything here turns one click into one `MaterialEdit`: the finished material (already compiled
// when the shader changed), its animations when they changed, the new graph when there is one, and
// any textures the archive has to gain first. A host writes it as one undo step. Nothing here knows
// about bytes or history; the compiler comes in through `library`, so the material library can stay
// lazily loaded. Pure, and tested in `looks.test.ts`.

import { withCompiledShader } from '../../lib/gxMaterial/types';
import type {
  GraphNode,
  GraphOutputNode,
  GxAnimTimebase,
  GxColor,
  GxMaterialAnimDoc,
  GxMaterialDoc,
  ShaderGraph,
  ShaderGraphPreset,
} from '../../lib/gxMaterial/types';
import { addNodeWired, autoLayout, createNode, inputSource, newId, type EditorShaderGraph } from './graphModel';
import type { ImportedTexture } from './MaterialInspector';
import type { GxMaterialLibrary } from './materialLibrary';
import { ensureLayerCount, patchSampler, removeLayer } from './materialDoc';
import { applyMaterialAttributes, getBlendMode, setLightFrom, usedKonstColors } from './materialSimple';
import type { ParameterValue } from './nodes';
import { collectParameters, writeParameter, type MaterialParameter } from './parameters';

/**
 * One user action on a material, ready to be written as one undo step.
 *
 * - `doc` is the whole material after the action (compiled, when the shader changed).
 * - `animations`, when present, replaces the material's animations; absent means unchanged.
 * - `graph`, when present, is the material's shader graph from now on, and it drives the material
 *   (the host marks it edited, so its compile is what gets written).
 * - `newTextures` are added to the archive before the material is written.
 */
export interface MaterialEdit {
  doc: GxMaterialDoc;
  animations?: GxMaterialAnimDoc;
  graph?: EditorShaderGraph;
  newTextures?: ImportedTexture[];
  status: string;
}

export type EditResult = { ok: true; edit: MaterialEdit } | { ok: false; reason: string };

export type LookLibrary = Pick<GxMaterialLibrary, 'compileShaderGraph' | 'createEmptyMaterialAnimDoc' | 'encodeReflectionMap' | 'looksLikeReflectionMap'>;

/** What the simple controls need to know about the material on screen. */
export interface MaterialContext {
  doc: GxMaterialDoc;
  /** The shader graph on screen (decompiled when the host has none of its own). */
  graph: EditorShaderGraph | null;
  /** The material's animations; null when the host never decoded them. */
  animations: GxMaterialAnimDoc | null;
  timebase?: GxAnimTimebase;
  /** Every texture in the archive, by name. */
  textures: readonly { name: string }[];
}

/** Compiles `graph` over `doc` and packs the result as one edit, or says why it cannot. */
export function compileEdit(library: LookLibrary, ctx: MaterialContext, graph: EditorShaderGraph, doc: GxMaterialDoc, status: string): EditResult {
  const animations = ctx.animations ?? library.createEmptyMaterialAnimDoc();
  const compiled = library.compileShaderGraph(graph, doc, { animations, ...(ctx.timebase ? { timebase: ctx.timebase } : {}) });
  if (!compiled.ok) {
    const error = compiled.diagnostics.find((diagnostic) => diagnostic.severity === 'error');
    return { ok: false, reason: error?.message ?? 'The shader would not compile.' };
  }
  const next = withCompiledShader(doc, compiled);
  const edit: MaterialEdit = { doc: next, graph, status };
  if (compiled.animations && JSON.stringify(compiled.animations) !== JSON.stringify(animations)) edit.animations = compiled.animations;
  return { ok: true, edit };
}

// ---------------------------------------------------------------------------------- looks

/** The texture a look keeps: the material's first layer, else the archive's first texture. */
export function mainTexture(ctx: Pick<MaterialContext, 'doc' | 'textures'>): string {
  return ctx.doc.samplers[0]?.texture || ctx.textures[0]?.name || '';
}

/** An archive texture that already reads as a reflection map, or null. */
export function existingReflectionMap(library: Pick<LookLibrary, 'looksLikeReflectionMap'>, ctx: Pick<MaterialContext, 'doc' | 'textures'>): string | null {
  const own = ctx.doc.samplers.find((sampler) => library.looksLikeReflectionMap(sampler.texture));
  if (own) return own.texture;
  return ctx.textures.find((texture) => library.looksLikeReflectionMap(texture.name))?.name ?? null;
}

function usesLighting(graph: ShaderGraph): boolean {
  return graph.nodes.some((node) => (node.type === 'output' && node.shadingModel === 'lit') || (node.type === 'vertexColor' && node.channel === 0));
}

function cloneGraph(graph: ShaderGraph): ShaderGraph {
  return JSON.parse(JSON.stringify(graph)) as ShaderGraph;
}

/**
 * Applies a look: its graph, its colour defaults and material settings, the material's main texture
 * in every layer that wants it, and a reflection map (the archive's own, or a bundled one added in
 * the same edit) where the look reflects.
 */
export function applyLook(library: LookLibrary, ctx: MaterialContext, preset: ShaderGraphPreset): EditResult {
  const main = mainTexture(ctx);
  const roles = preset.layers ?? new Array(preset.samplerCount).fill('main');
  let doc = ensureLayerCount(ctx.doc, preset.samplerCount, main);
  // The look's layers are all the material keeps: a layer no step reads would still carry its old
  // coordinate setup (a light map's environment mapping) with no coordinates left to drive it.
  while (doc.samplers.length > Math.max(1, preset.samplerCount)) doc = removeLayer(doc, doc.samplers.length - 1);
  const newTextures: ImportedTexture[] = [];
  let reflection: string | null = null;
  if (roles.includes('reflection')) {
    reflection = existingReflectionMap(library, ctx);
    if (!reflection) {
      const bundled = library.encodeReflectionMap('chrome');
      newTextures.push(bundled);
      reflection = bundled.name;
    }
  }
  const second = ctx.doc.samplers[1]?.texture;
  roles.forEach((role, index) => {
    const texture = role === 'reflection' ? reflection ?? main : role === 'overlay' ? (second && second !== main ? second : main) : main;
    if (doc.samplers[index] && doc.samplers[index].texture !== texture) doc = patchSampler(doc, index, { texture });
    // The look lays its other layers out by UV; the reflection's mapping comes from its graph.
    if (role !== 'reflection' && doc.samplers[index] && doc.samplers[index].mapMode !== 'texcoord') doc = patchSampler(doc, index, { mapMode: 'texcoord' });
  });
  // A texture-free look still keeps one layer; nothing samples it, so it needs no coordinates either.
  for (let index = roles.length; index < doc.samplers.length; index++) {
    if (doc.samplers[index].mapMode !== 'texcoord') doc = patchSampler(doc, index, { mapMode: 'texcoord' });
  }
  if (preset.konstColors) {
    const konstColors = [...doc.konstColors] as GxMaterialDoc['konstColors'];
    for (const [slot, color] of Object.entries(preset.konstColors)) konstColors[Number(slot)] = { ...(color as GxColor) };
    doc = { ...doc, konstColors };
  }
  doc = applyMaterialAttributes(doc, preset.attributes);
  if (usesLighting(preset.graph) && doc.channels.length === 0) doc = setLightFrom(doc, 'baked');
  const result = compileEdit(library, ctx, autoLayout(cloneGraph(preset.graph)), doc, `Applied the ${preset.title} look.`);
  if (result.ok && newTextures.length > 0) result.edit.newTextures = newTextures;
  return result;
}

/** A structural fingerprint of a graph: what reaches the Material node, ignoring ids, places and values. */
export function graphShape(graph: ShaderGraph | null | undefined): string | null {
  const output = graph?.nodes.find((node): node is GraphOutputNode => node.type === 'output');
  if (!graph || !output) return null;
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const memo = new Map<string, string>();
  const visit = (node: GraphNode, depth: number): string => {
    const cached = memo.get(node.id);
    if (cached !== undefined) return cached;
    if (depth > 64) return '…';
    const inputs = graph.edges
      .filter((edge) => edge.to.node === node.id)
      .sort((a, b) => a.to.socket.localeCompare(b.to.socket))
      .map((edge) => {
        const source = byId.get(edge.from.node);
        return `${edge.to.socket}=${source ? visit(source, depth + 1) : '?'}.${edge.from.socket}`;
      });
    const signature = `${node.type}[${shapeFields(node)}](${inputs.join(',')})`;
    memo.set(node.id, signature);
    return signature;
  };
  return visit(output, 0);
}

function shapeFields(node: GraphNode): string {
  switch (node.type) {
    case 'texture':
    case 'flipbook':
      return `s${node.sampler}`;
    case 'constant':
      return `k${node.slot}`;
    case 'register':
      return `r${node.slot}`;
    case 'vertexColor':
      return `c${node.channel}`;
    case 'output':
      return node.shadingModel ?? 'unlit';
    case 'texCoord':
      return node.source.kind === 'uvSet' ? `uv${node.source.set}` : node.source.kind;
    case 'animatedColor':
      return `${node.target.kind}${node.target.slot}`;
    case 'scale':
      return `${node.bias}${node.clamp ? 'c' : ''}`;
    case 'value':
      return String(node.value);
    default:
      return '';
  }
}

/**
 * The look a material is drawn with, or null ("Custom"). Looks that share a graph (Standard and
 * Cutout) are told apart by the blend mode; when none of them matches it, the first still does,
 * so changing the blend of a Standard material does not make it Custom.
 */
export function detectLook(graph: ShaderGraph | null | undefined, doc: GxMaterialDoc, presets: readonly ShaderGraphPreset[]): ShaderGraphPreset | null {
  const shape = graphShape(graph);
  if (!shape) return null;
  const candidates = presets.filter((preset) => graphShape(preset.graph) === shape);
  if (candidates.length === 0) return null;
  const blend = getBlendMode(doc);
  return candidates.find((preset) => (preset.attributes?.blendMode ?? 'opaque') === blend) ?? candidates[0];
}

// ---------------------------------------------------------------------------------- parameters

/** Writes a parameter as one edit: straight into the material, compiled only when a node changed. */
export function parameterEdit(library: LookLibrary, ctx: MaterialContext, parameter: MaterialParameter, value: ParameterValue): EditResult {
  if (!ctx.graph) return { ok: false, reason: 'The shader graph is not ready yet.' };
  const result = writeParameter(ctx.graph, ctx.doc, parameter, value);
  const status = `${parameter.name} changed.`;
  if (result.graph === ctx.graph) return { ok: true, edit: { doc: result.doc, status } };
  return compileEdit(library, ctx, result.graph, result.doc, status);
}

/** The parameters of the graph on screen, flat, in their sort order. */
export function flatParameters(ctx: Pick<MaterialContext, 'graph' | 'doc'>): MaterialParameter[] {
  return ctx.graph ? collectParameters(ctx.graph, ctx.doc).flatMap((group) => group.parameters) : [];
}

// ---------------------------------------------------------------------------------- tint

const TINT_NAMES = ['Tint', 'Colour', 'Glow colour'];

/** Where a material's tint lives: an exposed colour, a colour slot the last step multiplies by, or nowhere yet. */
export type TintTarget =
  | { kind: 'parameter'; parameter: MaterialParameter }
  | { kind: 'konst'; slot: number }
  | { kind: 'register'; slot: number }
  | { kind: 'splice' };

function outputNode(graph: ShaderGraph | null): GraphOutputNode | null {
  return (graph?.nodes.find((node) => node.type === 'output') as GraphOutputNode | undefined) ?? null;
}

/** How many wires leave a node, by socket. */
function wiresFrom(graph: ShaderGraph, nodeId: string): string[] {
  return graph.edges.filter((edge) => edge.from.node === nodeId).map((edge) => edge.from.socket);
}

export function findTintTarget(ctx: Pick<MaterialContext, 'graph' | 'doc'>): TintTarget {
  const parameter = flatParameters(ctx).find((entry) => entry.kind === 'colour' && TINT_NAMES.includes(entry.name));
  if (parameter) return { kind: 'parameter', parameter };
  const graph = ctx.graph;
  const output = outputNode(graph);
  if (!graph || !output) return { kind: 'splice' };
  const feed = inputSource(graph, output.id, 'color');
  const last = feed ? graph.nodes.find((node) => node.id === feed.from.node) : undefined;
  if (last?.type === 'multiply') {
    for (const socket of ['a', 'b']) {
      const edge = inputSource(graph, last.id, socket);
      const source = edge ? graph.nodes.find((node) => node.id === edge.from.node) : undefined;
      if (!source || (source.type !== 'constant' && source.type !== 'register')) continue;
      // Only a slot nothing else reads is the tint; a shared one would recolour other steps too.
      if (wiresFrom(graph, source.id).length !== 1) continue;
      if (graph.nodes.some((node) => node !== source && node.type === source.type && node.slot === source.slot)) continue;
      return source.type === 'constant' ? { kind: 'konst', slot: source.slot } : { kind: 'register', slot: source.slot };
    }
  }
  return { kind: 'splice' };
}

/** The tint as a colour, whatever holds it; white when nothing does yet. */
export function readTint(ctx: Pick<MaterialContext, 'graph' | 'doc'>, target: TintTarget = findTintTarget(ctx)): GxColor {
  switch (target.kind) {
    case 'parameter': {
      const value = target.parameter.value;
      return value?.kind === 'colour' ? { ...value.color } : { r: 1, g: 1, b: 1, a: 1 };
    }
    case 'konst':
      return { ...ctx.doc.konstColors[target.slot] };
    case 'register': {
      const color = ctx.doc.colorRegisters[target.slot];
      const to01 = (channel: number) => Math.max(0, Math.min(1, channel / 255));
      return { r: to01(color.r), g: to01(color.g), b: to01(color.b), a: to01(color.a) };
    }
    case 'splice':
      return { r: 1, g: 1, b: 1, a: 1 };
  }
}

/** A colour slot no node and no stage uses, or null when all four are taken. */
export function freeColourSlot(graph: ShaderGraph | null, doc: GxMaterialDoc): number | null {
  const used = new Set<number>(usedKonstColors(doc.tevStages).map((entry) => entry.slot));
  for (const node of graph?.nodes ?? []) {
    if (node.type === 'constant') used.add(node.slot);
    if (node.type === 'animatedColor' && node.target.kind === 'konst') used.add(node.target.slot);
  }
  return [0, 1, 2, 3].find((slot) => !used.has(slot)) ?? null;
}

const BUDGET_FULL = 'All 4 constant colours are in use. Free one in the shader graph.';

/**
 * Sets the tint: an existing slot is written straight into the material; otherwise one Multiply by
 * a new colour slot goes in front of the Material node, compiled once.
 */
export function tintEdit(library: LookLibrary, ctx: MaterialContext, color: GxColor): EditResult {
  const target = findTintTarget(ctx);
  const rgb = { r: clamp01(color.r), g: clamp01(color.g), b: clamp01(color.b) };
  const status = 'Tint changed.';
  switch (target.kind) {
    case 'parameter':
      return parameterEdit(library, ctx, target.parameter, { kind: 'colour', color: { ...rgb, a: target.parameter.value?.kind === 'colour' ? target.parameter.value.color.a : 1 } });
    case 'konst': {
      const konstColors = [...ctx.doc.konstColors] as GxMaterialDoc['konstColors'];
      konstColors[target.slot] = { ...konstColors[target.slot], ...rgb };
      return { ok: true, edit: { doc: { ...ctx.doc, konstColors }, status } };
    }
    case 'register': {
      const colorRegisters = [...ctx.doc.colorRegisters] as GxMaterialDoc['colorRegisters'];
      const to255 = (channel: number) => Math.round(channel * 255);
      colorRegisters[target.slot] = { ...colorRegisters[target.slot], r: to255(rgb.r), g: to255(rgb.g), b: to255(rgb.b) };
      return { ok: true, edit: { doc: { ...ctx.doc, colorRegisters }, status } };
    }
    case 'splice':
      return spliceConstant(library, ctx, 'color', { ...rgb, a: 1 }, { name: 'Tint', field: 'rgb', priority: 1 }, 'Added a tint.');
  }
}

/**
 * Puts `value × new colour slot` in front of one of the Material node's inputs. The colour slot is
 * exposed under `parameter`, so the control that asked for it finds it there from now on.
 */
function spliceConstant(
  library: LookLibrary,
  ctx: MaterialContext,
  socket: 'color' | 'alpha',
  value: GxColor,
  parameter: { name: string; field: string; priority: number },
  status: string,
): EditResult {
  const graph = ctx.graph;
  const output = outputNode(graph);
  if (!graph || !output) return { ok: false, reason: 'The shader graph is not ready yet.' };
  const feed = inputSource(graph, output.id, socket);
  if (!feed) return { ok: false, reason: 'Nothing is wired into the Material node there yet.' };
  const slot = freeColourSlot(graph, ctx.doc);
  if (slot === null) return { ok: false, reason: BUDGET_FULL };
  const constant: GraphNode = { id: newId('tint'), type: 'constant', slot, x: output.x, y: output.y + 220, parameter };
  const multiply: GraphNode = { id: newId('tinted'), type: 'multiply', x: output.x, y: output.y };
  const nodes = graph.nodes.map((node) => (node.id === output.id ? { ...node, x: node.x + 280 } : node));
  const edges = graph.edges.filter((edge) => edge !== feed);
  edges.push(
    { id: newId('e'), from: feed.from, to: { node: multiply.id, socket: 'a' } },
    { id: newId('e'), from: { node: constant.id, socket: socket === 'color' ? 'rgb' : 'alpha' }, to: { node: multiply.id, socket: 'b' } },
    { id: newId('e'), from: { node: multiply.id, socket: 'out' }, to: { node: output.id, socket } },
  );
  const konstColors = [...ctx.doc.konstColors] as GxMaterialDoc['konstColors'];
  konstColors[slot] = { ...value };
  return compileEdit(library, ctx, { ...graph, nodes: [...nodes, constant, multiply], edges }, { ...ctx.doc, konstColors }, status);
}

// ---------------------------------------------------------------------------------- opacity

const OPACITY_NAMES = ['Opacity'];

/** The exposed opacity, if the graph has one. */
export function findOpacity(ctx: Pick<MaterialContext, 'graph' | 'doc'>): MaterialParameter | null {
  return flatParameters(ctx).find((entry) => entry.kind === 'scalar' && OPACITY_NAMES.includes(entry.name)) ?? null;
}

/** Sets the opacity: the exposed one, or a new colour slot's alpha multiplied into the Material node's opacity. */
export function opacityEdit(library: LookLibrary, ctx: MaterialContext, opacity: number): EditResult {
  const existing = findOpacity(ctx);
  if (existing) return parameterEdit(library, ctx, existing, { kind: 'scalar', value: clamp01(opacity) });
  return spliceConstant(library, ctx, 'alpha', { r: 1, g: 1, b: 1, a: clamp01(opacity) }, { name: 'Opacity', field: 'alpha', priority: 2 }, 'Added an opacity control.');
}

// ---------------------------------------------------------------------------------- motion

/** The Texture node that draws a layer, or null when no node samples it. */
export function textureNodeFor(graph: ShaderGraph | null, sampler: number): Extract<GraphNode, { type: 'texture' }> | null {
  return (graph?.nodes.find((node) => node.type === 'texture' && node.sampler === sampler) as Extract<GraphNode, { type: 'texture' }> | undefined) ?? null;
}

/** The Panner or Rotator already moving a layer, if any. */
export function motionNodeFor(graph: ShaderGraph | null, sampler: number, type: 'panner' | 'rotator'): GraphNode | null {
  const texture = textureNodeFor(graph, sampler);
  if (!graph || !texture) return null;
  const seen = new Set<string>();
  let edge = inputSource(graph, texture.id, 'uv');
  while (edge && !seen.has(edge.from.node)) {
    seen.add(edge.from.node);
    const node = graph.nodes.find((entry) => entry.id === edge!.from.node);
    if (!node) return null;
    if (node.type === type) return node;
    edge = inputSource(graph, node.id, 'uv');
  }
  return null;
}

/** Adds a scroll or a spin to one texture layer: one coordinate node in front of its Texture node. */
export function motionEdit(library: LookLibrary, ctx: MaterialContext, sampler: number, type: 'panner' | 'rotator'): EditResult {
  const graph = ctx.graph;
  const texture = textureNodeFor(graph, sampler);
  if (!graph || !texture) return { ok: false, reason: 'No step of this material draws that texture.' };
  if (motionNodeFor(graph, sampler, type)) return { ok: false, reason: type === 'panner' ? 'That texture already scrolls.' : 'That texture already spins.' };
  const node = createNode(type, texture.x, texture.y, { doc: ctx.doc, graph });
  node.parameter = type === 'panner' ? { name: sampler === 0 ? 'Scroll speed' : `Scroll speed ${sampler + 1}`, priority: 4 } : { name: sampler === 0 ? 'Spin speed' : `Spin speed ${sampler + 1}`, priority: 5 };
  if (node.type === 'panner') {
    node.speedU = 0;
    node.speedV = 0.25;
  }
  const next = addNodeWired(graph, node, { node: texture.id, socket: 'uv', side: 'input' }).graph;
  return compileEdit(library, ctx, next, ctx.doc, type === 'panner' ? 'The texture scrolls now.' : 'The texture spins now.');
}

// ---------------------------------------------------------------------------------- shading

export function isLit(graph: ShaderGraph | null): boolean {
  return outputNode(graph)?.shadingModel === 'lit';
}

/** Lit on or off: the Material node's shading model, compiled once. */
export function litEdit(library: LookLibrary, ctx: MaterialContext, lit: boolean): EditResult {
  const graph = ctx.graph;
  const output = outputNode(graph);
  if (!graph || !output) return { ok: false, reason: 'The shader graph is not ready yet.' };
  const patched: GraphOutputNode = { ...output, shadingModel: lit ? 'lit' : 'unlit' };
  if (!lit) delete patched.lightingScale;
  const doc = lit && ctx.doc.channels.length === 0 ? setLightFrom(ctx.doc, 'baked') : ctx.doc;
  const next = { ...graph, nodes: graph.nodes.map((node) => (node.id === output.id ? patched : node)) };
  return compileEdit(library, ctx, next, doc, lit ? 'The material is lit now.' : 'The material ignores the lighting now.');
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

// ---------------------------------------------------------------------------------- recognising a look without its graph

/**
 * The look whose compiled steps are exactly the material's, for a material whose graph was read
 * back from its steps (so its shape says nothing). Looks with the same steps are told apart by
 * whether the material moves, then by the blend mode.
 */
export function detectLookFromStages(library: Pick<LookLibrary, 'compileShaderGraph' | 'createEmptyMaterialAnimDoc'>, ctx: Pick<MaterialContext, 'doc' | 'animations' | 'timebase'>, presets: readonly ShaderGraphPreset[]): ShaderGraphPreset | null {
  const target = JSON.stringify(ctx.doc.tevStages);
  const animations = ctx.animations ?? library.createEmptyMaterialAnimDoc();
  const matches = presets.filter((preset) => {
    if (preset.samplerCount > ctx.doc.samplers.length) return false;
    const compiled = library.compileShaderGraph(preset.graph, ctx.doc, { animations, ...(ctx.timebase ? { timebase: ctx.timebase } : {}) });
    return compiled.ok && JSON.stringify(compiled.tevStages) === target;
  });
  if (matches.length <= 1) return matches[0] ?? null;
  const moving = animations.texSrt.some(Boolean) || animations.color.some(Boolean);
  const byMotion = matches.filter((preset) => (preset.animated === true) === moving);
  const pool = byMotion.length > 0 ? byMotion : matches;
  const blend = getBlendMode(ctx.doc);
  return pool.find((preset) => (preset.attributes?.blendMode ?? 'opaque') === blend) ?? pool[0];
}

// ---------------------------------------------------------------------------------- mapping

/** Replaces fields of one node and compiles once. */
export function nodePatchEdit(library: LookLibrary, ctx: MaterialContext, nodeId: string, patch: Partial<GraphNode>, status: string): EditResult {
  const graph = ctx.graph;
  if (!graph || !graph.nodes.some((node) => node.id === nodeId)) return { ok: false, reason: 'The shader graph is not ready yet.' };
  const next = { ...graph, nodes: graph.nodes.map((node) => (node.id === nodeId ? ({ ...node, ...patch } as GraphNode) : node)) };
  return compileEdit(library, ctx, next, ctx.doc, status);
}

/** The Texture coordinate node placing a layer, if it has one. */
export function tilingNodeFor(graph: ShaderGraph | null, sampler: number): Extract<GraphNode, { type: 'texCoord' }> | null {
  const texture = textureNodeFor(graph, sampler);
  if (!graph || !texture) return null;
  const seen = new Set<string>();
  let edge = inputSource(graph, texture.id, 'uv');
  while (edge && !seen.has(edge.from.node)) {
    seen.add(edge.from.node);
    const node = graph.nodes.find((entry) => entry.id === edge!.from.node);
    if (!node) return null;
    if (node.type === 'texCoord') return node;
    edge = inputSource(graph, node.id, 'uv');
  }
  return null;
}

/** Sets how many times a layer repeats across and down, adding a Texture coordinate node when it has none. */
export function tilingEdit(library: LookLibrary, ctx: MaterialContext, sampler: number, tilingU: number, tilingV: number): EditResult {
  const graph = ctx.graph;
  const status = `Tiling ${tilingU} × ${tilingV}.`;
  const existing = tilingNodeFor(graph, sampler);
  if (existing) return nodePatchEdit(library, ctx, existing.id, { tilingU, tilingV }, status);
  const texture = textureNodeFor(graph, sampler);
  if (!graph || !texture) return { ok: false, reason: 'No step of this material draws that texture.' };
  const node = createNode('texCoord', texture.x, texture.y, { doc: ctx.doc, graph });
  if (node.type === 'texCoord') {
    node.tilingU = tilingU;
    node.tilingV = tilingV;
  }
  // Tiling goes at the start of the chain, so a scroll already there keeps working on top of it.
  const chainStart = (() => {
    let current: GraphNode = texture;
    const seen = new Set<string>();
    for (;;) {
      const edge = inputSource(graph, current.id, 'uv');
      const upstream = edge ? graph.nodes.find((entry) => entry.id === edge.from.node) : undefined;
      if (!upstream || seen.has(upstream.id)) return current;
      seen.add(upstream.id);
      current = upstream;
    }
  })();
  const next = addNodeWired(graph, node, { node: chainStart.id, socket: 'uv', side: 'input' }).graph;
  return compileEdit(library, ctx, next, ctx.doc, status);
}
