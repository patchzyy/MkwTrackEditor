// Every node type the compiler knows, from every area. Final: areas add to their own arrays, never
// to this file. Only imports the contract (through the area files), so the editor can use it
// without pulling in the compiler.

import type { GraphNodeSpec } from '../types';
import { BUILTIN_NODE_CORES } from './builtin';
import { LIGHTING_NODE_CORES } from './lighting';
import { MATH_NODE_CORES } from './math';
import { ORGANISATION_NODE_CORES } from './organisation';
import { indexRegistry, UNKNOWN_NODE_SPEC, type NodeCoreDef } from './registry';
import { TEXTURE_NODE_CORES } from './texture';

export * from './registry';

let registry: Map<string, NodeCoreDef> | null = null;

/**
 * Built lazily on first use: an area file may import a module that imports this one, and nothing
 * here may run before every area's array exists.
 */
function cores(): Map<string, NodeCoreDef> {
  registry ??= indexRegistry(
    [...BUILTIN_NODE_CORES, ...MATH_NODE_CORES, ...LIGHTING_NODE_CORES, ...TEXTURE_NODE_CORES, ...ORGANISATION_NODE_CORES],
    'Shader graph node registry',
  );
  return registry;
}

/** Every registered node type, in registration order. */
export function allNodeCores(): NodeCoreDef[] {
  return [...cores().values()];
}

/** The registry entry for a node type, or undefined for one this build does not know. */
export function nodeCore(type: string): NodeCoreDef | undefined {
  return cores().get(type);
}

/** A node type's sockets and fallback title. Never throws: an unknown type has no sockets. */
export function graphNodeSpec(type: string): GraphNodeSpec {
  return cores().get(type)?.sockets ?? UNKNOWN_NODE_SPEC;
}

/** Maths-style polymorphic typing (see `NodeCoreDef.polymorphic`). */
export function isPolymorphicNodeType(type: string): boolean {
  return cores().get(type)?.polymorphic === true;
}

/** Whether lowering this type places a step that writes a register. */
export function nodeTypeEmitsStage(type: string): boolean {
  return cores().get(type)?.emitsStage === true;
}

/** The organisation types `flattenGraph` splices out. */
export const ROUTE_NODE_TYPES: ReadonlySet<string> = new Set(['reroute', 'namedReroute', 'namedRerouteUsage']);
