// Editing tools for a bigger graph: align, distribute and straighten; select what feeds or reads a
// node; find nodes by name; Unreal comment boxes; and copy / paste that carries material values
// between materials. Pure functions over the graph, unit tested in `graphTools.test.ts`.

import type { GxColor, GxColorS10, GxMaterialDoc } from '../../lib/gxMaterial/types';
import {
  copyNodes,
  graphBounds,
  moveNodes,
  newId,
  nodeCaption,
  nodeRect,
  nodeTitle,
  pasteNodes,
  socketPosition,
  type EditorGraphNode,
  type EditorShaderGraph,
  type GraphClipboard,
  type GraphClipboardValues,
  type Rect,
} from './graphModel';

// ---------------------------------------------------------------------------- align and distribute

export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

/** Lines the nodes up on one edge or centre of their combined bounds. Comments are left alone. */
export function alignNodes(graph: EditorShaderGraph, nodeIds: readonly string[], mode: AlignMode): EditorShaderGraph {
  const targets = graph.nodes.filter((node) => nodeIds.includes(node.id) && node.type !== 'comment');
  if (targets.length < 2) return graph;
  const rects = new Map(targets.map((node) => [node.id, nodeRect(node)]));
  const all = [...rects.values()];
  const left = Math.min(...all.map((rect) => rect.x));
  const right = Math.max(...all.map((rect) => rect.x + rect.width));
  const top = Math.min(...all.map((rect) => rect.y));
  const bottom = Math.max(...all.map((rect) => rect.y + rect.height));
  const place = (rect: Rect): { x: number; y: number } => {
    switch (mode) {
      case 'left': return { x: left, y: rect.y };
      case 'right': return { x: right - rect.width, y: rect.y };
      case 'center': return { x: Math.round((left + right) / 2 - rect.width / 2), y: rect.y };
      case 'top': return { x: rect.x, y: top };
      case 'bottom': return { x: rect.x, y: bottom - rect.height };
      case 'middle': return { x: rect.x, y: Math.round((top + bottom) / 2 - rect.height / 2) };
    }
  };
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const rect = rects.get(node.id);
      return rect ? { ...node, ...place(rect) } : node;
    }),
  };
}

/** Spaces the nodes evenly between the first and the last along one axis, by their gaps. */
export function distributeNodes(graph: EditorShaderGraph, nodeIds: readonly string[], axis: 'horizontal' | 'vertical'): EditorShaderGraph {
  const targets = graph.nodes.filter((node) => nodeIds.includes(node.id) && node.type !== 'comment');
  if (targets.length < 3) return graph;
  const horizontal = axis === 'horizontal';
  const sorted = targets.map((node) => ({ node, rect: nodeRect(node) })).sort((a, b) => (horizontal ? a.rect.x - b.rect.x : a.rect.y - b.rect.y));
  const start = horizontal ? sorted[0].rect.x : sorted[0].rect.y;
  const last = sorted[sorted.length - 1].rect;
  const end = horizontal ? last.x + last.width : last.y + last.height;
  const total = sorted.reduce((sum, entry) => sum + (horizontal ? entry.rect.width : entry.rect.height), 0);
  const gap = (end - start - total) / (sorted.length - 1);
  const placed = new Map<string, number>();
  let cursor = start;
  for (const entry of sorted) {
    placed.set(entry.node.id, Math.round(cursor));
    cursor += (horizontal ? entry.rect.width : entry.rect.height) + gap;
  }
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const at = placed.get(node.id);
      if (at === undefined) return node;
      return horizontal ? { ...node, x: at } : { ...node, y: at };
    }),
  };
}

/**
 * Unreal's Q: moves each selected node up or down so the wire into its first wired input runs
 * straight. Nodes are handled from left to right, so a straightened chain stays straight.
 */
export function straightenWires(graph: EditorShaderGraph, nodeIds: readonly string[]): EditorShaderGraph {
  const selected = new Set(nodeIds);
  const order = graph.nodes.filter((node) => selected.has(node.id) && node.type !== 'comment').sort((a, b) => a.x - b.x);
  let next = graph;
  for (const target of order) {
    const node = next.nodes.find((entry) => entry.id === target.id)!;
    // Prefer a wire from another selected node, else the first wired input.
    const inbound = next.edges.filter((edge) => edge.to.node === node.id);
    const edge = inbound.find((entry) => selected.has(entry.from.node)) ?? inbound[0];
    if (!edge) continue;
    const source = next.nodes.find((entry) => entry.id === edge.from.node);
    if (!source) continue;
    const from = socketPosition(source, edge.from.socket, 'output');
    const to = socketPosition(node, edge.to.socket, 'input');
    if (!from || !to || from.y === to.y) continue;
    next = moveNodes(next, [node.id], 0, from.y - to.y);
  }
  return next;
}

// ---------------------------------------------------------------------------- upstream and downstream

/** Everything that feeds the given nodes, transitively (named reroutes count as wires). */
export function upstreamNodes(graph: EditorShaderGraph, nodeIds: readonly string[]): string[] {
  return walk(graph, nodeIds, 'up');
}

/** Everything the given nodes feed, transitively. */
export function downstreamNodes(graph: EditorShaderGraph, nodeIds: readonly string[]): string[] {
  return walk(graph, nodeIds, 'down');
}

function walk(graph: EditorShaderGraph, start: readonly string[], direction: 'up' | 'down'): string[] {
  const seen = new Set<string>(start);
  const stack = [...start];
  const found: string[] = [];
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    found.push(id);
    stack.push(id);
  };
  while (stack.length > 0) {
    const id = stack.pop()!;
    const node = graph.nodes.find((entry) => entry.id === id);
    for (const edge of graph.edges) {
      if (direction === 'up' && edge.to.node === id) visit(edge.from.node);
      if (direction === 'down' && edge.from.node === id) visit(edge.to.node);
    }
    if (direction === 'up' && node?.type === 'namedRerouteUsage') visit(node.declaration);
    if (direction === 'down' && node?.type === 'namedReroute') {
      for (const usage of graph.nodes) if (usage.type === 'namedRerouteUsage' && usage.declaration === id) visit(usage.id);
    }
  }
  return found;
}

// ---------------------------------------------------------------------------- find

/**
 * Nodes whose title, caption, note, parameter name or comment text contains every word of the
 * query, in graph order. "texture 2", "road_tex", "glow".
 */
export function findNodes(graph: EditorShaderGraph, query: string, doc: GxMaterialDoc | null): string[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return graph.nodes
    .filter((node) => {
      const text = [
        nodeTitle(node, graph),
        nodeCaption(node, doc),
        node.label,
        node.parameter?.name,
        node.parameter?.group,
        node.type === 'comment' ? node.text : null,
      ].filter(Boolean).join(' ').toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .map((node) => node.id);
}

// ---------------------------------------------------------------------------- comment boxes

/** Room between a comment box's edge and the nodes it wraps, and the height of its title bar. */
export const COMMENT_PADDING = 24;
export const COMMENT_TITLE_HEIGHT = 28;

/** The nodes lying entirely inside a comment box: what dragging its title bar carries along. */
export function nodesInsideComment(graph: EditorShaderGraph, commentId: string): string[] {
  const comment = graph.nodes.find((node) => node.id === commentId);
  if (!comment || comment.type !== 'comment') return [];
  const box = nodeRect(comment);
  return graph.nodes
    .filter((node) => {
      if (node.id === commentId) return false;
      const rect = nodeRect(node);
      // A comment inside another comment comes along too, but only one strictly smaller.
      if (node.type === 'comment' && rect.width * rect.height >= box.width * box.height) return false;
      return rect.x >= box.x && rect.y >= box.y && rect.x + rect.width <= box.x + box.width && rect.y + rect.height <= box.y + box.height;
    })
    .map((node) => node.id);
}

/**
 * Unreal's C with nodes selected: a comment box around them, drawn behind everything else.
 * Returns the comment's id so the editor can select it and put the cursor in its title.
 */
export function wrapInComment(graph: EditorShaderGraph, nodeIds: readonly string[], text = 'Comment'): { graph: EditorShaderGraph; commentId: string | null } {
  const bounds = graphBounds(graph, nodeIds.filter((id) => graph.nodes.some((node) => node.id === id)));
  if (!bounds || nodeIds.length === 0) return { graph, commentId: null };
  const comment: EditorGraphNode = {
    id: newId('n'),
    type: 'comment',
    x: Math.round(bounds.x - COMMENT_PADDING),
    y: Math.round(bounds.y - COMMENT_PADDING - COMMENT_TITLE_HEIGHT),
    width: Math.round(bounds.width + COMMENT_PADDING * 2),
    height: Math.round(bounds.height + COMMENT_PADDING * 2 + COMMENT_TITLE_HEIGHT),
    text,
  };
  // First in the list, so it paints behind the nodes it wraps.
  return { graph: { ...graph, nodes: [comment, ...graph.nodes] }, commentId: comment.id };
}

/** The ids a drag of `nodeIds` moves: the nodes, plus everything inside any comment among them. */
export function dragSet(graph: EditorShaderGraph, nodeIds: readonly string[]): string[] {
  const ids = new Set(nodeIds);
  for (const id of nodeIds) {
    const node = graph.nodes.find((entry) => entry.id === id);
    if (node?.type === 'comment') for (const inside of nodesInsideComment(graph, id)) ids.add(inside);
  }
  return [...ids];
}

// ---------------------------------------------------------------------------- copy and paste with values

/**
 * The selection as a clipboard, with the material values its nodes stand for: a Colour node's
 * colour, a Start colour's value, a Texture node's image. Without `doc`, exactly `copyNodes`.
 */
export function copySelection(graph: EditorShaderGraph, nodeIds: readonly string[], doc: GxMaterialDoc | null): GraphClipboard {
  const clipboard = copyNodes(graph, nodeIds);
  if (!doc) return clipboard;
  const values: GraphClipboardValues = {};
  for (const node of clipboard.nodes) {
    const konst = konstSlotOf(node);
    if (konst !== null && doc.konstColors[konst]) (values.konstColors ??= {})[konst] = { ...doc.konstColors[konst] };
    const register = registerSlotOf(node);
    if (register !== null && doc.colorRegisters[register]) (values.colorRegisters ??= {})[register] = { ...doc.colorRegisters[register] };
    if ((node.type === 'texture' || node.type === 'flipbook') && doc.samplers[node.sampler]) (values.textures ??= {})[node.sampler] = doc.samplers[node.sampler].texture;
  }
  return Object.keys(values).length > 0 ? { ...clipboard, values } : clipboard;
}

export interface PasteResult {
  graph: EditorShaderGraph;
  newIds: string[];
  /** The material with the pasted values in it, or null when nothing in it had to change. */
  doc: GxMaterialDoc | null;
  /** Plain sentences about what the paste had to do ("Colour 1 was taken; it went into Colour 3."). */
  notes: string[];
}

/**
 * Pastes a clipboard and brings its values along. A colour slot the target already uses for
 * something else is not overwritten: the pasted nodes move to a free slot instead. A texture goes
 * to a layer that already shows that image, if there is one.
 */
export function pasteSelection(graph: EditorShaderGraph, clipboard: GraphClipboard, x: number, y: number, doc: GxMaterialDoc | null): PasteResult {
  const pasted = pasteNodes(graph, clipboard, x, y);
  const values = clipboard.values;
  if (!doc || !values || pasted.newIds.length === 0) return { ...pasted, doc: null, notes: [] };
  const fresh = new Set(pasted.newIds);
  const existing = graph.nodes;
  let next = doc;
  const notes: string[] = [];
  const konstRemap = new Map<number, number>();
  const registerRemap = new Map<number, number>();
  const samplerRemap = new Map<number, number>();

  const usedKonst = new Set(existing.map(konstSlotOf).filter((slot): slot is number => slot !== null));
  for (const [key, color] of Object.entries(values.konstColors ?? {})) {
    const slot = Number(key);
    if (sameColor(next.konstColors[slot], color)) continue;
    let target = slot;
    if (usedKonst.has(slot)) {
      const free = [0, 1, 2, 3].find((candidate) => !usedKonst.has(candidate) && ![...konstRemap.values()].includes(candidate));
      if (free === undefined) {
        notes.push(`Colour ${slot + 1} is already used here and no colour is free, so the pasted node shows this material's Colour ${slot + 1}.`);
        continue;
      }
      target = free;
      konstRemap.set(slot, free);
      notes.push(`Colour ${slot + 1} is already used here, so the pasted colour went into Colour ${free + 1}.`);
    }
    usedKonst.add(target);
    const konstColors = [...next.konstColors] as GxMaterialDoc['konstColors'];
    konstColors[target] = { ...color } as GxColor;
    next = { ...next, konstColors };
  }

  const usedRegisters = new Set(existing.map(registerSlotOf).filter((slot): slot is number => slot !== null));
  for (const [key, color] of Object.entries(values.colorRegisters ?? {})) {
    const slot = Number(key);
    if (sameColor(next.colorRegisters[slot], color)) continue;
    let target = slot;
    if (usedRegisters.has(slot)) {
      const free = [0, 1, 2].find((candidate) => !usedRegisters.has(candidate) && ![...registerRemap.values()].includes(candidate));
      if (free === undefined) {
        notes.push(`Start colour ${slot + 1} is already used here and none is free, so the pasted node shows this material's.`);
        continue;
      }
      target = free;
      registerRemap.set(slot, free);
      notes.push(`Start colour ${slot + 1} is already used here, so the pasted one went into Start colour ${free + 1}.`);
    }
    usedRegisters.add(target);
    const colorRegisters = [...next.colorRegisters] as GxMaterialDoc['colorRegisters'];
    colorRegisters[target] = { ...color } as GxColorS10;
    next = { ...next, colorRegisters };
  }

  for (const [key, texture] of Object.entries(values.textures ?? {})) {
    const sampler = Number(key);
    if (next.samplers[sampler]?.texture === texture) continue;
    const match = next.samplers.findIndex((layer) => layer.texture === texture);
    if (match >= 0) samplerRemap.set(sampler, match);
    else notes.push(`This material has no layer showing ${texture}; the pasted texture node reads Texture ${sampler + 1} here.`);
  }

  const nodes = pasted.graph.nodes.map((node) => {
    if (!fresh.has(node.id)) return node;
    if (node.type === 'constant' && konstRemap.has(node.slot)) return { ...node, slot: konstRemap.get(node.slot)!, colorSel: undefined, alphaSel: undefined };
    if (node.type === 'animatedColor' && node.target.kind === 'konst' && konstRemap.has(node.target.slot)) return { ...node, target: { ...node.target, slot: konstRemap.get(node.target.slot)! }, colorSel: undefined, alphaSel: undefined };
    if (node.type === 'register' && registerRemap.has(node.slot)) return { ...node, slot: registerRemap.get(node.slot)! };
    if (node.type === 'animatedColor' && node.target.kind === 'register' && registerRemap.has(node.target.slot)) return { ...node, target: { ...node.target, slot: registerRemap.get(node.target.slot)! } };
    if ((node.type === 'texture' || node.type === 'flipbook') && samplerRemap.has(node.sampler)) return { ...node, sampler: samplerRemap.get(node.sampler)! };
    return node;
  });
  return { graph: { ...pasted.graph, nodes }, newIds: pasted.newIds, doc: next === doc ? null : next, notes };
}

function konstSlotOf(node: EditorGraphNode): number | null {
  if (node.type === 'constant') return node.slot;
  if (node.type === 'animatedColor' && node.target.kind === 'konst') return node.target.slot;
  return null;
}

function registerSlotOf(node: EditorGraphNode): number | null {
  if (node.type === 'register') return node.slot;
  if (node.type === 'animatedColor' && node.target.kind === 'register') return node.target.slot;
  return null;
}

function sameColor(a: { r: number; g: number; b: number; a: number } | undefined, b: { r: number; g: number; b: number; a: number }): boolean {
  return a !== undefined && a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;
}
