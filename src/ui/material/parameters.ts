// Parameters: values an author named in the graph ("Glow colour", "Scroll speed"), listed flat at
// the top of the material's Details so they can be tweaked without opening the graph — Unreal's
// Scalar / Vector / Texture parameters. The name lives on the node (`GraphNodeBase.parameter`);
// how its value is read and written is the node type's registry entry (`NodeUiDef.parameter`).
// Pure; tested in `parameters.test.ts`.

import type { GraphNode, GraphParameterInfo, GxMaterialDoc, ShaderGraph } from '../../lib/gxMaterial/types';
import { nodeTitle } from './graphModel';
import { nodeUi, type ParameterBinding, type ParameterKind, type ParameterValue } from './nodes';

export interface MaterialParameter {
  /** The name on its row. Nodes sharing a name share the row, and a write goes to all of them. */
  name: string;
  group: string;
  priority: number;
  description?: string;
  kind: ParameterKind;
  /** Which of the node's values (`GraphParameterInfo.field`); absent for the main one. */
  field?: string;
  nodeIds: string[];
  /** The first node's value. */
  value: ParameterValue | null;
  binding: ParameterBinding;
}

export interface ParameterGroup {
  /** '' for parameters without a group, which come first. */
  name: string;
  parameters: MaterialParameter[];
}

/** The binding a node exposes through (its main value, or `field`), or null when its type has none. */
export function parameterBinding(node: GraphNode, field?: string): ParameterBinding | null {
  const ui = nodeUi(node.type);
  if (!ui) return null;
  if (field) return ui.parameterFields?.[field] ?? null;
  return ui.parameter ?? null;
}

/** Every exposure a node carries: its `parameter` and any `extraParameters`. */
export function nodeExposures(node: GraphNode): GraphParameterInfo[] {
  const list: GraphParameterInfo[] = [];
  if (node.parameter) list.push(node.parameter);
  if (node.extraParameters) list.push(...node.extraParameters);
  return list;
}

/** Whether a node can be exposed as a parameter. */
export function canExposeParameter(node: GraphNode): boolean {
  return parameterBinding(node) !== null;
}

/**
 * Every named parameter of a graph, grouped and sorted: ungrouped first, then groups by name;
 * within a group by priority, then name. Two nodes with one name and one kind are one parameter;
 * a second kind under a taken name gets a numbered name so it can still be reached.
 */
export function collectParameters(graph: ShaderGraph, doc: GxMaterialDoc): ParameterGroup[] {
  const byName = new Map<string, MaterialParameter>();
  for (const node of graph.nodes) {
    for (const info of nodeExposures(node)) {
      const binding = parameterBinding(node, info.field);
      if (!info.name || !binding) continue;
      let name = info.name.trim() || nodeTitle(node, graph);
      let existing = byName.get(name);
      for (let suffix = 2; existing && (existing.kind !== binding.kind || existing.field !== info.field); suffix++) {
        name = `${info.name} (${suffix})`;
        existing = byName.get(name);
      }
      if (existing) {
        existing.nodeIds.push(node.id);
        continue;
      }
      byName.set(name, {
        name,
        group: info.group?.trim() ?? '',
        priority: info.priority ?? 0,
        description: info.description,
        kind: binding.kind,
        ...(info.field ? { field: info.field } : {}),
        nodeIds: [node.id],
        value: binding.read(node as never, doc),
        binding,
      });
    }
  }
  const groups = new Map<string, MaterialParameter[]>();
  for (const parameter of byName.values()) {
    const list = groups.get(parameter.group) ?? [];
    list.push(parameter);
    groups.set(parameter.group, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)))
    .map(([name, parameters]) => ({
      name,
      parameters: parameters.sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name)),
    }));
}

/**
 * Writes one value to every node of a parameter. Returns the graph and material to commit; either
 * is the input itself when the parameter does not touch it.
 */
export function writeParameter(
  graph: ShaderGraph,
  doc: GxMaterialDoc,
  parameter: Pick<MaterialParameter, 'nodeIds' | 'field'>,
  value: ParameterValue,
): { graph: ShaderGraph; doc: GxMaterialDoc } {
  let nextDoc = doc;
  const replaced = new Map<string, GraphNode>();
  for (const id of parameter.nodeIds) {
    const node = replaced.get(id) ?? graph.nodes.find((entry) => entry.id === id);
    const binding = node ? parameterBinding(node, parameter.field) : null;
    if (!node || !binding) continue;
    const result = binding.write(node as never, nextDoc, value);
    if (result.doc) nextDoc = result.doc;
    if (result.node) replaced.set(id, result.node as GraphNode);
  }
  const nextGraph = replaced.size === 0 ? graph : { ...graph, nodes: graph.nodes.map((node) => replaced.get(node.id) ?? node) };
  return { graph: nextGraph, doc: nextDoc };
}

/** A node exposed (or renamed) as a parameter; `info` null takes the exposure away. */
export function setNodeParameter(graph: ShaderGraph, nodeId: string, info: GraphParameterInfo | null): ShaderGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      if (node.id !== nodeId) return node;
      if (info) return { ...node, parameter: info };
      const { parameter: _dropped, ...rest } = node;
      return rest as GraphNode;
    }),
  };
}

/** The name a newly exposed node starts with: what its card is called, made unique. */
export function defaultParameterName(graph: ShaderGraph, node: GraphNode): string {
  const taken = new Set(graph.nodes.map((entry) => entry.parameter?.name).filter(Boolean));
  const base = nodeTitle(node, graph);
  if (!taken.has(base)) return base;
  for (let index = 2; ; index++) if (!taken.has(`${base} ${index}`)) return `${base} ${index}`;
}

// ---------------------------------------------------------------------------- surviving a rebuild

/** A parameter name, filed under what the node stands for rather than under its id. */
export interface ParameterRecord {
  identity: string;
  info: GraphParameterInfo;
}

/**
 * The graph's parameter names by identity (`konst:1`, `sampler:0`, `panner@sampler:0`). A graph
 * rebuilt from the material has new node ids, but the same identities, so the names come back.
 */
export function parameterRecords(graph: ShaderGraph): ParameterRecord[] {
  const records: ParameterRecord[] = [];
  for (const node of graph.nodes) {
    for (const info of nodeExposures(node)) {
      const binding = parameterBinding(node, info.field);
      if (!info.name || !binding) continue;
      records.push({ identity: binding.identity(node as never, graph), info: { ...info } });
    }
  }
  return records;
}

/**
 * Puts stored names back on the nodes with the same identity, where the node has none of its own.
 * Returns the graph itself when nothing applied.
 */
export function applyParameterRecords(graph: ShaderGraph, records: readonly ParameterRecord[]): ShaderGraph {
  if (records.length === 0) return graph;
  const byIdentity = new Map(records.map((record) => [record.identity, record.info]));
  let changed = false;
  const nodes = graph.nodes.map((node) => {
    if (node.parameter || node.extraParameters) return node;
    const fields = [undefined, ...Object.keys(nodeUi(node.type)?.parameterFields ?? {})];
    const found: GraphParameterInfo[] = [];
    for (const field of fields) {
      const binding = parameterBinding(node, field);
      const info = binding ? byIdentity.get(binding.identity(node as never, graph)) : undefined;
      if (info && (info.field ?? undefined) === field) found.push({ ...info });
    }
    if (found.length === 0) return node;
    changed = true;
    const [first, ...rest] = found;
    return { ...node, parameter: first, ...(rest.length > 0 ? { extraParameters: rest } : {}) };
  });
  return changed ? { ...graph, nodes } : graph;
}
