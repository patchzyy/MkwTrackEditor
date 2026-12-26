// Lowering a shader graph to TEV stages.
//
// A TEV stage computes, for colour and alpha independently,
//
//     out = clamp?( (d ± lerp(a, b, c) + bias) * scale )
//
// and binds at most one texture, one texture coordinate, one rasterised channel and one konst
// selection. So the compiler is a lowering pass, not a search: every math node becomes one stage,
// and the only real work is (1) fusing the shapes the hardware does in a single stage, (2) moving
// a value out of the previous-stage register when a later stage still needs it, and (3) zipping
// the colour and alpha stage lists onto the same physical stages.
//
// Colour and alpha are compiled as two independent trees hanging off the output node, because the
// hardware keeps two independent sets of registers. They meet again in `zip`, which pairs a colour
// op with an alpha op when their bindings agree and otherwise gives one of them a pass-through
// (`d = PREV`, everything else zero), which leaves the other pipeline's PREV untouched.
//
// Fields a graph has no opinion about — the konst selection a stage names even when it reads no
// konst, the swap tables, the indirect setup — come from `node.stageTemplate` when there is one.
// That is what lets `compileShaderGraph(decompileShader(m), m)` reproduce a retail material's
// stages exactly rather than approximately.
//
// Texture coordinates (`uv` wires) never reach a stage. With a `GraphCompileContext`, the chains
// wired into texture `uv` inputs, the flipbooks and the animated colours are lowered first by
// `lowerAnimation` (`graphAnimation.ts`) into generators, texture matrices, layers and animation
// entries; the stages here then bind the generator each texture was given. Without a context the
// compile is TEV-only, exactly as before coordinates were nodes: a texture binds the generator
// its chain was decompiled from, or `texCoord` when it has none.
//
// Before any of that, the compile pipeline (compilePipeline.ts) rewrites what exists only for the
// author: reroutes are spliced out, macro nodes replaced by their expansion, and so on. The
// compiler below only ever sees nodes it can lower, and the pipeline maps what it reports back to
// the node on the canvas.

import * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import { createPassThroughStage } from './defaults';
import { freeInlineValue, inlineInputValue } from './graphLiterals';
import { distortionBindingFromTemplate, isCoordinateConsumer, lowerAnimation, reachableNodes, resolveChain } from './graphAnimation';
import type { CoordinateChain, CoordinatePassResult } from './graphAnimation';
import { graphNodeSpec, isPolymorphicNodeType, nodeCore, nodeTypeEmitsStage } from './nodes';
import type { NodeLowerApi, NodeOperand, NodeStageOptions } from './nodes';
import type {
  CompiledShader,
  GraphCompileContext,
  GraphDiagnostic,
  GraphEdge,
  GraphNode,
  GraphSocketType,
  GxMaterialDoc,
  GxTevStageDoc,
  ShaderGraph,
} from './types';
import { GX_LIMITS } from './materialCodec';
import { allocateSwapTables, mergeSwapLanes, type SwapLanes, type SwapStageInput } from './swapTables';
import type { GraphChannel } from './nodes/math';

const MAX_STAGES = GX_LIMITS.tevStages;

/** Which pipeline a node was reached from. */
type Domain = GraphSocketType;

interface TextureBinding {
  texMap: number;
  texCoord: number;
}

interface IndirectBinding {
  indTexStage: GX.IndTexStageID;
  indTexFormat: GX.IndTexFormat;
  indTexBiasSel: GX.IndTexBiasSel;
  indTexMatrix: GX.IndTexMtxID;
  indTexWrapS: GX.IndTexWrap;
  indTexWrapT: GX.IndTexWrap;
  indTexAddPrev: boolean;
}

interface Bindings {
  texture?: TextureBinding;
  channel?: number;
  /** `GX.KonstColorSel` in the colour pipeline, `GX.KonstAlphaSel` in the alpha one. */
  konstSel?: number;
  indirect?: IndirectBinding;
  /**
   * Swap-table lanes a channel node (Break out channels, Swizzle) needs from the texture / raster
   * read: a *requirement*. Only these make the compiler choose a swap table (`swapTables.ts`).
   */
  texSwap?: SwapLanes;
  rasSwap?: SwapLanes;
  /**
   * The lanes a plain read uses (`TEXC` reads R, G, B; `TEXA` reads A). They ask for nothing on
   * their own — a stage with no requirement keeps the table its template names, which is what keeps
   * decompiled graphs exact — but a requirement on the same stage has to agree with them.
   */
  texRead?: SwapLanes;
  rasRead?: SwapLanes;
}

const IDENTITY_RGB: SwapLanes = [0, 1, 2, undefined] as unknown as SwapLanes;
const IDENTITY_A: SwapLanes = [undefined, undefined, undefined, 3] as unknown as SwapLanes;
const CHANNEL_INDEX: Record<GraphChannel, number> = { r: 0, g: 1, b: 2, a: 3 };
const laneSplat = (channel: GraphChannel): SwapLanes => {
  const index = CHANNEL_INDEX[channel];
  return [index, index, index, undefined] as unknown as SwapLanes;
};
const laneAlpha = (channel: GraphChannel): SwapLanes => [undefined, undefined, undefined, CHANNEL_INDEX[channel]] as unknown as SwapLanes;

/** Whether the swap lanes of a set of bindings can be met by one table. */
function swapAgrees(bindings: readonly Bindings[], hardKey: 'texSwap' | 'rasSwap', softKey: 'texRead' | 'rasRead'): boolean {
  let hard: SwapLanes | undefined;
  let soft: SwapLanes | undefined;
  for (const entry of bindings) {
    const merged = mergeSwapLanes(hard, entry[hardKey]);
    if (merged === null) return false;
    hard = merged;
    soft = mergeSwapLanes(soft, entry[softKey]) ?? soft;
  }
  return !hard || mergeSwapLanes(hard, soft) !== null;
}

/** What one more operand's bindings would clash with in a half that has `merged` so far. */
function bindingConflict(merged: Bindings, next: Bindings): boolean {
  for (const key of ['texture', 'channel', 'konstSel', 'indirect'] as const) {
    if (merged[key] === undefined || next[key] === undefined) continue;
    if (JSON.stringify(merged[key]) !== JSON.stringify(next[key])) return true;
  }
  return !swapAgrees([merged, next], 'texSwap', 'texRead') || !swapAgrees([merged, next], 'rasSwap', 'rasRead');
}

function mergeBindingsInto(merged: Bindings, next: Bindings): void {
  for (const key of ['texture', 'channel', 'konstSel', 'indirect'] as const) {
    if (merged[key] === undefined && next[key] !== undefined) (merged as Record<string, unknown>)[key] = next[key];
  }
  for (const key of ['texSwap', 'rasSwap', 'texRead', 'rasRead'] as const) {
    const lanes = mergeSwapLanes(merged[key], next[key]);
    if (lanes) merged[key] = lanes;
  }
}

/** One half of a TEV stage: the colour side or the alpha side. */
interface HalfOp {
  inputs: [number, number, number, number];
  op: GX.TevOp;
  bias: GX.TevBias;
  scale: GX.TevScale;
  clamp: boolean;
  regId: GX.Register;
  bindings: Bindings;
  template?: GxTevStageDoc;
  /** Set by the decompiler so the two halves of one original stage find each other again. */
  group?: number;
  /** The nodes whose work this half is, for `CompiledShader.nodeStages`. */
  nodes?: string[];
}

interface Slot {
  color?: HalfOp;
  alpha?: HalfOp;
  group?: number;
}

/** What a lowered subtree produced: a place a later stage can read it from. */
interface Operand {
  /** `CC` in the colour pipeline, `CA` in the alpha one. */
  input: number;
  bindings: Bindings;
  /** Which register the value can be read from, or null for a plain hardware input. */
  register: GX.Register | null;
  /**
   * True when a stage computed this value. A `register` node also names a register, but it reads
   * the register's starting colour rather than something a stage put there, so it still needs a
   * stage of its own before the hardware will output it.
   */
  produced?: boolean;
  /** The node whose result this is, so a spill can ask whether anything still needs it. */
  owner?: string;
}

const COLOR_REGISTER_INPUT: Record<GX.Register, GX.CC> = {
  [GX.Register.PREV]: GX.CC.CPREV,
  [GX.Register.REG0]: GX.CC.C0,
  [GX.Register.REG1]: GX.CC.C1,
  [GX.Register.REG2]: GX.CC.C2,
};

const ALPHA_REGISTER_INPUT: Record<GX.Register, GX.CA> = {
  [GX.Register.PREV]: GX.CA.APREV,
  [GX.Register.REG0]: GX.CA.A0,
  [GX.Register.REG1]: GX.CA.A1,
  [GX.Register.REG2]: GX.CA.A2,
};

/** Reading a slot's alpha from a *colour* input: `CC.APREV`, `CC.A0`, `CC.A1`, `CC.A2`. */
const COLOR_REGISTER_ALPHA_INPUT: Record<GX.Register, GX.CC> = {
  [GX.Register.PREV]: GX.CC.APREV,
  [GX.Register.REG0]: GX.CC.A0,
  [GX.Register.REG1]: GX.CC.A1,
  [GX.Register.REG2]: GX.CC.A2,
};

const KONST_COLOR_FOR_SLOT = [GX.KonstColorSel.KCSEL_K0, GX.KonstColorSel.KCSEL_K1, GX.KonstColorSel.KCSEL_K2, GX.KonstColorSel.KCSEL_K3];
const KONST_ALPHA_FOR_SLOT = [GX.KonstAlphaSel.KASEL_K0_A, GX.KonstAlphaSel.KASEL_K1_A, GX.KonstAlphaSel.KASEL_K2_A, GX.KonstAlphaSel.KASEL_K3_A];

// The pipeline (`compilePipeline.ts`) is the entry point; it is re-exported here because this is
// where callers have always found it.
export { compileShaderGraph } from './compilePipeline';

/**
 * The TEV lowering on its own, for a graph the compile passes have already rewritten: no reroutes,
 * no macros. `displayName` is how messages name a node (the pipeline passes one that names the
 * node on the canvas). Call `compileShaderGraph` instead unless you are the pipeline.
 */
export function lowerShaderGraph(
  graph: ShaderGraph,
  material: GxMaterialDoc,
  context?: GraphCompileContext,
  displayName?: (node: GraphNode) => string,
): CompiledShader {
  return new Compiler(graph, material, context, displayName).run();
}

function emptyUsage(): CompiledShader['usage'] {
  return { samplers: [], texCoords: [], channels: [], konstColors: [], registers: [], indTexStages: [] };
}

class Compiler {
  private readonly nodes = new Map<string, GraphNode>();
  private readonly diagnostics: GraphDiagnostic[] = [];
  private readonly usage = emptyUsage();
  private readonly slots: Slot[] = [];
  /** Nodes already lowered in the current pipeline, and where their value ended up. */
  private memo = new Map<string, Operand>();
  private consumers = new Map<string, number>();
  private remainingUses = new Map<string, number>();
  private registerOwner = new Map<GX.Register, string>();
  private reservedRegisters = new Set<GX.Register>();
  private inProgress = new Set<string>();
  private readonly lowered = new Set<string>();
  /** Raw stages already emitted; they are whole stages, so both pipelines share one. */
  private readonly rawSlots = new Map<string, Slot>();
  private failed = false;
  private domain: Domain = 'rgb';
  /** Slots whose PREV value is live, so a spill knows what to copy. */
  private prevOperands: Operand[] = [];
  /** First stage this pipeline may still write to; keeps its ops in order while they interleave. */
  private cursor = 0;
  /** The half `place` last put down in this pipeline; a `scale` node folds itself into it. */
  private lastPlaced: HalfOp | undefined;
  /** Nodes whose stage this pipeline has already emitted, including the ones fused into a parent. */
  private emittedNodes = new Set<string>();
  /** The coordinate chain behind each texture / flipbook, and the generator it binds. */
  private chains = new Map<string, CoordinateChain>();
  private texCoordOf = new Map<string, number>();
  private animation: CoordinatePassResult | null = null;

  constructor(
    private readonly graph: ShaderGraph,
    private readonly material: GxMaterialDoc,
    private readonly context?: GraphCompileContext,
    /** How a message names a node; the node on the canvas when the graph was flattened. */
    private readonly displayName: (node: GraphNode) => string = (node) => node.label ?? graphNodeSpec(node.type).title,
  ) {
    for (const node of graph.nodes) this.nodes.set(node.id, node);
  }

  /** A node type's generic title, for messages about one of its sockets. */
  private typeTitle(node: GraphNode | undefined): string {
    return graphNodeSpec(node?.type ?? 'output').title;
  }

  public run(): CompiledShader {
    const output = this.graph.nodes.find((node) => node.type === 'output');
    if (!output) {
      this.error('This shader has no material output node.', undefined);
      return this.result();
    }
    this.checkEdges();
    this.prepareCoordinates();

    const colorRoot = this.incoming(output.id, 'color');
    const alphaRoot = this.incoming(output.id, 'alpha');

    this.lowerPipeline('rgb', colorRoot, output.id);
    this.lowerPipeline('alpha', alphaRoot, output.id);
    this.emitOrphanRawStages();

    this.reportDanglingNodes();
    this.orderSlotsByGroup();

    if (this.slots.length > MAX_STAGES) {
      this.error(`This shader needs ${this.slots.length} TEV stages; the hardware has ${MAX_STAGES}. Simplify it or reuse a texture.`, undefined);
    }
    return this.result();
  }

  private result(): CompiledShader {
    const lowered = !this.failed && !this.diagnostics.some((diagnostic) => diagnostic.severity === 'error');
    const assembled = lowered ? this.slots.map((slot) => assembleStage(slot)) : [];
    // Choosing swap tables can still fail (more shuffles than tables), so `ok` is decided after it.
    const swapTables = lowered ? this.assignSwapTables(assembled) : null;
    const ok = lowered && !this.failed;
    const tevStages = ok ? assembled : [];
    for (const key of Object.keys(this.usage) as Array<keyof CompiledShader['usage']>) {
      this.usage[key] = [...new Set(this.usage[key])].sort((a, b) => a - b);
    }
    const compiled: CompiledShader = { tevStages, diagnostics: this.diagnostics, ok, usage: this.usage };
    if (ok && swapTables) compiled.swapTables = swapTables;
    if (ok) compiled.nodeStages = this.nodeStages();
    if (ok && this.animation) {
      compiled.materialPatch = this.animation.patch;
      compiled.animations = this.animation.animations;
      compiled.textureCoordinates = Object.fromEntries(this.texCoordOf);
    }
    return compiled;
  }

  /**
   * Gives every stage that shuffles channels (Break out channels, Swizzle, Desaturation) a swap
   * table, and returns the material's tables when one had to change. A stage with no requirement
   * keeps the table it names; when no stage has one at all, nothing here runs.
   */
  private assignSwapTables(stages: GxTevStageDoc[]): GxMaterialDoc['swapTables'] | null {
    const requirement = (slot: Slot, hard: 'texSwap' | 'rasSwap', soft: 'texRead' | 'rasRead'): SwapLanes | undefined => {
      const halves = [slot.color?.bindings, slot.alpha?.bindings].filter((entry): entry is Bindings => entry !== undefined);
      let lanes: SwapLanes | undefined;
      for (const half of halves) lanes = mergeSwapLanes(lanes, half[hard]) ?? lanes;
      if (!lanes) return undefined;
      for (const half of halves) lanes = mergeSwapLanes(lanes, half[soft]) ?? lanes;
      return lanes;
    };
    if (!this.slots.some((slot) => requirement(slot, 'texSwap', 'texRead') || requirement(slot, 'rasSwap', 'rasRead'))) return null;
    const readsAny = (stage: GxTevStageDoc, colour: number[], alpha: number) =>
      [stage.colorInA, stage.colorInB, stage.colorInC, stage.colorInD].some((input) => colour.includes(input))
      || [stage.alphaInA, stage.alphaInB, stage.alphaInC, stage.alphaInD].includes(alpha);
    const inputs: SwapStageInput[] = this.slots.map((slot, index) => ({
      tex: requirement(slot, 'texSwap', 'texRead'),
      ras: requirement(slot, 'rasSwap', 'rasRead'),
      texTable: stages[index].texSwapTable,
      rasTable: stages[index].rasSwapTable,
      readsTex: readsAny(stages[index], [GX.CC.TEXC, GX.CC.TEXA], GX.CA.TEXA),
      readsRas: readsAny(stages[index], [GX.CC.RASC, GX.CC.RASA], GX.CA.RASA),
    }));
    const allocation = allocateSwapTables(this.material.swapTables, inputs);
    if (allocation.error) {
      this.error(allocation.error, undefined);
      return null;
    }
    stages.forEach((stage, index) => {
      stage.texSwapTable = allocation.texTable[index];
      stage.rasSwapTable = allocation.rasTable[index];
    });
    return allocation.changed ? (allocation.tables.map((table) => [...table]) as GxMaterialDoc['swapTables']) : null;
  }

  /** Which stages each node put work on, read off the halves after the slots took their final order. */
  private nodeStages(): Record<string, number[]> {
    const stages: Record<string, number[]> = {};
    this.slots.forEach((slot, index) => {
      for (const half of [slot.color, slot.alpha]) {
        for (const id of half?.nodes ?? []) {
          const list = (stages[id] ??= []);
          if (!list.includes(index)) list.push(index);
        }
      }
    });
    return stages;
  }

  /**
   * Which generator each texture binds. With a context the coordinate chains, flipbooks and
   * animated colours are lowered here, before any stage exists, so a stage can name the generator
   * its texture was given. Without one nothing but the TEV is compiled: a texture reads the
   * generator its chain was decompiled from, or its `texCoord`.
   */
  private prepareCoordinates(): void {
    const incoming = (node: string, socket: string) => this.incoming(node, socket);
    if (this.context) {
      const sink = {
        error: (message: string, nodeId?: string, edgeId?: string) => this.error(message, nodeId, edgeId),
        warn: (message: string, nodeId?: string, edgeId?: string) => this.warn(message, nodeId, edgeId),
      };
      this.animation = lowerAnimation(this.graph, this.material, this.context, sink, incoming);
      this.chains = this.animation.chains;
      this.texCoordOf = this.animation.texCoordOf;
      for (const id of this.animation.used) this.lowered.add(id);
      return;
    }
    const reached = reachableNodes(this.graph);
    for (const node of this.graph.nodes) {
      // A card the decompiler kept for its animation alone is the animation; without a context
      // there is nothing to write, but it is not dangling either.
      if (node.unusedResult === true && (node.type === 'flipbook' || node.type === 'animatedColor')) this.lowered.add(node.id);
      if (!reached.has(node.id) || !isCoordinateConsumer(node)) continue;
      const chain = resolveChain(this.graph, node, incoming);
      this.chains.set(node.id, chain);
      for (const problem of chain.problems) this.error(problem.message, problem.nodeId, problem.edgeId);
      for (const entry of chain.nodes) this.lowered.add(entry.id);
      if (chain.warp) this.lowered.add(chain.warp.id);
      this.texCoordOf.set(node.id, chain.template?.index ?? node.texCoord);
    }
  }

  /** The generator a texture or flipbook node binds. */
  private coordinateOf(node: GraphNode & { texCoord: number }): number {
    return this.texCoordOf.get(node.id) ?? node.texCoord;
  }

  /** The generators the compiled material will have, for the "you only have N" warnings. */
  private texGenCount(): number {
    return this.animation ? this.animation.patch.texGens.length : this.material.texGens.length;
  }

  // ------------------------------------------------------------------------------ graph helpers

  private incoming(nodeId: string, socket: string): GraphEdge | null {
    return this.graph.edges.find((edge) => edge.to.node === nodeId && edge.to.socket === socket) ?? null;
  }

  private error(message: string, nodeId: string | undefined, edgeId?: string): void {
    this.diagnostics.push({ severity: 'error', message, nodeId, edgeId });
    this.failed = true;
  }

  private warn(message: string, nodeId?: string, edgeId?: string): void {
    this.diagnostics.push({ severity: 'warning', message, nodeId, edgeId });
  }

  /** Socket names have to exist, and nothing may be wired twice into the same input. */
  private checkEdges(): void {
    const taken = new Set<string>();
    for (const edge of this.graph.edges) {
      const from = this.nodes.get(edge.from.node);
      const to = this.nodes.get(edge.to.node);
      if (!from || !to) {
        this.error('A wire connects a node that is not in this shader.', undefined, edge.id);
        continue;
      }
      if (!graphNodeSpec(from.type).outputs.some((socket) => socket.name === edge.from.socket)) {
        this.error(`"${this.typeTitle(from)}" has no output called "${edge.from.socket}".`, from.id, edge.id);
        continue;
      }
      if (!graphNodeSpec(to.type).inputs.some((socket) => socket.name === edge.to.socket)) {
        this.error(`"${this.typeTitle(to)}" has no input called "${edge.to.socket}".`, to.id, edge.id);
        continue;
      }
      const key = `${edge.to.node}:${edge.to.socket}`;
      if (taken.has(key)) this.error(`Two wires end on the same "${edge.to.socket}" input.`, to.id, edge.id);
      taken.add(key);
    }
  }

  /** Nodes that exist but cannot reach the output do nothing; say so instead of failing. */
  private reportDanglingNodes(): void {
    for (const node of this.graph.nodes) {
      if (node.type === 'output' || nodeCore(node.type)?.inert) continue;
      if (this.lowered.has(node.id)) continue;
      this.warn(`"${this.displayName(node)}" is not wired to the material output, so it does nothing.`, node.id);
    }
  }

  // -------------------------------------------------------------------------------- lowering

  private lowerPipeline(domain: Domain, root: GraphEdge | null, outputId: string): void {
    this.domain = domain;
    this.memo = new Map();
    this.remainingUses = new Map();
    this.registerOwner = new Map();
    this.reservedRegisters = new Set();
    this.prevOperands = [];
    this.cursor = 0;
    this.lastPlaced = undefined;
    this.emittedNodes = new Set();
    this.consumers = this.countConsumers(root);

    // Slots the graph names by hand have to survive; the spill allocator never takes one.
    for (const node of this.graph.nodes) {
      if (node.type === 'register') this.reservedRegisters.add(registerOfSlot(node.slot));
      if (node.type === 'animatedColor' && node.target.kind === 'register') this.reservedRegisters.add(registerOfSlot(node.target.slot));
      if (node.type === 'storedValue' && node.slot !== 'prev') this.reservedRegisters.add(registerOfSlot(node.slot));
      const requested = (node as { outputRegister?: 'prev' | 0 | 1 | 2 }).outputRegister;
      if (requested !== undefined && requested !== 'prev') this.reservedRegisters.add(registerOfSlot(requested));
    }

    if (root) {
      const result = this.lowerEdgeValue(root, outputId, domain === 'rgb' ? 'color' : 'alpha');
      // A source wired straight to the output — a texture's alpha, say — is not a stage yet. The
      // hardware reads the previous-stage register at the end, so copy it there.
      if (!result.produced) {
        const zero = this.literal(0);
        this.place({
          nodes: [root.from.node],
          inputs: [zero.input, zero.input, zero.input, result.input],
          op: GX.TevOp.ADD,
          bias: GX.TevBias.ZERO,
          scale: GX.TevScale.SCALE_1,
          clamp: true,
          regId: GX.Register.PREV,
          bindings: result.bindings,
        });
      }
    }
    this.emitUnusedClusters();
  }

  /**
   * Steps whose result nothing reads, but which the hardware still runs.
   *
   * A TEV stage is executed whether or not a later stage looks at what it wrote, and real files
   * are full of halves like this — a kart body computes an alpha in stage 0 that stage 1 then
   * overwrites without reading. Dropping them would change nothing on screen but would lose the
   * stage, so the decompiler marks the cluster's root `unusedResult` and this emits it after the
   * walk from the output. Only nodes the decompiler made carry the flag, so a node the author
   * unwires still simply stops doing anything.
   */
  private emitUnusedClusters(): void {
    const pending = this.graph.nodes
      .filter((node) => node.unusedResult === true && !this.lowered.has(node.id) && clusterDomain(node) === this.domain)
      .sort((a, b) => (groupOf(a) ?? 0) - (groupOf(b) ?? 0) || a.x - b.x);
    if (pending.length === 0) return;
    // These stages sit *before* the one that produced the pipeline's result, so the value living
    // in the working slot at the end of the walk is not something they can overwrite.
    this.prevOperands = [];
    this.cursor = 0;
    for (const node of pending) {
      if (this.lowered.has(node.id)) continue;
      this.lowered.add(node.id);
      this.lowerNodeUncached(node, 'out');
    }
  }

  /**
   * A raw stage is a whole stage the author pinned, so it runs whether or not the output reads
   * it. Anything the two traversals missed is emitted here, left to right.
   */
  private emitOrphanRawStages(): void {
    const orphans = this.graph.nodes
      .filter((node) => node.type === 'rawStage' && !this.rawSlots.has(node.id))
      // Stage order first: where the layout happens to put a card must not reorder the stages.
      .sort((a, b) => (groupOf(a) ?? Infinity) - (groupOf(b) ?? Infinity) || a.x - b.x || a.id.localeCompare(b.id));
    if (orphans.length === 0) return;
    this.domain = 'rgb';
    this.memo = new Map();
    for (const node of orphans) {
      if (this.rawSlots.has(node.id)) continue;
      this.lowered.add(node.id);
      this.rawStageOperand(node.id);
    }
  }

  /**
   * How many times each node is read *in this pipeline*. The domain filter is load-bearing: the
   * colour and alpha halves of one source (a texture's two outputs, a raw stage's `out` and
   * `alpha`) are separate values living in separate hardware registers, and the two pipelines are
   * lowered one after the other. Counting an alpha read as a second use of the colour value made
   * the compiler spill a value that was only ever read once, which inserted a stage the file did
   * not have and turned a perfectly expressible stage into a "Special step".
   */
  private countConsumers(root: GraphEdge | null): Map<string, number> {
    const counts = new Map<string, number>();
    if (!root) return counts;
    const seen = new Set<string>();
    const stack = [root.from.node];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const edge of this.graph.edges) {
        if (edge.to.node !== id) continue;
        const from = this.nodes.get(edge.from.node);
        const to = this.nodes.get(edge.to.node);
        if (from && this.socketDomain(from, edge.from.socket) !== this.domain) continue;
        if (to && this.inputDomain(to, edge.to.socket) !== this.domain) continue;
        // A raw stage's ordering wires carry no value, so they are not a use of what they
        // point at; counting them would spill a result nobody actually reads twice.
        if (!this.isOrderingEdge(edge)) counts.set(edge.from.node, (counts.get(edge.from.node) ?? 0) + 1);
        stack.push(edge.from.node);
      }
    }
    return counts;
  }

  private isOrderingEdge(edge: GraphEdge): boolean {
    return this.nodes.get(edge.to.node)?.type === 'rawStage' && (edge.to.socket === 'prev' || edge.to.socket === 'prevAlpha');
  }

  /**
   * Resolves an input socket to an operand. An unwired socket reads the value typed into the node
   * (`inputValues`), else the socket's default. Both go through `literal`, so an inline 0.5 or 1 in
   * the alpha pipeline — which has no free HALF or ONE operand — becomes a konst selection exactly
   * as a wired "Value" node would.
   */
  private lowerInput(nodeId: string, socket: string): Operand {
    const edge = this.incoming(nodeId, socket);
    if (edge) return this.lowerEdgeValue(edge, nodeId, socket);
    // The pipeline's `allocateConstants` pass turns every non-free value into a konst read, so what
    // is still inline here is 0, ½ or 1; `freeInlineValue` only guards a direct call.
    return this.literal(freeInlineValue(inlineInputValue(this.nodes.get(nodeId)!, socket)));
  }

  private lowerEdgeValue(edge: GraphEdge, toNode: string, toSocket: string): Operand {
    const from = this.nodes.get(edge.from.node);
    if (!from) return this.literal(0);
    const sourceType = this.socketDomain(from, edge.from.socket);
    if (sourceType !== this.domain) {
      const to = this.nodes.get(toNode);
      const what = (type: Domain) => (type === 'rgb' ? 'a colour' : type === 'alpha' ? 'an alpha' : 'a texture coordinate');
      this.error(
        sourceType === 'uv'
          ? `"${this.typeTitle(from)}" makes a texture coordinate; wire it into a texture's UV input, not into "${this.typeTitle(to)}.${toSocket}".`
          : `"${this.typeTitle(from)}.${edge.from.socket}" is ${what(sourceType)} value, ` +
            `but "${this.typeTitle(to)}.${toSocket}" takes ${what(this.domain)} one.`,
        from.id,
        edge.id,
      );
      return this.literal(0);
    }
    return this.lowerNode(edge.from.node, toNode, edge.from.socket);
  }

  /** A source node's socket has a fixed type; a math node takes the type of the pipeline. */
  private socketDomain(node: GraphNode, socket: string): Domain {
    if (isPolymorphicNodeType(node.type)) return this.domain;
    // Break out's channels are one number each: grey in a colour input, an alpha in an alpha one.
    if (graphNodeSpec(node.type).outputs.find((output) => output.name === socket)?.adapts) return this.domain;
    if (node.type === 'rawStage') return socket === 'alpha' ? 'alpha' : 'rgb';
    return graphNodeSpec(node.type).outputs.find((output) => output.name === socket)?.type ?? this.domain;
  }

  /** The same question for an input socket: `rawStage.prevAlpha` is an alpha wire, `prev` is not. */
  private inputDomain(node: GraphNode, socket: string): Domain {
    if (isPolymorphicNodeType(node.type)) return this.domain;
    return graphNodeSpec(node.type).inputs.find((input) => input.name === socket)?.type ?? this.domain;
  }

  private lowerNode(nodeId: string, _consumerId: string, socket: string): Operand {
    const channelNode = this.nodes.get(nodeId);
    if (channelNode && (channelNode.type === 'breakOut' || channelNode.type === 'swizzle')) {
      // A read of a source, not a value a stage made: nothing to remember, and each socket differs.
      this.lowered.add(nodeId);
      return this.channelNodeOperand(channelNode, socket);
    }
    const cached = this.memo.get(nodeId);
    if (cached) {
      this.consumeMemo(nodeId);
      return cached;
    }
    if (this.inProgress.has(nodeId)) {
      this.error('This shader has a loop; a value cannot depend on itself.', nodeId);
      return this.literal(0);
    }
    const node = this.nodes.get(nodeId);
    if (!node) return this.literal(0);

    this.inProgress.add(nodeId);
    const operand = this.lowerNodeUncached(node, socket);
    this.inProgress.delete(nodeId);
    this.lowered.add(nodeId);
    this.emittedNodes.add(nodeId);

    const uses = this.consumers.get(nodeId) ?? 1;
    if (uses > 1) {
      // Remembered, not spilled. A value read twice is only in trouble once something overwrites
      // the register it lives in, and `emitMath` checks for exactly that before it does. Spilling
      // here instead used to add a copy stage even when both reads were operands of the very next
      // stage, which no file ever spells that way.
      operand.owner = nodeId;
      this.memo.set(nodeId, operand);
      this.remainingUses.set(nodeId, uses - 1);
    }
    return operand;
  }

  private consumeMemo(nodeId: string): void {
    const left = (this.remainingUses.get(nodeId) ?? 1) - 1;
    this.remainingUses.set(nodeId, left);
    if (left > 0) return;
    const operand = this.memo.get(nodeId);
    if (operand?.register !== null && operand?.register !== undefined && operand.register !== GX.Register.PREV) {
      if (this.registerOwner.get(operand.register) === nodeId) this.registerOwner.delete(operand.register);
    }
  }

  private lowerNodeUncached(node: GraphNode, socket: string): Operand {
    switch (node.type) {
      case 'value':
        return this.literal(node.value);
      case 'texture':
      case 'flipbook':
        return this.textureOperand(node.sampler, this.coordinateOf(node), socket === 'alpha' || this.domain === 'alpha', node.id);
      case 'animatedColor':
        return node.target.kind === 'konst'
          ? this.konstOperand({ slot: node.target.slot, colorSel: node.colorSel, alphaSel: node.alphaSel }, socket)
          : this.registerOperand(node.target.slot, node.id);
      case 'texCoord':
      case 'panner':
      case 'rotator':
      case 'uvAnimation':
        // `lowerEdgeValue` already refused the wire; there is nothing to lower.
        return this.literal(0);
      case 'vertexColor':
        return this.channelOperand(node.channel, node.id);
      case 'constant':
        return this.konstOperand(node, socket);
      case 'register':
        return this.registerOperand(node.slot, node.id);
      case 'storedValue':
        return this.storedValueOperand(node);
      case 'alphaAsColor':
        return this.alphaAsColorOperand(node);
      case 'indirectWarp':
        // Meaningful only as a texture node's `uv` input; on its own it carries no colour.
        this.warn('An indirect warp only does something when it feeds a texture\'s UV input.', node.id);
        return this.literal(0);
      case 'rawStage':
        return this.rawStageOperand(node.id);
      case 'multiply':
      case 'add':
      case 'subtract':
      case 'lerp':
      case 'compare':
      case 'scale':
        return this.mathOperand(node);
      case 'output':
      case 'comment':
        return this.literal(0);
      default: {
        // A type a node area registered with a `lower` hook. (Macros never get here: the pipeline's
        // `expandMacros` pass has already replaced them by their expansion.)
        const lower = nodeCore(node.type)?.lower;
        if (!lower) return this.literal(0);
        return lower(node as never, socket, this.lowerApi(node, socket)) as unknown as Operand;
      }
    }
  }

  /** What a registered node's `lower` hook may ask of the compiler, scoped to that node. */
  private lowerApi(node: GraphNode, socket: string): NodeLowerApi {
    const wrap = (operand: Operand) => operand as unknown as NodeOperand;
    const unwrap = (operand: NodeOperand) => operand as unknown as Operand;
    return {
      domain: this.domain === 'alpha' ? 'alpha' : 'rgb',
      socket,
      material: this.material,
      input: (name) => {
        // As for the maths steps: a sibling that emits stages would clobber the working slot.
        if (this.subtreeEmitsStages(node.id, name)) this.spillLivePrev();
        return wrap(this.lowerInput(node.id, name));
      },
      literal: (value) => wrap(this.literal(value)),
      konst: (slot, colorSel, alphaSel) => wrap(this.konstOperand({ slot, colorSel, alphaSel }, socket)),
      stage: (a, b, c, d, options: NodeStageOptions = {}) => {
        const operands = [a, b, c, d].map(unwrap);
        const inputs: [number, number, number, number] = [operands[0].input, operands[1].input, operands[2].input, operands[3].input];
        return wrap(this.emitMath(node, inputs, options.op ?? GX.TevOp.ADD, operands, options));
      },
      warn: (message) => this.warn(message, node.id),
      error: (message) => this.error(message, node.id),
    };
  }

  // ---------------------------------------------------------------------------------- operands

  private literal(value: number): Operand {
    if (this.domain === 'rgb') {
      const input = value === 1 ? GX.CC.ONE : value === 0.5 ? GX.CC.HALF : GX.CC.ZERO;
      return { input, bindings: {}, register: null };
    }
    // The alpha input set has no ONE or HALF, so those come from a konst selection.
    if (value === 1) return { input: GX.CA.KONST, bindings: { konstSel: GX.KonstAlphaSel.KASEL_1 }, register: null };
    if (value === 0.5) return { input: GX.CA.KONST, bindings: { konstSel: GX.KonstAlphaSel.KASEL_4_8 }, register: null };
    return { input: GX.CA.ZERO, bindings: {}, register: null };
  }

  private textureOperand(sampler: number, texCoord: number, alpha: boolean, nodeId: string): Operand {
    // A warning, not an error. Retail tracks really do ship materials whose stage samples a slot
    // the material has no layer for, and refusing to lower one would leave the author staring at a
    // wall of read-only cards for a file they cannot fix from here. `applyMaterial` is the backstop
    // that refuses a defect an *edit* introduced.
    const knownSampler = sampler >= 0 && sampler < this.material.samplers.length;
    const knownCoord = texCoord >= 0 && texCoord < this.texGenCount();
    if (!knownSampler) {
      this.warn(`This texture reads slot ${sampler + 1}, but the material only has ${this.material.samplers.length}.`, nodeId);
    }
    if (!knownCoord) {
      this.warn(`This texture uses coordinate ${texCoord + 1}, but the material only generates ${this.texGenCount()}.`, nodeId);
    }
    if (knownSampler) this.usage.samplers.push(sampler);
    if (knownCoord) this.usage.texCoords.push(texCoord);
    const bindings: Bindings = { texture: { texMap: sampler, texCoord }, texRead: alpha || this.domain === 'alpha' ? IDENTITY_A : IDENTITY_RGB };
    const warp = this.indirectBindingFor(nodeId);
    if (warp) bindings.indirect = warp;
    return { input: alpha ? GX.CA.TEXA : GX.CC.TEXC, bindings, register: null };
  }

  /** An `indirectWarp` on the way into a texture's UV input becomes that stage's indirect setup. */
  private indirectBindingFor(textureNodeId: string): IndirectBinding | undefined {
    const warp = this.chains.get(textureNodeId)?.warp;
    if (!warp) return undefined;
    this.lowered.add(warp.id);
    if (warp.type === 'distortion') {
      // The coordinate pass allocated its indirect stage and matrix. Without a compile context the
      // material's are kept, so the Distortion names the ones it was read from.
      if (!this.animation) {
        const map = resolveChain(this.graph, warp, (node, socket) => this.incoming(node, socket), 'mapUv');
        for (const entry of map.nodes) this.lowered.add(entry.id);
      }
      const fields = this.animation ? this.animation.indirectOf.get(warp.id) : distortionBindingFromTemplate(warp);
      if (!fields) return undefined;
      this.usage.indTexStages.push(fields.indTexStage);
      return { ...fields };
    }
    if (warp.indStage < 0 || warp.indStage >= this.material.indTexStages.length) {
      this.error(`This warp reads indirect stage ${warp.indStage + 1}, but the material only has ${this.material.indTexStages.length}.`, warp.id);
      return undefined;
    }
    this.usage.indTexStages.push(warp.indStage);
    return {
      indTexStage: warp.indStage,
      indTexFormat: warp.format,
      indTexBiasSel: warp.bias,
      indTexMatrix: warp.matrix,
      indTexWrapS: warp.wrapS,
      indTexWrapT: warp.wrapT,
      indTexAddPrev: warp.addPrevious,
    };
  }

  private channelOperand(channel: number, nodeId: string): Operand {
    // 0 and 1 are the material's own lighting channels and have to exist; the bump-alpha sources
    // and the constant-black one come from the rasteriser itself, so they always do.
    const lit = channel === GX.RasColorChannelID.COLOR0A0 || channel === GX.RasColorChannelID.COLOR1A1;
    if (!lit && channel !== GX.RasColorChannelID.ALPHA_BUMP && channel !== GX.RasColorChannelID.ALPHA_BUMP_N
      && channel !== GX.RasColorChannelID.COLOR_ZERO) {
      this.error('This vertex colour reads a channel the hardware does not have.', nodeId);
      return this.literal(0);
    }
    const known = lit && channel < Math.max(1, this.material.channels.length);
    if (lit && !known) {
      // Inherited, like an out-of-range texture slot above: say so, but still draw the material.
      this.warn(`This vertex colour reads channel ${channel + 1}, but the material only has ${this.material.channels.length}.`, nodeId);
    }
    if (known) this.usage.channels.push(channel);
    return {
      input: this.domain === 'rgb' ? GX.CC.RASC : GX.CA.RASA,
      bindings: { channel, rasRead: this.domain === 'rgb' ? IDENTITY_RGB : IDENTITY_A },
      register: null,
    };
  }

  private konstOperand(node: Pick<Extract<GraphNode, { type: 'constant' }>, 'slot' | 'colorSel' | 'alphaSel'>, socket: string): Operand {
    const slot = Math.max(0, Math.min(3, node.slot));
    const alpha = socket === 'alpha' || this.domain === 'alpha';
    const sel = alpha ? node.alphaSel ?? KONST_ALPHA_FOR_SLOT[slot] : node.colorSel ?? KONST_COLOR_FOR_SLOT[slot];
    // The eight hardware fractions are not one of the material's four konst colours.
    if (sel >= 0x0c) this.usage.konstColors.push(slot);
    return { input: alpha ? GX.CA.KONST : GX.CC.KONST, bindings: { konstSel: sel }, register: null };
  }

  private registerOperand(slot: number, nodeId: string): Operand {
    const clamped = Math.max(0, Math.min(2, slot));
    const register = (GX.Register.REG0 + clamped) as GX.Register;
    if (this.registerOwner.has(register)) {
      this.warn(`Register ${clamped + 1} is read here after an earlier stage overwrote it, so its starting colour is gone.`, nodeId);
    }
    this.usage.registers.push(clamped);
    return {
      input: this.domain === 'rgb' ? COLOR_REGISTER_INPUT[register] : ALPHA_REGISTER_INPUT[register],
      bindings: {},
      register,
    };
  }

  /** Reads back whatever the steps before this one left in a slot. */
  private storedValueOperand(node: Extract<GraphNode, { type: 'storedValue' }>): Operand {
    const register = node.slot === 'prev' ? GX.Register.PREV : registerOfSlot(node.slot);
    if (register !== GX.Register.PREV) this.usage.registers.push(register - GX.Register.REG0);
    return {
      input: this.domain === 'rgb' ? COLOR_REGISTER_INPUT[register] : ALPHA_REGISTER_INPUT[register],
      bindings: {},
      register,
    };
  }

  /**
   * An alpha source read into a colour input. The hardware names a *place* in a colour operand —
   * "the texture's alpha", "the working slot's alpha" — so this resolves the wired node directly
   * instead of lowering it in the alpha pipeline: there is nothing to compute, only a different
   * operand code for the same source. A step's result is not a place, which is why one has to be
   * stored in a slot first; the error says so.
   */
  private alphaAsColorOperand(node: GraphNode): Operand {
    if (this.domain !== 'rgb') {
      this.error('"Alpha as colour" produces a colour, so it cannot feed the material\'s alpha.', node.id);
      return this.literal(0);
    }
    const edge = this.incoming(node.id, 'alpha');
    const from = edge ? this.nodes.get(edge.from.node) : undefined;
    if (!edge || !from) {
      this.warn('"Alpha as colour" has nothing wired to it, so it reads zero.', node.id);
      return this.literal(0);
    }
    this.lowered.add(from.id);
    switch (from.type) {
      case 'texture':
      case 'flipbook': {
        const base = this.textureOperand(from.sampler, this.coordinateOf(from), false, from.id);
        return { ...base, input: GX.CC.TEXA, bindings: { ...base.bindings, texRead: IDENTITY_A } };
      }
      case 'animatedColor': {
        if (from.target.kind === 'konst') {
          const slot = Math.max(0, Math.min(3, from.target.slot));
          const sel = from.colorSel ?? ((GX.KonstColorSel.KCSEL_K0_A + slot) as GX.KonstColorSel);
          if (sel >= 0x0c) this.usage.konstColors.push(slot);
          return { input: GX.CC.KONST, bindings: { konstSel: sel }, register: null };
        }
        const register = registerOfSlot(from.target.slot);
        this.usage.registers.push(register - GX.Register.REG0);
        return { input: COLOR_REGISTER_ALPHA_INPUT[register], bindings: {}, register };
      }
      case 'vertexColor': {
        const base = this.channelOperand(from.channel, from.id);
        return { ...base, input: GX.CC.RASA, bindings: { ...base.bindings, rasRead: IDENTITY_A } };
      }
      case 'constant': {
        // K0..K3 read as a colour, all three channels taken from the register's alpha.
        const slot = Math.max(0, Math.min(3, from.slot));
        const sel = from.colorSel ?? ((GX.KonstColorSel.KCSEL_K0_A + slot) as GX.KonstColorSel);
        if (sel >= 0x0c) this.usage.konstColors.push(slot);
        return { input: GX.CC.KONST, bindings: { konstSel: sel }, register: null };
      }
      case 'register': {
        const register = registerOfSlot(from.slot);
        this.usage.registers.push(register - GX.Register.REG0);
        return { input: COLOR_REGISTER_ALPHA_INPUT[register], bindings: {}, register };
      }
      case 'storedValue': {
        const register = from.slot === 'prev' ? GX.Register.PREV : registerOfSlot(from.slot);
        if (register !== GX.Register.PREV) this.usage.registers.push(register - GX.Register.REG0);
        return { input: COLOR_REGISTER_ALPHA_INPUT[register], bindings: {}, register };
      }
      default:
        this.error(
          '"Alpha as colour" can read a texture, a flipbook, a vertex colour, a constant, an animated colour, a start colour or a stored value. '
          + 'To use a step\'s result, set that step to store into a slot and read the slot here.',
          node.id,
          edge.id,
        );
        return this.literal(0);
    }
  }

  /**
   * Break out channels and Swizzle: a source read through a swap table. The hardware can only pick
   * channels as it reads a texture or the vertex colour (or by naming one lane of a konst colour),
   * so the source has to be wired straight in; a step's result has no channels left to pick.
   */
  private channelNodeOperand(node: Extract<GraphNode, { type: 'breakOut' | 'swizzle' }>, socket: string): Operand {
    const edge = this.incoming(node.id, 'in');
    const from = edge ? this.nodes.get(edge.from.node) : undefined;
    const title = node.type === 'breakOut' ? 'Break out channels' : 'Swizzle';
    if (!edge || !from) {
      this.warn(`"${title}" has nothing wired into it, so it reads zero.`, node.id);
      return this.literal(0);
    }
    this.lowered.add(from.id);
    // What this socket asks for: one channel read as a number, or (Swizzle's colour) three.
    let rgb: [GraphChannel, GraphChannel, GraphChannel] | null = null;
    let channel: GraphChannel;
    if (node.type === 'swizzle') {
      if (socket === 'alpha') channel = node.alpha;
      else {
        rgb = node.channels;
        channel = node.channels[0];
      }
    } else {
      channel = (['r', 'g', 'b', 'a'] as const).includes(socket as GraphChannel) ? (socket as GraphChannel) : 'r';
    }
    const viaAlphaLane = this.domain === 'alpha' || channel === 'a' || (node.type === 'breakOut' && node.lane === 'alpha');
    const hardLanes = (): SwapLanes => (rgb ? [CHANNEL_INDEX[rgb[0]], CHANNEL_INDEX[rgb[1]], CHANNEL_INDEX[rgb[2]], undefined] as unknown as SwapLanes
      : viaAlphaLane ? laneAlpha(channel) : laneSplat(channel));

    switch (from.type) {
      case 'texture':
      case 'flipbook': {
        const base = this.textureOperand(from.sampler, this.coordinateOf(from), viaAlphaLane && !rgb, from.id);
        const { texRead: _plain, ...bindings } = base.bindings;
        const input = this.domain === 'alpha' ? GX.CA.TEXA : viaAlphaLane && !rgb ? GX.CC.TEXA : GX.CC.TEXC;
        return { input, bindings: { ...bindings, texSwap: hardLanes() }, register: null };
      }
      case 'vertexColor': {
        const base = this.channelOperand(from.channel, from.id);
        const { rasRead: _plain, ...bindings } = base.bindings;
        const input = this.domain === 'alpha' ? GX.CA.RASA : viaAlphaLane && !rgb ? GX.CC.RASA : GX.CC.RASC;
        return { input, bindings: { ...bindings, rasSwap: hardLanes() }, register: null };
      }
      case 'constant':
      case 'animatedColor': {
        if (from.type === 'animatedColor' && from.target.kind !== 'konst') break;
        const slot = Math.max(0, Math.min(3, from.type === 'constant' ? from.slot : from.target.slot));
        const colorSel = from.colorSel ?? KONST_COLOR_FOR_SLOT[slot];
        const alphaSel = from.alphaSel ?? KONST_ALPHA_FOR_SLOT[slot];
        // A konst colour's RGB can be read whole, or one lane splatted: nothing in between.
        const laneSel = (pick: GraphChannel): number => {
          const base = pick === 'a' ? alphaSel : colorSel;
          return base >= 0x0c && base <= 0x0f ? 0x10 + CHANNEL_INDEX[pick] * 4 + (base - 0x0c) : base;
        };
        let sel: number;
        if (rgb && this.domain === 'rgb') {
          if (rgb[0] === 'r' && rgb[1] === 'g' && rgb[2] === 'b') sel = colorSel;
          else if (rgb[0] === rgb[1] && rgb[1] === rgb[2]) sel = laneSel(rgb[0]);
          else {
            this.error('A Swizzle of a colour can keep its channels in order or repeat one of them, but not reorder them: the hardware reads a constant colour whole or one channel at a time.', node.id);
            return this.literal(0);
          }
        } else {
          sel = laneSel(channel);
        }
        if (sel >= 0x0c) this.usage.konstColors.push(slot);
        return { input: this.domain === 'rgb' ? GX.CC.KONST : GX.CA.KONST, bindings: { konstSel: sel }, register: null };
      }
      case 'value':
        return this.literal(freeInlineValue(from.value));
      case 'register':
      case 'storedValue': {
        if (channel !== 'a' || rgb) break;
        const register = from.type === 'register' ? registerOfSlot(from.slot) : from.slot === 'prev' ? GX.Register.PREV : registerOfSlot(from.slot);
        if (register !== GX.Register.PREV) this.usage.registers.push(register - GX.Register.REG0);
        return {
          input: this.domain === 'rgb' ? COLOR_REGISTER_ALPHA_INPUT[register] : ALPHA_REGISTER_INPUT[register],
          bindings: {},
          register,
        };
      }
      default:
        break;
    }
    this.error(
      `"${title}" needs a texture, a vertex colour or a constant wired straight into it: the hardware can only pick `
      + 'channels as it reads one of those, so the channels of a step\'s result cannot be picked apart.',
      node.id,
      edge.id,
    );
    return this.literal(0);
  }

  private rawStageOperand(nodeId: string): Operand {
    const node = this.nodes.get(nodeId) as Extract<GraphNode, { type: 'rawStage' }>;
    const stage = node.stage;

    // Order first: whatever runs before this stage in this pipeline has to be emitted before it.
    // That holds for both pipelines, so it happens even when the other one already placed the
    // stage: the alpha half of whatever precedes it still has to be lowered.
    const orderSocket = this.domain === 'rgb' ? 'prev' : 'prevAlpha';
    const before = this.incoming(nodeId, orderSocket);
    if (before) this.lowerEdgeValue(before, nodeId, orderSocket);

    const emitted = this.rawSlots.get(nodeId);
    if (emitted) return this.rawStageResult(stage);

    const half = (domain: Domain): HalfOp => ({
      inputs: domain === 'rgb'
        ? [stage.colorInA, stage.colorInB, stage.colorInC, stage.colorInD]
        : [stage.alphaInA, stage.alphaInB, stage.alphaInC, stage.alphaInD],
      op: domain === 'rgb' ? stage.colorOp : stage.alphaOp,
      bias: domain === 'rgb' ? stage.colorBias : stage.alphaBias,
      scale: domain === 'rgb' ? stage.colorScale : stage.alphaScale,
      clamp: domain === 'rgb' ? stage.colorClamp : stage.alphaClamp,
      regId: domain === 'rgb' ? stage.colorRegId : stage.alphaRegId,
      bindings: {},
      template: stage,
      group: groupOf(node),
      nodes: [nodeId],
    });
    if (stage.texMap !== GX.TexMapID.TEXMAP_NULL) {
      if (stage.texMap >= this.material.samplers.length) {
        // A pinned stage is copied out as it stands, so a slot the material has no layer for is
        // something to point at rather than something to refuse: retail tracks ship materials
        // like this and rewriting one unchanged has to keep working.
        this.warn(`This stage samples texture slot ${stage.texMap + 1}, but the material only has ${this.material.samplers.length}.`, nodeId);
      } else {
        this.usage.samplers.push(stage.texMap);
        this.usage.texCoords.push(stage.texCoordId);
      }
    }
    const writesPrev = stage.colorRegId === GX.Register.PREV || stage.alphaRegId === GX.Register.PREV;
    if (writesPrev) this.preserveLivePrev();
    const slot: Slot = { color: half('rgb'), alpha: half('alpha'), group: groupOf(node) };
    this.slots.push(slot);
    this.rawSlots.set(nodeId, slot);
    if (writesPrev) this.prevOperands = this.prevOperands.filter((operand) => operand.register !== GX.Register.PREV);
    return this.rawStageResult(stage);
  }

  private rawStageResult(stage: GxTevStageDoc): Operand {
    const register = this.domain === 'rgb' ? stage.colorRegId : stage.alphaRegId;
    const operand: Operand = {
      input: this.domain === 'rgb' ? COLOR_REGISTER_INPUT[register] : ALPHA_REGISTER_INPUT[register],
      bindings: {},
      register,
      produced: true,
    };
    if (register === GX.Register.PREV) this.prevOperands.push(operand);
    return operand;
  }

  // ------------------------------------------------------------------------------- math nodes

  private mathOperand(node: GraphNode): Operand {
    if (node.type === 'scale') return this.scaleOperand(node);

    const inputNames = graphNodeSpec(node.type).inputs.map((input) => input.name);
    const fused = node.type === 'add' || node.type === 'subtract' ? this.fusibleSecondOperand(node.id) : null;
    const refs = fused ? ['a'] : inputNames;

    const operands: Operand[] = [];
    for (const name of refs) {
      // A sibling that emits stages would clobber the previous-stage register, so move anything
      // living there into a real register before walking it.
      if (this.subtreeEmitsStages(node.id, name)) this.spillLivePrev();
      operands.push(this.lowerInput(node.id, name));
    }
    if (fused) {
      for (const name of fused.inputs) {
        if (this.subtreeEmitsStages(fused.node.id, name)) this.spillLivePrev();
        operands.push(this.lowerInput(fused.node.id, name));
      }
      this.lowered.add(fused.node.id);
      this.emittedNodes.add(fused.node.id);
    }

    let inputs: [number, number, number, number];
    let op: GX.TevOp = GX.TevOp.ADD;
    const zero = this.literal(0);
    if (fused) {
      const [d, ...rest] = operands;
      const [a, b, c] = fused.kind === 'lerp' ? rest : [zero, rest[0], rest[1]];
      inputs = [a.input, b.input, c.input, d.input];
      op = node.type === 'subtract' ? GX.TevOp.SUB : GX.TevOp.ADD;
      return this.emitMath(node, inputs, op, [a, b, c, d], { alsoNodes: [fused.node.id] });
    }

    switch (node.type) {
      case 'multiply': {
        const [a, b] = operands;
        inputs = [zero.input, a.input, b.input, zero.input];
        return this.emitMath(node, inputs, GX.TevOp.ADD, [zero, a, b, zero]);
      }
      case 'add':
      case 'subtract': {
        const [a, b] = operands;
        // out = d ± ((1 - c) * a + c * b) with c = 0 is just d ± a: no konst needed.
        inputs = [b.input, zero.input, zero.input, a.input];
        return this.emitMath(node, inputs, node.type === 'subtract' ? GX.TevOp.SUB : GX.TevOp.ADD, [b, zero, zero, a]);
      }
      case 'lerp': {
        const [a, b, t] = operands;
        inputs = [a.input, b.input, t.input, zero.input];
        return this.emitMath(node, inputs, GX.TevOp.ADD, [a, b, t, zero]);
      }
      case 'compare': {
        const [a, b, c, d] = operands;
        if (node.op < GX.TevOp.COMP_R8_GT) {
          this.error('A compare node needs one of the TEV comparison operations.', node.id);
          return this.literal(0);
        }
        inputs = [a.input, b.input, c.input, d.input];
        return this.emitMath(node, inputs, node.op, [a, b, c, d]);
      }
      default:
        return this.literal(0);
    }
  }

  /**
   * `d + lerp(a, b, c)` is one TEV stage, so an `add` or `subtract` whose second operand is a
   * `lerp` or `multiply` used nowhere else collapses into it.
   */
  private fusibleSecondOperand(nodeId: string): { node: GraphNode; kind: 'lerp' | 'multiply'; inputs: string[] } | null {
    const edge = this.incoming(nodeId, 'b');
    if (!edge) return null;
    const source = this.nodes.get(edge.from.node);
    if (!source) return null;
    if ((this.consumers.get(source.id) ?? 1) > 1) return null;
    // Two steps the decompiler drew from two different stages stay two stages: a lone multiply
    // that is a whole stage of its own, read by the next stage's add, is not that add's lerp.
    const own = groupOf(this.nodes.get(nodeId)!);
    const theirs = groupOf(source);
    if (own !== undefined && theirs !== undefined && own !== theirs) return null;
    if (source.type === 'lerp') return { node: source, kind: 'lerp', inputs: ['a', 'b', 't'] };
    if (source.type === 'multiply') return { node: source, kind: 'multiply', inputs: ['a', 'b'] };
    return null;
  }

  private scaleOperand(node: Extract<GraphNode, { type: 'scale' }>): Operand {
    const bias = node.bias === 0.5 ? GX.TevBias.ADDHALF : node.bias === -0.5 ? GX.TevBias.SUBHALF : GX.TevBias.ZERO;
    const scale = node.scale === 2 ? GX.TevScale.SCALE_2 : node.scale === 4 ? GX.TevScale.SCALE_4 : node.scale === 0.5 ? GX.TevScale.DIVIDE_2 : GX.TevScale.SCALE_1;

    const edge = this.incoming(node.id, 'x');
    const producer = edge ? this.nodes.get(edge.from.node) : null;
    const canFuse = producer !== null && producer !== undefined && nodeTypeEmitsStage(producer.type) && producer.type !== 'rawStage'
      && (this.consumers.get(producer.id) ?? 1) === 1;

    const operand = this.lowerInput(node.id, 'x');
    const half = this.lastHalf();
    if (canFuse && half && half.bias === GX.TevBias.ZERO && half.scale === GX.TevScale.SCALE_1 && half.op < GX.TevOp.COMP_R8_GT) {
      half.bias = bias;
      half.scale = scale;
      half.clamp = node.clamp;
      (half.nodes ??= []).push(node.id);
      if (node.stageTemplate) half.template = node.stageTemplate;
      if (groupOf(node) !== undefined) half.group = groupOf(node);
      if (node.outputRegister === undefined) return operand;
      // The scale folded into the step below it, so a slot named here is that step's slot, and
      // the value now has to be read back from there rather than from wherever it went before.
      half.regId = node.outputRegister === 'prev' ? GX.Register.PREV : registerOfSlot(node.outputRegister);
      const moved: Operand = {
        input: this.domain === 'rgb' ? COLOR_REGISTER_INPUT[half.regId] : ALPHA_REGISTER_INPUT[half.regId],
        bindings: {},
        register: half.regId,
        produced: true,
      };
      this.prevOperands = this.prevOperands.filter((entry) => entry !== operand);
      if (half.regId === GX.Register.PREV) this.prevOperands.push(moved);
      return moved;
    }
    // Nothing to fuse into (or it already has a bias): a pass-through stage carries the scale.
    const zero = this.literal(0);
    const result = this.emitMath(node, [zero.input, zero.input, zero.input, operand.input], GX.TevOp.ADD, [zero, zero, zero, operand]);
    const emitted = this.lastHalf();
    if (emitted) {
      emitted.bias = bias;
      emitted.scale = scale;
      emitted.clamp = node.clamp;
    }
    return result;
  }

  /**
   * The half `place` put down last *in this pipeline*, which is where a `scale` node folds its
   * bias and scale. Scanning the slot list backwards instead — which is what this used to do —
   * finds the last slot that has a half at all, and after the colour pipeline has already filled
   * both halves of a later stage (a raw stage, say) that is somebody else's op entirely.
   */
  private lastHalf(): HalfOp | undefined {
    return this.lastPlaced;
  }

  private emitMath(
    node: GraphNode,
    inputs: [number, number, number, number],
    op: GX.TevOp,
    operands: Operand[],
    extra: Omit<NodeStageOptions, 'op'> & { alsoNodes?: string[] } = {},
  ): Operand {
    const loads = this.materialiseClashes(node, inputs, operands);
    const bindings = this.mergeOperandBindings(operands, node.id);
    const template = node.stageTemplate;
    // An explicit choice wins over the stage the decompiler copied, which wins over "the working
    // slot". Honouring the request is what makes a hand-built graph that stores into C1 round trip.
    const requested = extra.outputRegister ?? (node as { outputRegister?: 'prev' | 0 | 1 | 2 }).outputRegister;
    const half: HalfOp = {
      inputs,
      op,
      bias: GX.TevBias.ZERO,
      scale: GX.TevScale.SCALE_1,
      clamp: template ? (this.domain === 'rgb' ? template.colorClamp : template.alphaClamp) : true,
      regId: requested !== undefined
        ? (requested === 'prev' ? GX.Register.PREV : registerOfSlot(requested))
        : template ? (this.domain === 'rgb' ? template.colorRegId : template.alphaRegId) : GX.Register.PREV,
      bindings,
      template,
      group: groupOf(node),
      nodes: [node.id, ...(extra.alsoNodes ?? [])],
    };
    if (op >= GX.TevOp.COMP_R8_GT) {
      half.bias = GX.TevBias.$HWB_COMPARE;
      half.scale = ((op - GX.TevOp.COMP_R8_GT) >>> 1) as GX.TevScale;
    } else {
      if (extra.bias !== undefined) half.bias = extra.bias;
      if (extra.scale !== undefined) half.scale = extra.scale;
    }
    if (extra.clamp !== undefined) half.clamp = extra.clamp;
    if (half.regId === GX.Register.PREV) this.preserveLivePrev();
    this.place(half);

    if (half.regId === GX.Register.PREV) {
      this.prevOperands = this.prevOperands.filter((operand) => operand.register !== GX.Register.PREV);
    }
    const result: Operand = {
      input: this.domain === 'rgb' ? COLOR_REGISTER_INPUT[half.regId] : ALPHA_REGISTER_INPUT[half.regId],
      bindings: {},
      register: half.regId,
      produced: true,
    };
    if (half.regId === GX.Register.PREV) this.prevOperands.push(result);
    // The slots a load borrowed are free again once the step that read them is down.
    for (const register of loads) if (this.registerOwner.get(register)?.startsWith('load:')) this.registerOwner.delete(register);
    return result;
  }

  /**
   * One stage reads one texture, one vertex colour, one constant and one shuffle of each. When a
   * step needs two — two different constants, say, which a value typed into each input easily asks
   * for, or ½ and 1 in the alpha pipeline, which both cost a constant there — the extra ones are
   * loaded into a stored slot by a stage of their own just before, and read from there. Returns
   * the slots it borrowed, released once the step is placed. A material the decompiler read never
   * has a clash (its stages were possible), so this never changes one.
   */
  private materialiseClashes(node: GraphNode, inputs: [number, number, number, number], operands: Operand[]): GX.Register[] {
    const borrowed: GX.Register[] = [];
    const merged: Bindings = {};
    const loaded = new Map<Operand, Operand>();
    operands.forEach((operand, index) => {
      if (!bindingConflict(merged, operand.bindings)) {
        mergeBindingsInto(merged, operand.bindings);
        return;
      }
      let moved = loaded.get(operand);
      if (!moved) {
        const register = this.allocateRegister(`load:${node.id}:${index}`);
        if (register === null) return; // mergeOperandBindings reports the clash
        borrowed.push(register);
        this.usage.registers.push(register - GX.Register.REG0);
        const zero = this.literal(0);
        this.place({
          inputs: [zero.input, zero.input, zero.input, operand.input],
          op: GX.TevOp.ADD,
          bias: GX.TevBias.ZERO,
          scale: GX.TevScale.SCALE_1,
          clamp: true,
          regId: register,
          bindings: operand.bindings,
          nodes: [node.id],
        });
        moved = { input: this.domain === 'rgb' ? COLOR_REGISTER_INPUT[register] : ALPHA_REGISTER_INPUT[register], bindings: {}, register, produced: true };
        loaded.set(operand, moved);
      }
      operands[index] = moved;
      inputs[index] = moved.input;
    });
    return borrowed;
  }

  /**
   * Puts a half-op on a stage: onto the slot with the same group when the decompiler paired them,
   * onto the first slot whose other half is free and compatible, or onto a new stage.
   */
  private place(half: HalfOp): void {
    const key = this.domain === 'rgb' ? 'color' : 'alpha';
    const other = this.domain === 'rgb' ? 'alpha' : 'color';
    this.lastPlaced = half;
    if (half.group !== undefined) {
      const index = this.slots.findIndex((candidate) => candidate.group === half.group && candidate[key] === undefined);
      if (index >= 0 && bindingsCompatible(half.bindings, this.slots[index][other]?.bindings)) {
        this.slots[index][key] = half;
        this.cursor = index + 1;
        return;
      }
    }
    // A grouped half with no stage of its own yet belongs where its group says, not at the end:
    // a step whose result nothing reads is lowered after the walk from the output, and appending
    // it would run it after the stage that produced the final colour instead of before it.
    if (half.group !== undefined && this.slots.every((slot) => slot.group !== undefined)) {
      const at = this.slots.findIndex((slot) => slot.group! > half.group!);
      const index = at < 0 ? this.slots.length : at;
      this.slots.splice(index, 0, { [key]: half, group: half.group } as Slot);
      this.cursor = index + 1;
      return;
    }
    // Otherwise ride along on the first stage from here on whose other half is free and whose
    // bindings agree. Searching forward only is what keeps this pipeline's ops in order.
    for (let index = this.cursor; index < this.slots.length; index++) {
      const slot = this.slots[index];
      if (slot[key] !== undefined) continue;
      if (slot.group !== undefined && half.group !== undefined) continue;
      if (!bindingsCompatible(half.bindings, slot[other]?.bindings)) continue;
      slot[key] = half;
      this.cursor = index + 1;
      return;
    }
    this.slots.push({ [key]: half, group: half.group } as Slot);
    this.cursor = this.slots.length;
  }

  /**
   * Does walking this input emit stages, i.e. would it overwrite the previous-stage register?
   *
   * "Already emitted" has to include the nodes fused into a parent stage, not just the memoised
   * ones: a lerp folded into its `add` never goes through `lowerNode`, so treating it as still
   * pending made the compiler spill a value that nothing was about to overwrite.
   */
  private subtreeEmitsStages(nodeId: string, socket: string): boolean {
    const edge = this.incoming(nodeId, socket);
    if (!edge) return false;
    const seen = new Set<string>();
    const stack = [edge.from.node];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const node = this.nodes.get(id);
      if (node && nodeTypeEmitsStage(node.type) && !this.emittedNodes.has(id) && !this.rawSlots.has(id)
        && this.nodeWritesPrev(node)) return true;
      for (const inbound of this.graph.edges) if (inbound.to.node === id) stack.push(inbound.from.node);
    }
    return false;
  }

  /**
   * Does this step leave its result in the working slot? A step told to store into C0..C2 — which
   * is what a file's own stage usually says — leaves the working slot alone, so nothing that runs
   * before it has to be moved out of the way.
   */
  private nodeWritesPrev(node: GraphNode): boolean {
    const requested = (node as { outputRegister?: 'prev' | 0 | 1 | 2 }).outputRegister;
    if (requested !== undefined) return requested === 'prev';
    const stage = node.type === 'rawStage' ? node.stage : node.stageTemplate;
    if (!stage) return true;
    return (this.domain === 'rgb' ? stage.colorRegId : stage.alphaRegId) === GX.Register.PREV;
  }

  /**
   * Called before a stage that writes the previous-stage register. Anything living there that a
   * later node still has a use for is copied into C0..C2 first; the copy stage does not touch
   * PREV, so the stage about to be emitted can still read it as an operand of its own.
   */
  private preserveLivePrev(): void {
    for (const operand of [...this.prevOperands]) {
      if (operand.register !== GX.Register.PREV) continue;
      const owner = operand.owner;
      if (owner === undefined || (this.remainingUses.get(owner) ?? 0) <= 0) continue;
      this.spill(operand, owner, true);
    }
  }

  /** Everything in PREV, needed or not: the pending operands of a half-lowered op are in there. */
  private spillLivePrev(): void {
    for (const operand of [...this.prevOperands]) {
      if (operand.register !== GX.Register.PREV) continue;
      this.spill(operand, operand.owner, true);
    }
    this.prevOperands = [];
  }

  /** Copies a value out of the previous-stage register into one of C0..C2 with a pass-through. */
  private spill(operand: Operand, ownerId: string | undefined, mutate = false): Operand {
    const register = this.allocateRegister(ownerId);
    if (register === null) {
      this.error(
        'This shader needs more than the three temporary colour registers the hardware has; split the material or reuse a texture.',
        ownerId,
      );
      return operand;
    }
    const zero = this.literal(0);
    const half: HalfOp = {
      inputs: [zero.input, zero.input, zero.input, operand.input],
      op: GX.TevOp.ADD,
      bias: GX.TevBias.ZERO,
      scale: GX.TevScale.SCALE_1,
      clamp: true,
      regId: register,
      bindings: {},
      // Keeping a value alive is a cost of the node that made it.
      nodes: ownerId !== undefined && this.nodes.has(ownerId) ? [ownerId] : undefined,
    };
    this.place(half);
    const moved: Operand = {
      input: this.domain === 'rgb' ? COLOR_REGISTER_INPUT[register] : ALPHA_REGISTER_INPUT[register],
      bindings: {},
      register,
      produced: true,
    };
    this.usage.registers.push(register - GX.Register.REG0);
    if (mutate) {
      operand.input = moved.input;
      operand.register = moved.register;
      operand.produced = true;
      return operand;
    }
    return moved;
  }

  private allocateRegister(ownerId: string | undefined): GX.Register | null {
    for (const register of [GX.Register.REG0, GX.Register.REG1, GX.Register.REG2]) {
      if (this.registerOwner.has(register)) continue;
      if (this.reservedRegisters.has(register)) continue;
      this.registerOwner.set(register, ownerId ?? `spill:${register}`);
      return register;
    }
    // Every register is reserved by a `register` node; take one anyway rather than fail outright.
    for (const register of [GX.Register.REG0, GX.Register.REG1, GX.Register.REG2]) {
      if (this.registerOwner.has(register)) continue;
      this.registerOwner.set(register, ownerId ?? `spill:${register}`);
      this.warn('A temporary value had to reuse a register whose starting colour the shader reads.', ownerId);
      return register;
    }
    return null;
  }

  private mergeOperandBindings(operands: readonly Operand[], nodeId: string): Bindings {
    const merged: Bindings = {};
    if (!swapAgrees(operands.map((operand) => operand.bindings), 'texSwap', 'texRead')
      || !swapAgrees(operands.map((operand) => operand.bindings), 'rasSwap', 'rasRead')) {
      this.error('One step can only read the channels of a texture (or of the vertex colour) one way.', nodeId);
    }
    for (const operand of operands) {
      for (const key of ['texSwap', 'rasSwap', 'texRead', 'rasRead'] as const) {
        const lanes = mergeSwapLanes(merged[key], operand.bindings[key]);
        if (lanes) merged[key] = lanes;
      }
      for (const key of ['texture', 'channel', 'konstSel', 'indirect'] as const) {
        const value = operand.bindings[key];
        if (value === undefined) continue;
        const existing = merged[key];
        if (existing === undefined) {
          (merged as Record<string, unknown>)[key] = value;
        } else if (JSON.stringify(existing) !== JSON.stringify(value)) {
          this.error(
            key === 'texture'
              ? 'One TEV stage can only sample one texture; copy one of them into a register in an earlier stage.'
              : key === 'channel'
                ? 'One TEV stage can only read one vertex-colour channel.'
                : key === 'konstSel'
                  ? 'One TEV stage can only use one constant colour.'
                  : 'One TEV stage can only use one indirect warp.',
            nodeId,
          );
        }
      }
    }
    return merged;
  }

  /**
   * When every stage carries a group — which is what the decompiler produces — the groups are the
   * original stage order, so restoring it puts a stage whose colour or alpha half is unreachable
   * from the output back where it belongs.
   */
  private orderSlotsByGroup(): void {
    if (this.slots.length === 0) return;
    const groups = this.slots.map((slot) => slot.group);
    if (groups.some((group) => group === undefined)) return;
    if (new Set(groups).size !== groups.length) return;
    const sorted = [...this.slots].sort((a, b) => a.group! - b.group!);
    this.slots.length = 0;
    this.slots.push(...sorted);
  }
}

/** `0 | 1 | 2` -> `REG0 | REG1 | REG2`, clamped. */
function registerOfSlot(slot: number): GX.Register {
  return (GX.Register.REG0 + Math.max(0, Math.min(2, slot))) as GX.Register;
}

/**
 * Which original TEV stage a node belongs to, by the id convention the decompiler uses (`s3c`,
 * `s3a`, `s3r`). It is how the colour and alpha halves of one stage find each other again after
 * being compiled through two separate trees. Nodes the editor creates have their own ids and no
 * group, which is right: there is no original stage to line up with.
 */
function groupOf(node: GraphNode): number | undefined {
  const match = /^s(\d+)[a-z]+$/.exec(node.id);
  return match ? Number(match[1]) : undefined;
}

/**
 * Which pipeline a decompiled cluster node belongs to, by the same id convention: `s3cs` is the
 * colour half of stage 3, `s3al` the alpha half. Null for a node the author made, which has no
 * half to belong to until a wire gives it one.
 */
function clusterDomain(node: GraphNode): Domain | null {
  const match = /^s\d+([ca])[a-z]*$/.exec(node.id);
  return match ? (match[1] === 'c' ? 'rgb' : 'alpha') : null;
}

function bindingsCompatible(a: Bindings, b: Bindings | undefined): boolean {
  if (!b) return true;
  if (!swapAgrees([a, b], 'texSwap', 'texRead') || !swapAgrees([a, b], 'rasSwap', 'rasRead')) return false;
  for (const key of ['texture', 'channel', 'indirect'] as const) {
    const left = a[key];
    const right = b[key];
    if (left === undefined || right === undefined) continue;
    if (JSON.stringify(left) !== JSON.stringify(right)) return false;
  }
  return true;
}

function assembleStage(slot: Slot): GxTevStageDoc {
  const base = slot.color?.template ?? slot.alpha?.template ?? createPassThroughStage();
  const stage: GxTevStageDoc = { ...base };

  if (slot.color) {
    const half = slot.color;
    stage.colorInA = half.inputs[0];
    stage.colorInB = half.inputs[1];
    stage.colorInC = half.inputs[2];
    stage.colorInD = half.inputs[3];
    stage.colorOp = half.op;
    stage.colorBias = half.bias;
    stage.colorScale = half.scale;
    stage.colorClamp = half.clamp;
    stage.colorRegId = half.regId;
  } else {
    stage.colorInA = GX.CC.ZERO;
    stage.colorInB = GX.CC.ZERO;
    stage.colorInC = GX.CC.ZERO;
    stage.colorInD = GX.CC.CPREV;
    stage.colorOp = GX.TevOp.ADD;
    stage.colorBias = GX.TevBias.ZERO;
    stage.colorScale = GX.TevScale.SCALE_1;
    stage.colorClamp = true;
    stage.colorRegId = GX.Register.PREV;
  }

  if (slot.alpha) {
    const half = slot.alpha;
    stage.alphaInA = half.inputs[0];
    stage.alphaInB = half.inputs[1];
    stage.alphaInC = half.inputs[2];
    stage.alphaInD = half.inputs[3];
    stage.alphaOp = half.op;
    stage.alphaBias = half.bias;
    stage.alphaScale = half.scale;
    stage.alphaClamp = half.clamp;
    stage.alphaRegId = half.regId;
  } else {
    stage.alphaInA = GX.CA.ZERO;
    stage.alphaInB = GX.CA.ZERO;
    stage.alphaInC = GX.CA.ZERO;
    stage.alphaInD = GX.CA.APREV;
    stage.alphaOp = GX.TevOp.ADD;
    stage.alphaBias = GX.TevBias.ZERO;
    stage.alphaScale = GX.TevScale.SCALE_1;
    stage.alphaClamp = true;
    stage.alphaRegId = GX.Register.PREV;
  }

  const texture = slot.color?.bindings.texture ?? slot.alpha?.bindings.texture;
  if (texture) {
    stage.texMap = texture.texMap;
    stage.texCoordId = texture.texCoord;
  }
  const channel = slot.color?.bindings.channel ?? slot.alpha?.bindings.channel;
  if (channel !== undefined) stage.channelId = channel;
  if (slot.color?.bindings.konstSel !== undefined) stage.konstColorSel = slot.color.bindings.konstSel;
  if (slot.alpha?.bindings.konstSel !== undefined) stage.konstAlphaSel = slot.alpha.bindings.konstSel;

  const indirect = slot.color?.bindings.indirect ?? slot.alpha?.bindings.indirect;
  if (indirect) Object.assign(stage, indirect);
  return stage;
}
