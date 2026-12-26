// The konst allocator: where the graph's constants live on the hardware.
//
// A TEV stage reads at most one konst *selection* per half, and a selection is one of:
//
//   - a fixed fraction (1, 7/8 ... 1/8), which costs no colour slot at all;
//   - one konst colour's RGB (`KCSEL_Kn`), for a colour;
//   - one lane of one konst colour, splatted (`KCSEL_Kn_R`, `KASEL_Kn_G`, ...), for a single number.
//
// So the material's four konst colours are sixteen lanes: room for four colours, or sixteen
// numbers, or any mix. This module decides which constant goes in which lane. It owns
// `konstColors` for everything the graph *authors* — Constant and Constant colour nodes, numbers
// typed into an input, a macro's internal constants, and the slots Area 3's waves animate — and it
// never takes a lane somebody else owns: a Colour / Animated colour node's slot, or a slot a raw
// stage reads. Those arrive as `reserved`.
//
// Everything here is plain data and pure functions; `createKonstAllocator` is a thin stateful
// wrapper for the compile pipeline, where Area 3's `foldWaves` asks for animated slots one at a time
// and `allocateConstants` then places every static constant in what is left.
//
// Values are quantised exactly as the material encoder does (`round(v * 255)`), and a fraction is
// used whenever the quantised value *is* one of the hardware's fractions — which is why 0.5 lands on
// `KCSEL_4_8` (128) and 0.875 on `KCSEL_7_8` (223) without a lane.
//
// Allocation order is deterministic: animated slots first (they need whole slots or whole halves),
// then colours (three lanes of one slot), then single numbers (packed into lanes already in use,
// colour lanes included when the value matches). Graph-owned slots are taken from the top down
// (Colour 4 first), because decompiled materials and the "Colour" node both start from Colour 1.

import { originOf, type CompilePass, type CompilePassContext } from './compilePass';
import { acceptsInlineValue, isInlineColor } from './graphLiterals';
import { inferPipelines, simplifyAuthored } from './graphMacros';
import { graphNodeSpec, isPolymorphicNodeType } from './nodes';
import type { GraphInlineLiteral, GraphNode, GxColor, ShaderGraph } from './types';

// ------------------------------------------------------------------------------- the pipeline pass

/**
 * Compile pipeline pass 5 (see `compilePipeline.ts`): tidies the expanded graph (constant folding,
 * the peepholes in `graphMacros.ts`), then turns every Constant, Constant colour and non-free
 * value typed into an input into a read of a real konst lane or fraction, and writes the konst
 * colours and `konstOwners` into the compile result. Returns the same graph object when there is
 * nothing to do -- always the case for a decompiled graph, which is the retail fast path.
 */
export const allocateConstants: CompilePass = (graph, ctx) => runAllocateConstants(graph, ctx);

// ------------------------------------------------------------------------------- lanes and selects

export type KonstLane = 'r' | 'g' | 'b' | 'a';
export const KONST_LANES: readonly KonstLane[] = ['r', 'g', 'b', 'a'];
const LANE_INDEX: Record<KonstLane, number> = { r: 0, g: 1, b: 2, a: 3 };

/** The u8 value of each fixed fraction, indexed by its select (`KCSEL_1` = 0 ... `KCSEL_1_8` = 7). */
export const KONST_FRACTION_U8: readonly number[] = [255, 223, 191, 159, 128, 96, 64, 32];

/** `round(v * 255)`, clamped: exactly what the material encoder writes. */
export function quantiseU8(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(255, Math.round(value * 255)));
}

/** The colour select that splats one lane of one konst colour (`KCSEL_K{slot}_{LANE}`). */
export function konstLaneColorSel(slot: number, lane: KonstLane): number {
  return 0x10 + LANE_INDEX[lane] * 4 + slot;
}

/** The alpha select that reads one lane of one konst colour (`KASEL_K{slot}_{LANE}`). */
export function konstLaneAlphaSel(slot: number, lane: KonstLane): number {
  return 0x10 + LANE_INDEX[lane] * 4 + slot;
}

/** The colour select that reads a konst colour's RGB (`KCSEL_K{slot}`). */
export function konstRgbColorSel(slot: number): number {
  return 0x0c + slot;
}

/** Which slot and lanes a konst select reads, or null for a fixed fraction. */
export function konstSelLanes(sel: number, half: 'rgb' | 'alpha'): { slot: number; lanes: KonstLane[] } | null {
  if (sel < 0x0c) return null;
  if (half === 'rgb' && sel <= 0x0f) return { slot: sel - 0x0c, lanes: ['r', 'g', 'b'] };
  if (sel < 0x10) return null;
  return { slot: (sel - 0x10) & 3, lanes: [KONST_LANES[(sel - 0x10) >> 2]] };
}

/** One read of a constant, as the compiler will bind it. */
export type KonstSelection =
  /** The value quantises to 0: read `CC.ZERO` / `CA.ZERO`, no konst at all. */
  | { kind: 'zero' }
  /** One of the fixed fractions (1 included). Same select number in both halves. */
  | { kind: 'fraction'; colorSel: number; alphaSel: number; u8: number }
  /** One lane of one konst colour, splatted. */
  | { kind: 'lane'; slot: number; lane: KonstLane; colorSel: number; alphaSel: number; u8: number }
  /** A konst colour's RGB. Colour half only. */
  | { kind: 'rgb'; slot: number; colorSel: number; u8: [number, number, number] }
  /** No room left; `reason` is the sentence for the diagnostic. */
  | { kind: 'none'; reason: string };

/** What a colour request reads: its RGB, and its alpha when one was asked for. */
export interface KonstColorSelection {
  rgb: KonstSelection;
  alpha: KonstSelection | null;
}

/** The lanes of a slot that something outside the allocator owns. */
export interface KonstReservation {
  slot: number;
  lanes: readonly KonstLane[];
}

export type KonstAnimatedHalf = 'rgb' | 'alpha' | 'rgba';

export function animatedHalfLanes(half: KonstAnimatedHalf): KonstLane[] {
  return half === 'rgba' ? ['r', 'g', 'b', 'a'] : half === 'rgb' ? ['r', 'g', 'b'] : ['a'];
}

export interface KonstAnimatedAssignment {
  ownerId: string;
  half: KonstAnimatedHalf;
  slot: number;
}

export type KonstStaticRequest =
  | { kind: 'scalar'; ownerId: string; value: number }
  | { kind: 'color'; ownerId: string; color: { r: number; g: number; b: number; a?: number } };

export interface KonstOwner {
  slot: number;
  lanes: KonstLane[];
  nodeIds: string[];
}

export interface KonstPlan {
  /** The material's konst colours with every graph-owned static lane written. The input array itself when nothing changed. */
  konstColors: [GxColor, GxColor, GxColor, GxColor];
  changed: boolean;
  /** One per static request, in request order: a `KonstSelection` for a scalar, a `KonstColorSelection` for a colour. */
  selections: Array<KonstSelection | KonstColorSelection>;
  /** Which lanes the graph took, and for whom: `CompiledShader.konstOwners`. */
  owners: KonstOwner[];
  animated: KonstAnimatedAssignment[];
  diagnostics: Array<{ ownerId: string; message: string }>;
}

export interface KonstAllocatorInput {
  konstColors: readonly GxColor[];
  reserved?: readonly KonstReservation[];
}

const SLOT_ORDER = [3, 2, 1, 0];

const FULL_MESSAGE = 'This material needs more constant values than the hardware has room for '
  + '(four colours, or sixteen single numbers). Reuse a value, or use 0, ½ or 1, which are free.';
const ANIMATED_FULL_MESSAGE = 'Every one of the material\'s four colour slots is already in use, so this animation has nowhere to go.';

/** A single number, as the hardware can supply it without a lane, if it can. */
export function classifyKonstScalar(value: number): KonstSelection | null {
  const u8 = quantiseU8(value);
  if (u8 === 0) return { kind: 'zero' };
  const fraction = KONST_FRACTION_U8.indexOf(u8);
  if (fraction >= 0) return { kind: 'fraction', colorSel: fraction, alphaSel: fraction, u8 };
  return null;
}

// ---------------------------------------------------------------------------------- occupancy

/** Per slot, per lane: who has it. `reserved` is outside the allocator; `animated` and `static` are ours. */
type LaneUse = { kind: 'reserved' } | { kind: 'animated'; ownerId: string } | { kind: 'static'; u8: number; owners: string[] };

type Occupancy = Array<Array<LaneUse | null>>;

function emptyOccupancy(reserved: readonly KonstReservation[] | undefined): Occupancy {
  const occupancy: Occupancy = [0, 1, 2, 3].map(() => [null, null, null, null]);
  for (const entry of reserved ?? []) {
    if (entry.slot < 0 || entry.slot > 3) continue;
    for (const lane of entry.lanes) occupancy[entry.slot][LANE_INDEX[lane]] = { kind: 'reserved' };
  }
  return occupancy;
}

function lanesFree(occupancy: Occupancy, slot: number, lanes: readonly KonstLane[]): boolean {
  return lanes.every((lane) => occupancy[slot][LANE_INDEX[lane]] === null);
}

/**
 * The slot an animation gets: every lane it drives free, no other animation in the slot (one CLR0
 * entry per slot, written by one owner), preferring a slot nothing else touches, from the top down.
 */
export function pickAnimatedSlot(occupancy: Occupancy, half: KonstAnimatedHalf): number | null {
  const lanes = animatedHalfLanes(half);
  const candidates = SLOT_ORDER.filter((slot) => lanesFree(occupancy, slot, lanes)
    && occupancy[slot].every((use) => use?.kind !== 'animated'));
  if (candidates.length === 0) return null;
  const untouched = candidates.find((slot) => occupancy[slot].every((use) => use === null));
  return untouched ?? candidates[0];
}

function markAnimated(occupancy: Occupancy, assignment: KonstAnimatedAssignment): void {
  for (const lane of animatedHalfLanes(assignment.half)) {
    occupancy[assignment.slot][LANE_INDEX[lane]] = { kind: 'animated', ownerId: assignment.ownerId };
  }
}

// ---------------------------------------------------------------------------------- the planner

/**
 * Places every static constant around the animated slots already handed out. Pure: the same input
 * always gives the same plan, and a plan with no requests returns the input konst colours by reference.
 */
export function planKonst(
  input: KonstAllocatorInput,
  animated: readonly KonstAnimatedAssignment[],
  statics: readonly KonstStaticRequest[],
): KonstPlan {
  const occupancy = emptyOccupancy(input.reserved);
  for (const assignment of animated) markAnimated(occupancy, assignment);
  const diagnostics: KonstPlan['diagnostics'] = [];
  const selections: Array<KonstSelection | KonstColorSelection | undefined> = new Array(statics.length);

  const claimStatic = (slot: number, laneIndex: number, u8: number, ownerId: string): void => {
    const use = occupancy[slot][laneIndex];
    if (use?.kind === 'static') {
      if (!use.owners.includes(ownerId)) use.owners.push(ownerId);
      return;
    }
    occupancy[slot][laneIndex] = { kind: 'static', u8, owners: [ownerId] };
  };

  const laneSelection = (slot: number, laneIndex: number, u8: number): KonstSelection => {
    const lane = KONST_LANES[laneIndex];
    return { kind: 'lane', slot, lane, colorSel: konstLaneColorSel(slot, lane), alphaSel: konstLaneAlphaSel(slot, lane), u8 };
  };

  /** A lane the graph already wrote with exactly this value (a colour's lanes count too). */
  const findStaticLane = (u8: number): [number, number] | null => {
    for (const slot of SLOT_ORDER) {
      for (let laneIndex = 0; laneIndex < 4; laneIndex++) {
        const use = occupancy[slot][laneIndex];
        if (use?.kind === 'static' && use.u8 === u8) return [slot, laneIndex];
      }
    }
    return null;
  };

  /** A free lane, packed next to the graph's other constants before opening a new slot. */
  const findFreeLane = (): [number, number] | null => {
    const touched = SLOT_ORDER.filter((slot) => occupancy[slot].some((use) => use !== null && use.kind !== 'reserved'));
    for (const slot of [...touched, ...SLOT_ORDER.filter((entry) => !touched.includes(entry))]) {
      const laneIndex = occupancy[slot].findIndex((use) => use === null);
      if (laneIndex >= 0) return [slot, laneIndex];
    }
    return null;
  };

  const placeScalar = (value: number, ownerId: string): KonstSelection => {
    const free = classifyKonstScalar(value);
    if (free) return free;
    const u8 = quantiseU8(value);
    const found = findStaticLane(u8) ?? findFreeLane();
    if (!found) {
      diagnostics.push({ ownerId, message: FULL_MESSAGE });
      return { kind: 'none', reason: FULL_MESSAGE };
    }
    claimStatic(found[0], found[1], u8, ownerId);
    return laneSelection(found[0], found[1], u8);
  };

  // Colours first: each needs three lanes of one slot, which only gets harder once numbers are in.
  const colorSlots = new Map<string, number>();
  statics.forEach((request, index) => {
    if (request.kind !== 'color') return;
    const rgb: [number, number, number] = [quantiseU8(request.color.r), quantiseU8(request.color.g), quantiseU8(request.color.b)];
    // A grey is one number, read splatted: no need to spend a whole slot on it.
    if (rgb[0] === rgb[1] && rgb[1] === rgb[2]) return;
    const key = rgb.join(',');
    let slot = colorSlots.get(key);
    if (slot === undefined) {
      const candidate = SLOT_ORDER.find((entry) => lanesFree(occupancy, entry, ['r', 'g', 'b']));
      if (candidate === undefined) {
        diagnostics.push({ ownerId: request.ownerId, message: FULL_MESSAGE });
        selections[index] = { rgb: { kind: 'none', reason: FULL_MESSAGE }, alpha: null };
        return;
      }
      slot = candidate;
      colorSlots.set(key, slot);
    }
    rgb.forEach((u8, laneIndex) => claimStatic(slot!, laneIndex, u8, request.ownerId));
    let alpha: KonstSelection | null = null;
    if (request.color.a !== undefined) {
      const free = classifyKonstScalar(request.color.a);
      const u8 = quantiseU8(request.color.a);
      const own = occupancy[slot][3];
      if (free) alpha = free;
      else if (own === null || (own.kind === 'static' && own.u8 === u8)) {
        claimStatic(slot, 3, u8, request.ownerId);
        alpha = laneSelection(slot, 3, u8);
      }
      // Otherwise the alpha is placed with the single numbers below.
    }
    selections[index] = { rgb: { kind: 'rgb', slot, colorSel: konstRgbColorSel(slot), u8: rgb }, alpha };
  });

  // Then single numbers, greys, and the alphas that did not fit beside their colour.
  statics.forEach((request, index) => {
    if (request.kind === 'scalar') {
      selections[index] = placeScalar(request.value, request.ownerId);
      return;
    }
    const existing = selections[index] as KonstColorSelection | undefined;
    if (existing) {
      if (existing.alpha === null && request.color.a !== undefined && existing.rgb.kind !== 'none') {
        existing.alpha = placeScalar(request.color.a, request.ownerId);
      }
      return;
    }
    const grey = placeScalar(request.color.r, request.ownerId);
    const alpha = request.color.a === undefined ? null : placeScalar(request.color.a, request.ownerId);
    selections[index] = { rgb: grey, alpha };
  });

  // Write the static lanes into the material's colours, and say who owns what.
  const next = input.konstColors.map((color) => ({ ...color })) as [GxColor, GxColor, GxColor, GxColor];
  let changed = false;
  const owners: KonstOwner[] = [];
  for (const slot of [0, 1, 2, 3]) {
    const lanes: KonstLane[] = [];
    const nodeIds: string[] = [];
    occupancy[slot].forEach((use, laneIndex) => {
      if (use === null || use.kind === 'reserved') return;
      const lane = KONST_LANES[laneIndex];
      lanes.push(lane);
      const ids = use.kind === 'animated' ? [use.ownerId] : use.owners;
      for (const id of ids) if (!nodeIds.includes(id)) nodeIds.push(id);
      if (use.kind === 'static' && quantiseU8(next[slot][lane]) !== use.u8) {
        next[slot][lane] = use.u8 / 255;
        changed = true;
      }
    });
    if (lanes.length > 0) owners.push({ slot, lanes, nodeIds });
  }

  return {
    konstColors: changed ? next : (input.konstColors as [GxColor, GxColor, GxColor, GxColor]),
    changed,
    selections: selections as Array<KonstSelection | KonstColorSelection>,
    owners,
    animated: [...animated],
    diagnostics,
  };
}

// ------------------------------------------------------------------------- the pipeline wrapper

/** A handle on one static request; index into `KonstPlan.selections`. */
export type KonstTicket = number;

export interface KonstAllocator {
  /**
   * A konst slot for an animation (Area 3's waves write a CLR0 entry on it). `'rgb'` and `'alpha'`
   * leave the other half's lanes free for static constants. Asking again with the same owner and
   * half returns the same slot. Null when no slot has those lanes free; the diagnostic is recorded.
   */
  requestAnimatedSlot(ownerId: string, half: KonstAnimatedHalf): number | null;
  /** A single number, read splatted (colour) or as an alpha. Resolved by `finish`. */
  requestScalar(ownerId: string, value: number): KonstTicket;
  /** A colour, and optionally its alpha. Resolved by `finish`. */
  requestColor(ownerId: string, color: { r: number; g: number; b: number; a?: number }): KonstTicket;
  /** Places every static request around the animated slots. Later calls return the same plan. */
  finish(): KonstPlan;
}

export function createKonstAllocator(input: KonstAllocatorInput): KonstAllocator {
  const occupancy = emptyOccupancy(input.reserved);
  const animated: KonstAnimatedAssignment[] = [];
  const statics: KonstStaticRequest[] = [];
  const animatedDiagnostics: KonstPlan['diagnostics'] = [];
  let finished: KonstPlan | null = null;
  return {
    requestAnimatedSlot(ownerId, half) {
      const known = animated.find((entry) => entry.ownerId === ownerId && entry.half === half);
      if (known) return known.slot;
      const slot = pickAnimatedSlot(occupancy, half);
      if (slot === null) {
        animatedDiagnostics.push({ ownerId, message: ANIMATED_FULL_MESSAGE });
        return null;
      }
      const assignment = { ownerId, half, slot };
      animated.push(assignment);
      markAnimated(occupancy, assignment);
      return slot;
    },
    requestScalar(ownerId, value) {
      statics.push({ kind: 'scalar', ownerId, value });
      return statics.length - 1;
    },
    requestColor(ownerId, color) {
      statics.push({ kind: 'color', ownerId, color: { ...color } });
      return statics.length - 1;
    },
    finish() {
      if (finished) return finished;
      finished = planKonst(input, animated, statics);
      finished.diagnostics.unshift(...animatedDiagnostics);
      return finished;
    },
  };
}

// ------------------------------------------------------------------------- the pass itself

declare module './compilePass' {
  interface CompilePassState {
    /** The konst allocator, shared by the passes that place values on konst colours. */
    konst: KonstAllocator;
  }
}

/**
 * The compile's konst allocator, made on first use with every slot the graph already reads kept
 * out of reach. Area 3's `foldWaves` calls this to ask for animated slots (`requestAnimatedSlot`);
 * `allocateConstants` then places the static constants in what is left.
 */
export function konstAllocatorFor(ctx: CompilePassContext, graph: ShaderGraph): KonstAllocator {
  ctx.state.konst ??= createKonstAllocator({ konstColors: ctx.material.konstColors, reserved: konstReservations(graph) });
  return ctx.state.konst;
}

/**
 * Konst slots something other than this allocator reads: a Colour or Animated colour node's slot,
 * a slot a raw stage reads. Whole slots, to be safe: a slot one of them names is the author's.
 */
export function konstReservations(graph: ShaderGraph): KonstReservation[] {
  const slots = new Set<number>();
  const note = (sel: number | undefined, half: 'rgb' | 'alpha') => {
    if (sel === undefined) return;
    const lanes = konstSelLanes(sel, half);
    if (lanes) slots.add(lanes.slot);
  };
  for (const node of graph.nodes) {
    if (node.type === 'constant') {
      const slot = Math.max(0, Math.min(3, node.slot));
      note(node.colorSel ?? konstRgbColorSel(slot), 'rgb');
      note(node.alphaSel ?? 0x1c + slot, 'alpha');
    } else if (node.type === 'animatedColor' && node.target.kind === 'konst') {
      slots.add(Math.max(0, Math.min(3, node.target.slot)));
    } else if (node.type === 'rawStage') {
      const stage = node.stage;
      // CC.KONST is 14 and CA.KONST is 6.
      if ([stage.colorInA, stage.colorInB, stage.colorInC, stage.colorInD].includes(14)) note(stage.konstColorSel, 'rgb');
      if ([stage.alphaInA, stage.alphaInB, stage.alphaInC, stage.alphaInD].includes(6)) note(stage.konstAlphaSel, 'alpha');
    }
  }
  return [...slots].sort().map((slot) => ({ slot, lanes: KONST_LANES }));
}

const FREE_U8 = new Map<number, 0 | 0.5 | 1>([[0, 0], [128, 0.5], [255, 1]]);

/** The free constant a number lands on once quantised, or null when it needs a lane. */
function freeLiteralOf(value: number): 0 | 0.5 | 1 | null {
  return FREE_U8.get(quantiseU8(value)) ?? null;
}

type Placement =
  | { kind: 'valueNode'; nodeId: string; ticket: KonstTicket }
  | { kind: 'colorNode'; nodeId: string; ticket: KonstTicket }
  | { kind: 'inline'; nodeId: string; socket: string; ticket: KonstTicket; color: boolean };

function runAllocateConstants(graph: ShaderGraph, ctx: CompilePassContext): ShaderGraph {
  const simplified = simplifyAuthored(graph, ctx);
  let nodes = simplified.nodes;
  let edges = simplified.edges;
  let changed = simplified !== graph;
  const placements: Placement[] = [];
  const allocator = () => konstAllocatorFor(ctx, simplified);
  const nodeById = (id: string) => nodes.find((node) => node.id === id)!;

  const replace = (next: GraphNode) => {
    nodes = nodes.map((node) => (node.id === next.id ? next : node));
    changed = true;
  };
  const setInline = (nodeId: string, socket: string, value: GraphInlineLiteral | undefined) => {
    const node = nodeById(nodeId);
    const values = { ...node.inputValues };
    if (value === undefined) delete values[socket];
    else values[socket] = value;
    const { inputValues: _old, ...rest } = node;
    replace((Object.keys(values).length > 0 ? { ...rest, inputValues: values } : rest) as GraphNode);
  };

  const wired = new Set(edges.map((edge) => `${edge.to.node}|${edge.to.socket}`));
  for (const node of simplified.nodes) {
    const owner = originOf(ctx, node.id);
    if (node.type === 'value') {
      const free = freeLiteralOf(node.value);
      if (free !== null) {
        if (free !== node.value) replace({ ...node, value: free });
      } else {
        placements.push({ kind: 'valueNode', nodeId: node.id, ticket: allocator().requestScalar(owner, node.value) });
      }
      continue;
    }
    if (node.type === 'colorValue') {
      placements.push({ kind: 'colorNode', nodeId: node.id, ticket: allocator().requestColor(owner, node.color) });
      continue;
    }
    for (const [socket, value] of Object.entries(node.inputValues ?? {})) {
      if (value === undefined || wired.has(`${node.id}|${socket}`) || !acceptsInlineValue(node, socket)) continue;
      const grey = typeof value === 'number' ? value : value.r === value.g && value.g === value.b ? value.r : null;
      if (grey !== null) {
        const free = freeLiteralOf(grey);
        if (free !== null) {
          if (free !== value) setInline(node.id, socket, free);
          continue;
        }
        placements.push({ kind: 'inline', nodeId: node.id, socket, ticket: allocator().requestScalar(owner, grey), color: false });
      } else if (isInlineColor(value)) {
        placements.push({ kind: 'inline', nodeId: node.id, socket, ticket: allocator().requestColor(owner, value), color: true });
      }
    }
  }

  if (!ctx.state.konst) return changed ? { ...simplified, nodes, edges } : graph;
  const plan = ctx.state.konst.finish();
  for (const entry of plan.diagnostics) ctx.diagnostics.push({ severity: 'error', message: entry.message, nodeId: entry.ownerId });

  const pipelines = placements.some((entry) => entry.kind === 'inline') ? inferPipelines({ ...simplified, nodes, edges }) : new Map<string, 'rgb' | 'alpha'>();
  for (const placement of placements) {
    const selection = plan.selections[placement.ticket];
    if (placement.kind === 'valueNode') {
      const node = nodeById(placement.nodeId);
      const read = readOf(selection as KonstSelection);
      if (!read) continue;
      replace(read.zero
        ? { id: node.id, type: 'value', x: node.x, y: node.y, value: 0 }
        : { ...konstNode(node.id, node.x, node.y, read), ...(node.label ? { label: node.label } : {}) });
      continue;
    }
    if (placement.kind === 'colorNode') {
      const node = nodeById(placement.nodeId);
      const colour = selection as KonstColorSelection;
      const rgb = readOf(colour.rgb);
      const alpha = readOf(colour.alpha ?? { kind: 'zero' });
      if (!rgb || !alpha) continue;
      if (rgb.zero || alpha.zero) {
        // One half is zero, which no konst select reads: the node becomes two.
        const alphaId = `${node.id}::alpha`;
        replace(rgb.zero ? { id: node.id, type: 'value', x: node.x, y: node.y, value: 0 } : konstNode(node.id, node.x, node.y, rgb));
        nodes = [...nodes, alpha.zero ? { id: alphaId, type: 'value', x: node.x, y: node.y, value: 0 } : konstNode(alphaId, node.x, node.y, alpha)];
        ctx.origin.set(alphaId, originOf(ctx, node.id));
        edges = edges.map((edge) => (edge.from.node === node.id && edge.from.socket === 'alpha' ? { ...edge, from: { node: alphaId, socket: 'alpha' } } : edge));
        changed = true;
      } else {
        replace({ ...konstNode(node.id, node.x, node.y, { slot: rgb.slot, colorSel: rgb.colorSel, alphaSel: alpha.alphaSel }), ...(node.label ? { label: node.label } : {}) });
      }
      continue;
    }
    // A value typed into an input: a konst read wired into it, from the pipeline the node is in.
    const node = nodeById(placement.nodeId);
    const read = readOf(placement.color ? (selection as KonstColorSelection).rgb : (selection as KonstSelection));
    if (!read) continue;
    if (read.zero) {
      setInline(node.id, placement.socket, 0);
      continue;
    }
    const declared = graphNodeSpec(node.type).inputs.find((input) => input.name === placement.socket)?.type;
    const alphaPipeline = isPolymorphicNodeType(node.type) ? pipelines.get(node.id) === 'alpha' : declared === 'alpha';
    const id = `${node.id}::k:${placement.socket}`;
    nodes = [...nodes, konstNode(id, node.x, node.y, read)];
    ctx.origin.set(id, originOf(ctx, node.id));
    edges = [...edges, { id: `${id}:w`, from: { node: id, socket: alphaPipeline ? 'alpha' : 'rgb' }, to: { node: node.id, socket: placement.socket } }];
    setInline(node.id, placement.socket, undefined);
  }

  if (plan.owners.length > 0) {
    const konstColors = plan.konstColors.map((color) => ({ ...color })) as [GxColor, GxColor, GxColor, GxColor];
    const owners = plan.owners.map((owner) => ({ slot: owner.slot, lanes: [...owner.lanes], nodeIds: [...owner.nodeIds] }));
    ctx.finishers.push((compiled) => ({ ...compiled, konstColors, konstOwners: owners }));
  }
  return changed ? { ...simplified, nodes, edges } : simplified;
}

interface KonstRead {
  zero?: boolean;
  slot: number;
  colorSel: number;
  alphaSel: number;
}

/** What a constant node needs to read a selection; null when there was no room. A colour read in an alpha input reads its red lane. */
function readOf(selection: KonstSelection): KonstRead | null {
  switch (selection.kind) {
    case 'zero': return { zero: true, slot: 0, colorSel: 0, alphaSel: 0 };
    case 'fraction': return { slot: 0, colorSel: selection.colorSel, alphaSel: selection.alphaSel };
    case 'lane': return { slot: selection.slot, colorSel: selection.colorSel, alphaSel: selection.alphaSel };
    case 'rgb': return { slot: selection.slot, colorSel: selection.colorSel, alphaSel: konstLaneAlphaSel(selection.slot, 'r') };
    default: return null;
  }
}

function konstNode(id: string, x: number, y: number, read: Pick<KonstRead, 'slot' | 'colorSel' | 'alphaSel'>): GraphNode {
  return { id, type: 'constant', x, y, slot: read.slot, colorSel: read.colorSel, alphaSel: read.alphaSel } as GraphNode;
}
