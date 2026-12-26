// The built-in node types, compiler half. Their lowering lives in `shaderGraph.ts` (the stage
// nodes and sources) and `graphAnimation.ts` (coordinates and animation), which predate the
// registry; what is recorded here is what the rest of the code used to read off hard-coded lists.

import { GRAPH_NODE_SOCKETS, type BuiltinGraphNodeType } from '../types';
import type { NodeCoreDef } from './registry';

/** The maths steps: polymorphic, take inline values, each one a stage. */
const STEP: Partial<NodeCoreDef> = { polymorphic: true, inlineValues: true, emitsStage: true };

const FLAGS: Record<Exclude<BuiltinGraphNodeType, 'reroute' | 'namedReroute' | 'namedRerouteUsage'>, Partial<NodeCoreDef>> = {
  output: {},
  texture: {},
  vertexColor: {},
  constant: {},
  register: {},
  storedValue: {},
  value: {},
  alphaAsColor: {},
  multiply: STEP,
  add: STEP,
  subtract: STEP,
  lerp: STEP,
  scale: STEP,
  compare: STEP,
  indirectWarp: {},
  // A whole stage copied out verbatim: it writes a register, but its sockets have fixed types.
  rawStage: { emitsStage: true },
  comment: { inert: true },
  texCoord: {},
  panner: {},
  rotator: {},
  uvAnimation: {},
  flipbook: {},
  animatedColor: {},
};

export const BUILTIN_NODE_CORES: readonly NodeCoreDef[] = (Object.keys(FLAGS) as Array<keyof typeof FLAGS>).map(
  (type) => ({ type, sockets: GRAPH_NODE_SOCKETS[type], ...FLAGS[type] }) as NodeCoreDef,
);
