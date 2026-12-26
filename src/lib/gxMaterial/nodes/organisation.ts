// Organisation nodes, compiler half: reroutes and named reroutes. They never reach the compiler —
// `flattenGraph` splices them out — so all they declare is their sockets and their typing.
//
// Owned by the graph-UX area. Add further organisation nodes to `ORGANISATION_NODE_CORES`.

import { GRAPH_NODE_SOCKETS } from '../types';
import { defineNodeCore, type NodeCoreDef } from './registry';

export const ORGANISATION_NODE_CORES: readonly NodeCoreDef[] = [
  defineNodeCore({ type: 'reroute', sockets: GRAPH_NODE_SOCKETS.reroute, polymorphic: true, carriesUv: true }),
  defineNodeCore({ type: 'namedReroute', sockets: GRAPH_NODE_SOCKETS.namedReroute, polymorphic: true, carriesUv: true }),
  defineNodeCore({ type: 'namedRerouteUsage', sockets: GRAPH_NODE_SOCKETS.namedRerouteUsage, polymorphic: true, carriesUv: true }),
];
