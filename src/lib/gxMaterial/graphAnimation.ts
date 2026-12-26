// Texture coordinates and material animation: the half of a shader graph that never reaches a TEV
// stage.
//
// A chain of coordinate nodes wired into a texture's `uv` input (Texture coordinate -> Panner ->
// Rotator -> UV animation -> ... -> Texture) says where the texture's coordinates come from and how
// they move. The hardware spells that as three index-coupled things: texture-coordinate generator
// `i` (`texGens[i]`), texture matrix `i` (the layer-`i` static SRT `texSrts[i]` plus the layer-`i`
// map mode `samplers[i].mapMode`), and SRT0 slot `i`, which overrides the static SRT while the
// animation plays. A stage that samples the texture binds `texCoordId = i`. So lowering a chain is
// choosing an `i` and writing those four things; two textures fed by identical chains share one.
//
// A Flipbook writes a PAT0 entry for its layer, and an Animated colour a CLR0 entry for its konst
// or start colour. Everything the graph does not own — generators only an indirect stage or a
// verbatim stage reads, or that nothing reads; SRT0 entries on indirect matrices; CLR0 on lighting
// colours; PAT0 on a layer no texture node samples — is kept exactly as it was.
//
// Exactness works the way `stageTemplate` does for TEV stages. The decompiler stores the original
// encoding on the chain (`encodingTemplate`) together with a signature of the parameters it derived
// from it. While the chain's parameters still produce that signature, the original bytes are
// re-emitted verbatim — which is what lets a retail scroll whose tangents are a hair off a constant
// speed read as a Panner and still come back unchanged. Any edit regenerates the encoding from the
// parameters, keeping the fields the graph has no opinion about (reference camera / light, the SRT0
// file, its matrix convention) from the template.
//
// Only imports the contract and the GX enums, so the editor can use the helpers below without the
// TEV compiler.

import * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import { graphNodeSpec } from './nodes';
import type { GraphDistortionNode, GraphFlipbookSheetNode, GraphWaveNode } from './nodes/texture';
import { bakeColorWaveFrames, bakeWaveTrack, waveLoopAxis, WAVE_FRAMES_PER_SECOND, type WaveParams } from './graphWave';
import {
  distortionIndStage,
  distortionMatrix,
  distortionStageFields,
  readDistortionStage,
  type DistortionStageFields,
} from './graphDistortion';
import type {
  CompiledMaterialPatch,
  GxIndMatrixDoc,
  GxIndTexStageDoc,
  GraphAnimatedColorNode,
  GraphCompileContext,
  GraphEdge,
  GraphFlipbookNode,
  GraphNode,
  GraphTexCoordNode,
  GraphTexCoordSource,
  GxAnimKey,
  GxAnimTimebase,
  GxColor,
  GxColorAnimDoc,
  GxFloatTrackDoc,
  GxMapMode,
  GxMaterialAnimDoc,
  GxMaterialDoc,
  GxPatternAnimDoc,
  GxSamplerDoc,
  GxTexGenDoc,
  GxTexSrtAnimDoc,
  GxTexSrtDoc,
  GxTevStageDoc,
  ShaderGraph,
} from './types';

/** Texture-coordinate generators, texture matrices and layers the hardware has. */
const MAX_COORDINATES = 8;
/** SRT0 / PAT0 / CLR0 store their length as a u16. */
export const MAX_ANIMATION_FRAMES = 0xffff;
/**
 * How far a scroll's or a spin's speed may move, relative, when the compiler rounds it so the loop
 * is seamless. Within it the compiler just picks the length; beyond it, it says so.
 */
export const LOOP_SPEED_TOLERANCE = 0.001;
/**
 * When the loop length is not the compiler's to choose (an object archive's existing files, a
 * `loopFrames`, a UV animation's length) and making the loop seamless would change a speed by
 * more than this, the speed is kept and the loop jumps instead: a scroll four times too fast is
 * worse than a seam.
 */
export const LOOP_SPEED_LIMIT = 0.1;
/**
 * How far a key's tangent may be from the true slope for a two-key (or collinear multi-key) track
 * to still read as a constant speed. Measured on the RetroRewind6 corpus: retail scrolls cluster at
 * an exact tangent (1952), within 5% (256), within 20% (87) and within 35% (35: `0 -> 1` over 719
 * frames with tangent 0.001 against a slope of 0.00139); then a gap until tangent-0 eases (442, the
 * item box's ease in and out). At 50% the curve strays at most 4.8% of a tile from a straight line,
 * so half the slope is the boundary: a scroll that pulses slightly is still a scroll.
 */
export const PANNER_TANGENT_TOLERANCE = 0.5;

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

/** JSON with sorted keys, so two objects that say the same thing give the same string. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return entry;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(entry as Record<string, unknown>).sort()) sorted[key] = (entry as Record<string, unknown>)[key];
    return sorted;
  });
}

/** Deep equality that ignores key order and treats a missing key and an `undefined` one alike. */
export function sameData(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b);
}

function clone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

const META_KEYS = new Set(['id', 'x', 'y', 'label', 'encodingTemplate', 'stageTemplate', 'unusedResult', 'inputValues']);

/** A node's parameters: everything but its identity, position and templates. */
function nodeParams(node: GraphNode): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) if (!META_KEYS.has(key)) out[key] = value;
  return out;
}

export function createIdentityTexSrt(): GxTexSrtDoc {
  return { scaleS: 1, scaleT: 1, rotation: 0, translateS: 0, translateT: 0, refCamera: -1, refLight: -1 };
}

export function isIdentityTexSrt(srt: GxTexSrtDoc): boolean {
  return srt.scaleS === 1 && srt.scaleT === 1 && srt.rotation === 0 && srt.translateS === 0 && srt.translateT === 0
    && srt.refCamera === -1 && srt.refLight === -1;
}

export function createEmptyAnimDoc(): GxMaterialAnimDoc {
  return { texSrt: Array.from({ length: 11 }, () => null), pattern: Array.from({ length: 8 }, () => null), color: Array.from({ length: 11 }, () => null) };
}

/** `slot[index] = value` without growing the array just to store a null. */
function setSlot<T>(slots: (T | null)[], index: number, value: T | null): void {
  if (value === null && index >= slots.length) return;
  while (slots.length < index) slots.push(null);
  slots[index] = value;
}

// ---------------------------------------------------------------------------------------------
// Where a coordinate comes from
// ---------------------------------------------------------------------------------------------

/** The matrix NW4R (and the decoder) derive for a generator from its layer's map mode. */
export function texGenMatrixFor(mapMode: GxMapMode, index: number): GX.TexGenMatrix {
  if (mapMode === 'projection') return GX.TexGenMatrix.PNMTX0;
  if (mapMode === 'envCamera' || mapMode === 'envLight') return (GX.TexGenMatrix.TEXMTX0 + index * 3) as GX.TexGenMatrix;
  return GX.TexGenMatrix.IDENTITY;
}

/** Every retail generator `i` multiplies by post-matrix `i`. */
export function postMatrixFor(index: number): GX.PostTexGenMatrix {
  return (GX.PostTexGenMatrix.PTTEXMTX0 + index * 3) as GX.PostTexGenMatrix;
}

export function sourceMapMode(source: GraphTexCoordSource): GxMapMode {
  switch (source.kind) {
    case 'uvSet': return 'texcoord';
    case 'reflection': return 'envCamera';
    case 'lightReflection': return 'envLight';
    case 'specular': return 'envSpec';
    case 'projection': return 'projection';
    case 'raw': return source.mapMode;
  }
}

/** The generator a source means, at generator index `index`. */
export function sourceTexGen(source: GraphTexCoordSource, index: number): GxTexGenDoc {
  const post = postMatrixFor(index);
  const mapMode = sourceMapMode(source);
  const matrix = texGenMatrixFor(mapMode, index);
  switch (source.kind) {
    case 'uvSet': {
      const set = Math.max(0, Math.min(7, Math.round(source.set)));
      return { type: GX.TexGenType.MTX2x4, source: (GX.TexGenSrc.TEX0 + set) as GX.TexGenSrc, matrix, normalize: false, postMatrix: post };
    }
    case 'reflection':
    case 'lightReflection':
    case 'specular':
      return { type: GX.TexGenType.MTX3x4, source: GX.TexGenSrc.NRM, matrix, normalize: true, postMatrix: post };
    case 'projection':
      return { type: GX.TexGenType.MTX3x4, source: GX.TexGenSrc.POS, matrix, normalize: false, postMatrix: post };
    case 'raw':
      return { ...source.texGen, matrix, postMatrix: post };
  }
}

/** The reference camera / light a fresh coordinate of this kind names. */
function sourceReferences(source: GraphTexCoordSource): { refCamera: number; refLight: number } {
  return { refCamera: -1, refLight: source.kind === 'lightReflection' || source.kind === 'specular' ? 0 : -1 };
}

/**
 * Names a generator in the node's words, or `raw` when no friendly kind says exactly the same
 * thing. Matrix and post-matrix are not looked at: both follow from the index and the map mode.
 */
export function classifyTexGen(texGen: GxTexGenDoc, mapMode: GxMapMode): GraphTexCoordSource {
  const set = texGen.source - GX.TexGenSrc.TEX0;
  if (mapMode === 'texcoord' && texGen.type === GX.TexGenType.MTX2x4 && set >= 0 && set <= 7 && !texGen.normalize) {
    return { kind: 'uvSet', set };
  }
  const normalMap = texGen.type === GX.TexGenType.MTX3x4 && texGen.source === GX.TexGenSrc.NRM && texGen.normalize;
  if (mapMode === 'envCamera' && normalMap) return { kind: 'reflection' };
  if (mapMode === 'envLight' && normalMap) return { kind: 'lightReflection' };
  if (mapMode === 'envSpec' && normalMap) return { kind: 'specular' };
  if (mapMode === 'projection' && texGen.type === GX.TexGenType.MTX3x4 && texGen.source === GX.TexGenSrc.POS && !texGen.normalize) {
    return { kind: 'projection' };
  }
  return { kind: 'raw', texGen: { ...texGen }, mapMode };
}

// ---------------------------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------------------------

/** The original encoding of one coordinate, as the decompiler found it. Private to the library. */
export interface CoordinateTemplate {
  /** `chainSignature` of the chain the decompiler built for it. */
  sig: string;
  /** Generator index (= texture matrix, = SRT0 slot). */
  index: number;
  /** The stage named a generator the material does not have; there is nothing to write. */
  absent?: boolean;
  texGen?: GxTexGenDoc;
  /** Null when the index has no layer, so no static SRT or map mode. */
  texSrt?: GxTexSrtDoc | null;
  mapMode?: GxMapMode | null;
  entry?: GxTexSrtAnimDoc | null;
  /** `GraphTexCoordSource.kind` the template's references belong to. */
  sourceKind?: GraphTexCoordSource['kind'];
  /** The Texture coordinate parameters the decompiler derived, to tell which ones were edited. */
  params?: Pick<GraphTexCoordNode, 'tilingU' | 'tilingV' | 'offsetU' | 'offsetV' | 'rotation'>;
}

export interface PatternTemplate {
  sig: string;
  entry: GxPatternAnimDoc;
  /** The layer's own texture and palette, which need not be the first frame's. */
  texture: string;
  palette: string;
}

export interface ColorTemplate {
  sig: string;
  entry: GxColorAnimDoc;
}

/**
 * A Distortion's original indirect setup: the indirect stage and matrix it was read from, exactly.
 * While the node's push still reads the same (`distortionSignature`) the matrix is re-emitted
 * verbatim, and while its map still reads the same layer through the same generator so is the
 * indirect stage.
 */
export interface IndirectTemplate {
  sig: string;
  indStage: number;
  stageDoc: GxIndTexStageDoc;
  matrixSlot: number;
  matrix: GxIndMatrixDoc;
}

export interface EncodingTemplate {
  coord?: CoordinateTemplate;
  pattern?: PatternTemplate;
  color?: ColorTemplate;
  indirect?: IndirectTemplate;
}

export function readTemplate(node: GraphNode | undefined): EncodingTemplate {
  const raw = (node as { encodingTemplate?: unknown } | undefined)?.encodingTemplate;
  if (!raw || typeof raw !== 'object') return {};
  const template = raw as EncodingTemplate;
  const out: EncodingTemplate = {};
  if (template.coord && typeof template.coord.sig === 'string' && Number.isInteger(template.coord.index)) out.coord = template.coord;
  if (template.pattern && typeof template.pattern.sig === 'string' && template.pattern.entry) out.pattern = template.pattern;
  if (template.color && typeof template.color.sig === 'string' && template.color.entry) out.color = template.color;
  if (template.indirect && typeof template.indirect.sig === 'string' && template.indirect.stageDoc && template.indirect.matrix) out.indirect = template.indirect;
  return out;
}

/** What a Distortion's indirect matrix is made from: its push. */
export function distortionSignature(node: GraphDistortionNode): string {
  return stableStringify({ strengthU: node.strengthU, strengthV: node.strengthV, angle: node.angle });
}

export function patternSignature(node: GraphFlipbookNode): string {
  return stableStringify({ sampler: node.sampler, duration: node.duration, loop: node.loop, frames: node.frames });
}

export function colorSignature(node: GraphAnimatedColorNode): string {
  return stableStringify({
    target: node.target, duration: node.duration, loop: node.loop, keys: node.keys,
    animateRgb: node.animateRgb, animateAlpha: node.animateAlpha, wave: node.wave,
  });
}

// ---------------------------------------------------------------------------------------------
// Coordinate chains
// ---------------------------------------------------------------------------------------------

export const COORDINATE_NODE_TYPES: ReadonlySet<GraphNode['type']> = new Set(['texCoord', 'panner', 'rotator', 'uvAnimation', 'flipbookSheet']);

/** What bends a texture's coordinates at the stage that samples it: an indirect warp or a Distortion. */
export type CoordinateWarp = Extract<GraphNode, { type: 'indirectWarp' }> | GraphDistortionNode;

export interface CoordinateChain {
  /** The texture or flipbook whose `uv` input the chain feeds (or a Distortion, for its map's `mapUv`). */
  consumer: GraphNode & { sampler: number; texCoord: number };
  /**
   * Coordinate nodes from the base to the consumer, the base included when there is one. A Wave
   * wired into a Panner's or Rotator's `time` sits just before that node, so the chain's signature
   * (and so its template) covers it.
   */
  nodes: GraphNode[];
  base: GraphTexCoordNode | null;
  /** The indirect warp or Distortion on the way, if any; it changes the stage, not the coordinate. */
  warp: CoordinateWarp | null;
  /** Problems with the wiring, for the compiler to report. */
  problems: Array<{ message: string; nodeId?: string; edgeId?: string }>;
  /** Where the template lives: the base, or the consumer itself when there is none. */
  holder: GraphNode;
  sig: string;
  template: CoordinateTemplate | null;
  /** The template still describes this chain: re-emit it verbatim. */
  exact: boolean;
}

export function isCoordinateConsumer(node: GraphNode | undefined): node is GraphNode & { sampler: number; texCoord: number } {
  return node?.type === 'texture' || node?.type === 'flipbook';
}

/**
 * The signature the template is checked against: every parameter of every node in the chain, in
 * order, plus the consumer's UV set when the chain has no Texture coordinate node to say it.
 */
export function chainSignature(nodes: readonly GraphNode[], consumer: GraphNode & { texCoord: number }): string {
  const parts: unknown[] = nodes.map(nodeParams);
  if (nodes[0]?.type !== 'texCoord') parts.unshift({ uvSet: consumer.texCoord });
  return stableStringify(parts);
}

/**
 * Walks a consumer's `uv` input (`socket`: a Distortion's map reads `mapUv`) back to where the
 * coordinate starts.
 */
export function resolveChain(
  graph: ShaderGraph,
  consumer: GraphNode & { sampler: number; texCoord: number },
  incoming: (node: string, socket: string) => GraphEdge | null,
  socket = 'uv',
): CoordinateChain {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const problems: CoordinateChain['problems'] = [];
  const reversed: GraphNode[] = [];
  let base: GraphTexCoordNode | null = null;
  let warp: CoordinateChain['warp'] = null;
  const seen = new Set<string>([consumer.id]);
  let edge = incoming(consumer.id, socket);
  while (edge) {
    const from = byId.get(edge.from.node);
    if (!from) break;
    if (seen.has(from.id)) {
      problems.push({ message: 'This texture coordinate loops back on itself.', nodeId: from.id, edgeId: edge.id });
      break;
    }
    seen.add(from.id);
    if (from.type === 'indirectWarp' || from.type === 'distortion') {
      if (warp) problems.push({ message: 'Only one distortion can bend a texture\'s coordinates.', nodeId: from.id, edgeId: edge.id });
      else if (socket !== 'uv') problems.push({ message: 'A distortion map cannot itself be distorted.', nodeId: from.id, edgeId: edge.id });
      else warp = from;
      edge = incoming(from.id, 'uv');
      continue;
    }
    if (!COORDINATE_NODE_TYPES.has(from.type)) {
      problems.push({
        message: `"${from.label ?? graphNodeSpec(from.type).title}" is not a texture coordinate. A texture's UV input takes a `
          + 'Texture coordinate, Panner, Rotator, UV animation, Flipbook sheet or Distortion.',
        nodeId: from.id,
        edgeId: edge.id,
      });
      break;
    }
    reversed.push(from);
    // A Wave driving a Panner's or Rotator's clock is part of the motion, so part of the chain.
    if (from.type === 'panner' || from.type === 'rotator') {
      const timeEdge = incoming(from.id, 'time');
      const source = timeEdge ? byId.get(timeEdge.from.node) : undefined;
      if (timeEdge && source) {
        if (source.type === 'wave') reversed.push(source);
        else problems.push({ message: `Only a Wave can drive the time of "${from.label ?? graphNodeSpec(from.type).title}".`, nodeId: source.id, edgeId: timeEdge.id });
      }
    }
    if (from.type === 'texCoord') {
      base = from;
      break;
    }
    edge = incoming(from.id, 'uv');
  }
  const nodes = reversed.reverse();
  const holder: GraphNode = base ?? consumer;
  const template = readTemplate(holder).coord ?? null;
  const sig = chainSignature(nodes, consumer);
  return { consumer, nodes, base, warp, problems, holder, sig, template, exact: template !== null && template.sig === sig };
}

/** The Wave in a chain driving `node`'s time: the wave sits just before it in `chain.nodes`. */
export function timeWaveOf(nodes: readonly GraphNode[], node: GraphNode): GraphWaveNode | null {
  const index = nodes.indexOf(node);
  const before = index > 0 ? nodes[index - 1] : undefined;
  return before?.type === 'wave' ? before : null;
}

// ---------------------------------------------------------------------------------------------
// Motion: Panner / Rotator / UV animation -> one SRT0 entry
// ---------------------------------------------------------------------------------------------

type SrtComponent = 'scaleS' | 'scaleT' | 'rotation' | 'translateS' | 'translateT';
const SRT_COMPONENTS: readonly SrtComponent[] = ['scaleS', 'scaleT', 'rotation', 'translateS', 'translateT'];
const COMPONENT_WORDS: Record<SrtComponent, string> = {
  scaleS: 'U tiling', scaleT: 'V tiling', rotation: 'rotation', translateS: 'U offset', translateT: 'V offset',
};
const UV_TRACK_COMPONENT: Record<string, SrtComponent> = {
  scaleU: 'scaleS', scaleV: 'scaleT', rotation: 'rotation', offsetU: 'translateS', offsetV: 'translateT',
};

interface LoopAxis {
  /** Units per frame. */
  rate: number;
  /** The step that loops seamlessly: see `offsetQuantum`, or one whole turn. */
  quantum: number;
}

export interface LoopChoice {
  frames: number;
  /** Whole quanta per axis over the loop (signed). */
  counts: number[];
  /** The worst relative speed change the rounding made. */
  error: number;
  /** Index into the candidate files when the length is one an existing file has. */
  fromFile: boolean;
}

function loopError(axes: readonly LoopAxis[], frames: number): { error: number; counts: number[] } {
  let error = 0;
  const counts: number[] = [];
  for (const axis of axes) {
    const exact = (axis.rate * frames) / axis.quantum;
    // Rounded half away from zero, so a scroll and its mirror image get the same length.
    const count = Math.sign(exact) * Math.round(Math.abs(exact));
    counts.push(count);
    error = count === 0 ? Infinity : Math.max(error, Math.abs(count - exact) / Math.abs(exact));
  }
  return { error, counts };
}

/**
 * The animation length a scroll or spin loops seamlessly on: every moving axis covers a whole
 * number of tiles (or turns) in it. A length an existing file already has is preferred when it is
 * within `LOOP_SPEED_TOLERANCE`, then the shortest length that is, then the one that comes
 * closest. `fixed` pins it (`loopFrames`, or a UV animation's length in the same chain). Without
 * `canCreate` only the existing lengths are candidates.
 */
export function chooseLoopLength(axes: readonly LoopAxis[], existing: readonly number[], options: { fixed?: number; canCreate: boolean }): LoopChoice {
  if (options.fixed !== undefined) {
    const frames = Math.max(1, Math.min(MAX_ANIMATION_FRAMES, Math.round(options.fixed)));
    const { error, counts } = loopError(axes, frames);
    return { frames, counts: counts.map((count, index) => (count === 0 ? Math.sign(axes[index].rate) || 1 : count)), error, fromFile: existing.includes(frames) };
  }
  const lengths = [...new Set(existing.filter((frames) => Number.isInteger(frames) && frames >= 1 && frames <= MAX_ANIMATION_FRAMES))].sort((a, b) => a - b);
  let best: LoopChoice | null = null;
  for (const frames of lengths) {
    const { error, counts } = loopError(axes, frames);
    if (!best || error < best.error) best = { frames, counts, error, fromFile: true };
  }
  if (best && (best.error <= LOOP_SPEED_TOLERANCE || !options.canCreate)) return finite(best, axes);
  if (!options.canCreate && !best) {
    // No file to land on at all; say what the scroll would need and let the caller warn.
    return scan(axes) ?? fallback(axes);
  }
  const scanned = scan(axes);
  if (scanned && scanned.error <= LOOP_SPEED_TOLERANCE) return scanned;
  const candidates = [best, scanned].filter((entry): entry is LoopChoice => entry !== null && Number.isFinite(entry.error));
  candidates.sort((a, b) => a.error - b.error || a.frames - b.frames);
  return candidates[0] ?? fallback(axes);
}

function scan(axes: readonly LoopAxis[]): LoopChoice | null {
  let best: LoopChoice | null = null;
  for (let frames = 1; frames <= MAX_ANIMATION_FRAMES; frames++) {
    const { error, counts } = loopError(axes, frames);
    if (error <= LOOP_SPEED_TOLERANCE) return { frames, counts, error, fromFile: false };
    if (Number.isFinite(error) && (!best || error < best.error)) best = { frames, counts, error, fromFile: false };
  }
  return best;
}

/** Too slow to cover even one tile in the longest animation a file can hold. */
function fallback(axes: readonly LoopAxis[]): LoopChoice {
  return { frames: MAX_ANIMATION_FRAMES, counts: axes.map((axis) => Math.sign(axis.rate) || 1), error: 1, fromFile: false };
}

function finite(choice: LoopChoice, axes: readonly LoopAxis[]): LoopChoice {
  if (Number.isFinite(choice.error)) return choice;
  return { ...choice, counts: choice.counts.map((count, index) => (count === 0 ? Math.sign(axes[index].rate) || 1 : count)), error: 1 };
}

/**
 * How far an offset has to move for a scroll to come back to where it started. The texture matrix
 * scales the offset by the tiling, so the seamless step is one texture repeat, `1 / tiling` — when
 * the tiling is a whole number (2: half a unit) or one over one (0.5: two units). At any other
 * tiling (3.3) no short loop is seamless, and the step is one unit of offset, which is what retail
 * files use there: 2488 of the corpus's whole-loop scrolls move whole units whatever their tiling.
 */
export function offsetQuantum(tiling: number): number {
  const size = Math.abs(tiling);
  if (!Number.isFinite(size) || size === 0) return 1;
  const whole = (value: number) => Math.abs(value - Math.round(value)) <= 1e-4 * Math.max(1, value);
  return whole(size) || whole(1 / size) ? 1 / size : 1;
}

const f32 = Math.fround;

function linearTrack(start: number, delta: number, frames: number): GxFloatTrackDoc {
  const slope = f32(delta / frames);
  return { kind: 'keys', keys: [{ frame: 0, value: f32(start), tangent: slope }, { frame: frames, value: f32(start + delta), tangent: slope }] };
}

// ---------------------------------------------------------------------------------------------
// Flipbook sheet: one atlas texture, its cells played in order
// ---------------------------------------------------------------------------------------------

type SheetComponent = 'scaleS' | 'scaleT' | 'translateS' | 'translateT';

/** A sheet's clip: one cell per `1 / framesPerSecond` seconds. */
export function sheetClip(node: GraphFlipbookSheetNode): { frames: number; loop: boolean } {
  const count = Math.max(1, Math.round(node.frameCount));
  const fps = node.framesPerSecond > 0 ? node.framesPerSecond : 1;
  return { frames: Math.max(1, Math.min(MAX_ANIMATION_FRAMES, Math.round((count * WAVE_FRAMES_PER_SECOND) / fps))), loop: node.loop };
}

/**
 * The texture-matrix translation that shows cell (`column`, `row`) of a `columns × rows` sheet, row
 * 0 at the top, under each matrix convention (noclip's `calcTexMtx_*` with no rotation, solved for
 * `u' = (u + column) / columns`, `v' = (v + row) / rows`).
 */
export function sheetCellOffset(mode: GxMaterialDoc['texMatrixMode'], columns: number, rows: number, column: number, row: number): { s: number; t: number } {
  if (mode === 'max') return { s: columns / 2 - 0.5 - column, t: row + 0.5 - rows / 2 };
  return { s: -column, t: row + 1 - rows };
}

/** The cell shown `step` cells after the first, as a column and row. */
export function sheetCell(node: GraphFlipbookSheetNode, step: number): { column: number; row: number } {
  const columns = Math.max(1, Math.round(node.columns));
  const rows = Math.max(1, Math.round(node.rows));
  const cells = columns * rows;
  const index = (((Math.round(node.startCell) + step) % cells) + cells) % cells;
  return { column: index % columns, row: Math.floor(index / columns) };
}

/**
 * One SRT component of a sheet as a track: the tiling is constant, the offset steps from cell to
 * cell (two keys on one frame, tangent 0, as stepped retail tracks are written).
 */
export function sheetTrack(node: GraphFlipbookSheetNode, component: SheetComponent, frames: number, mode: GxMaterialDoc['texMatrixMode']): GxFloatTrackDoc {
  const columns = Math.max(1, Math.round(node.columns));
  const rows = Math.max(1, Math.round(node.rows));
  if (component === 'scaleS') return { kind: 'constant', value: f32(1 / columns) };
  if (component === 'scaleT') return { kind: 'constant', value: f32(1 / rows) };
  const count = Math.max(1, Math.round(node.frameCount));
  const valueAt = (step: number) => {
    const cell = sheetCell(node, step);
    const offset = sheetCellOffset(mode, columns, rows, cell.column, cell.row);
    return f32(component === 'translateS' ? offset.s : offset.t);
  };
  const keys: GxAnimKey[] = [{ frame: 0, value: valueAt(0), tangent: 0 }];
  for (let step = 1; step < count; step++) {
    const previous = valueAt(step - 1);
    const next = valueAt(step);
    if (next === previous) continue;
    const frame = f32((step * frames) / count);
    keys.push({ frame, value: previous, tangent: 0 }, { frame, value: next, tangent: 0 });
  }
  if (keys.length === 1) return { kind: 'constant', value: keys[0].value };
  keys.push({ frame: frames, value: valueAt(count - 1), tangent: 0 });
  return { kind: 'keys', keys };
}

function formatNumber(value: number): string {
  if (value === 0) return '0';
  const digits = Math.abs(value) >= 1 ? 3 : Math.max(3, 2 - Math.floor(Math.log10(Math.abs(value))) + 1);
  return String(Number(value.toFixed(Math.min(8, digits))));
}

// ---------------------------------------------------------------------------------------------
// The coordinate pass
// ---------------------------------------------------------------------------------------------

export interface DiagnosticSink {
  error(message: string, nodeId?: string, edgeId?: string): void;
  warn(message: string, nodeId?: string, edgeId?: string): void;
}

/** What one chain writes at one generator index. */
interface CoordinateContent {
  texGen: GxTexGenDoc;
  texSrt: GxTexSrtDoc;
  mapMode: GxMapMode;
  entry: GxTexSrtAnimDoc | null;
  /** Needs a texture matrix of its own, i.e. a layer at its index. */
  needsMatrix: boolean;
}

interface Request {
  chain: CoordinateChain;
  /** Generated content minus the index-dependent generator fields, for sharing. */
  key: string;
  /** Builds the content for an index. */
  at: (index: number) => CoordinateContent;
  needsMatrix: boolean;
  hint: number | null;
}

export interface CoordinatePassResult {
  /** Consumer node id -> generator index its stages bind. */
  texCoordOf: Map<string, number>;
  patch: CompiledMaterialPatch;
  animations: GxMaterialAnimDoc;
  /** Coordinate nodes that feed a reached texture, so the compiler does not call them dangling. */
  used: Set<string>;
  chains: Map<string, CoordinateChain>;
  /** Distortion node id -> the indirect fields the stage sampling its texture takes. */
  indirectOf: Map<string, DistortionStageFields>;
}

/** Every node with a path to the material output, to a step the hardware runs anyway, or to a raw stage. */
export function reachableNodes(graph: ShaderGraph): Set<string> {
  const roots = graph.nodes.filter((node) => node.type === 'output' || node.unusedResult === true || node.type === 'rawStage').map((node) => node.id);
  const into = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const list = into.get(edge.to.node) ?? [];
    list.push(edge.from.node);
    into.set(edge.to.node, list);
  }
  const reached = new Set<string>(roots);
  const stack = [...roots];
  while (stack.length > 0) {
    for (const from of into.get(stack.pop()!) ?? []) {
      if (reached.has(from)) continue;
      reached.add(from);
      stack.push(from);
    }
  }
  return reached;
}

/**
 * Lowers every coordinate chain, flipbook and animated colour the graph reaches into the material
 * patch and the animation document. Pure; problems go to `sink`.
 */
export function lowerAnimation(
  graph: ShaderGraph,
  material: GxMaterialDoc,
  context: GraphCompileContext,
  sink: DiagnosticSink,
  incoming: (node: string, socket: string) => GraphEdge | null,
): CoordinatePassResult {
  const reached = reachableNodes(graph);
  const allConsumers = graph.nodes.filter((node): node is GraphNode & { sampler: number; texCoord: number } => reached.has(node.id) && isCoordinateConsumer(node));
  // A flipbook the decompiler kept only for its animation (no stage reads its layer through it)
  // samples nothing, so it needs no coordinate — until somebody wires it in.
  const readsSomething = (node: GraphNode) => graph.edges.some((edge) => edge.from.node === node.id);
  const consumers = allConsumers.filter((node) => !(node.unusedResult === true && !readsSomething(node)));
  const timebase: GxAnimTimebase = context.timebase ?? { canCreateFiles: true, files: [] };
  const source = context.animations ?? createEmptyAnimDoc();
  const animations: GxMaterialAnimDoc = {
    texSrt: clone(source.texSrt ?? []),
    pattern: clone(source.pattern ?? []),
    color: clone(source.color ?? []),
  };
  const samplers: GxSamplerDoc[] = material.samplers.map((sampler) => ({ ...sampler }));
  const texSrts: GxTexSrtDoc[] = material.texSrts.map((srt) => ({ ...srt }));
  const used = new Set<string>();
  // Cards kept for their animation alone do something without a wire: they are the animation.
  for (const node of graph.nodes) {
    if (node.unusedResult === true && (node.type === 'flipbook' || node.type === 'animatedColor')) used.add(node.id);
  }
  const chains = new Map<string, CoordinateChain>();
  const warned = new Set<string>();
  const warnOnce = (message: string, nodeId?: string) => {
    const key = `${nodeId ?? ''}|${message}`;
    if (warned.has(key)) return;
    warned.add(key);
    sink.warn(message, nodeId);
  };

  // A Distortion reads its map through a coordinate chain of its own, on its `mapUv` input.
  const distortions = graph.nodes.filter((node): node is GraphDistortionNode => reached.has(node.id) && node.type === 'distortion');
  const coordinateConsumers: Array<GraphNode & { sampler: number; texCoord: number }> = [...consumers, ...distortions];

  // --- chains ------------------------------------------------------------------------------
  for (const consumer of coordinateConsumers) {
    const chain = resolveChain(graph, consumer, incoming, consumer.type === 'distortion' ? 'mapUv' : 'uv');
    chains.set(consumer.id, chain);
    for (const problem of chain.problems) sink.error(problem.message, problem.nodeId, problem.edgeId);
    for (const node of chain.nodes) used.add(node.id);
    if (chain.warp) used.add(chain.warp.id);
  }

  // --- which generators the graph may (re)allocate ------------------------------------------
  const oldGens = material.texGens;
  const stageRefs = new Set(material.tevStages.filter((stage) => stage.texMap !== GX.TexMapID.TEXMAP_NULL).map((stage) => stage.texCoordId));
  // Indirect stages a Distortion may own read their map through a generator the graph allocates;
  // every other indirect stage keeps its generator exactly.
  const owned = ownedIndirect(material, graph);
  const keep = new Set<number>(material.indTexStages.filter((_, index) => !owned.stages.has(index)).map((stage) => stage.texCoordId));
  // A stage that binds a texture it never reads keeps its generator through its `stageTemplate`,
  // with no texture node to say so; that generator is not the graph's to move.
  for (const stage of material.tevStages) {
    if (stage.texMap === GX.TexMapID.TEXMAP_NULL) continue;
    const colour = [stage.colorInA, stage.colorInB, stage.colorInC, stage.colorInD];
    const alpha = [stage.alphaInA, stage.alphaInB, stage.alphaInC, stage.alphaInD];
    if (!colour.some((input) => input === GX.CC.TEXC || input === GX.CC.TEXA) && !alpha.includes(GX.CA.TEXA)) keep.add(stage.texCoordId);
  }
  for (const node of graph.nodes) {
    if (node.type === 'rawStage' && node.stage.texMap !== GX.TexMapID.TEXMAP_NULL) keep.add(node.stage.texCoordId);
  }
  // `pinned` generators are not the graph's: those an indirect stage, a verbatim stage or a stage
  // that ignores its texture reads (`hard`, never touched), and those nothing reads at all (`spare`,
  // kept as they are, but handed to a chain before the layer list has to grow).
  const pinned = new Set<number>();
  const spare = new Set<number>();
  for (let index = 0; index < oldGens.length; index++) {
    if (keep.has(index)) pinned.add(index);
    else if (!stageRefs.has(index)) {
      pinned.add(index);
      spare.add(index);
    }
  }
  /** A chain binds a spare generator it matches: it is the chain's now, so nothing may reclaim it. */
  const claimSpare = (index: number, content: CoordinateContent, key: string) => {
    if (!spare.has(index)) return;
    spare.delete(index);
    pinned.delete(index);
    taken.set(index, { content, key });
  };

  const existingAt = (index: number) => ({
    texGen: oldGens[index],
    texSrt: index < material.samplers.length ? material.texSrts[index] : null,
    mapMode: index < material.samplers.length ? material.samplers[index].mapMode : null,
    entry: source.texSrt?.[index] ?? null,
  });
  /** Does writing `content` at `index` leave everything as the material already has it? */
  const sameAsExisting = (content: CoordinateContent, index: number): boolean => {
    if (index >= oldGens.length) return false;
    const existing = existingAt(index);
    if (!sameData(existing.texGen, content.texGen) || !sameData(existing.entry, content.entry)) return false;
    if (existing.texSrt === null) return isIdentityTexSrt(content.texSrt) && content.mapMode === 'texcoord';
    return sameData(existing.texSrt, content.texSrt) && existing.mapMode === content.mapMode;
  };

  const taken = new Map<number, { content: CoordinateContent; key: string }>();
  const reserved = new Set<number>();
  const texCoordOf = new Map<string, number>();
  const pending: Request[] = [];

  // Exact templates first: they say where they were, and nothing else gets that index before them.
  for (const consumer of coordinateConsumers) {
    const chain = chains.get(consumer.id)!;
    const template = chain.template;
    if (chain.exact && template?.absent) {
      texCoordOf.set(consumer.id, template.index);
      reserved.add(template.index);
      continue;
    }
    if (chain.exact && template && template.texGen) {
      const content: CoordinateContent = {
        texGen: clone(template.texGen),
        texSrt: clone(template.texSrt ?? createIdentityTexSrt()),
        mapMode: template.mapMode ?? 'texcoord',
        entry: clone(template.entry ?? null),
        needsMatrix: false,
      };
      const key = `exact:${template.index}:${stableStringify(content)}`;
      const index = template.index;
      const holder = taken.get(index);
      if (index < MAX_COORDINATES && ((pinned.has(index) && sameAsExisting(content, index)) || (!pinned.has(index) && (!holder || holder.key === key)))) {
        if (spare.has(index)) claimSpare(index, content, key);
        else if (!pinned.has(index)) taken.set(index, { content, key });
        texCoordOf.set(consumer.id, index);
        continue;
      }
    }
    pending.push(makeRequest(chain));
  }

  function makeRequest(chain: CoordinateChain): Request {
    const base = chain.base;
    const sourceDoc: GraphTexCoordSource = base?.source ?? { kind: 'uvSet', set: chain.consumer.texCoord };
    const template = chain.template;
    const refs = template && template.sourceKind === sourceDoc.kind && template.texSrt
      ? { refCamera: template.texSrt.refCamera, refLight: template.texSrt.refLight }
      : sourceReferences(sourceDoc);
    const texSrt: GxTexSrtDoc = base
      ? { scaleS: base.tilingU, scaleT: base.tilingV, rotation: base.rotation, translateS: base.offsetU, translateT: base.offsetV, ...refs }
      : { ...createIdentityTexSrt(), ...refs };
    const mapMode = sourceMapMode(sourceDoc);
    const entry = motionEntry(chain, texSrt, template);
    // While an SRT0 entry plays, the game ignores the static SRT, and a file's static values can
    // differ from what the entry shows. Keep the file's for every parameter nobody edited.
    if (base && entry && template?.entry && template.texSrt && template.params) {
      const fields: Array<[keyof NonNullable<CoordinateTemplate['params']>, 'scaleS' | 'scaleT' | 'rotation' | 'translateS' | 'translateT']> = [
        ['tilingU', 'scaleS'], ['tilingV', 'scaleT'], ['rotation', 'rotation'], ['offsetU', 'translateS'], ['offsetV', 'translateT'],
      ];
      for (const [param, field] of fields) if (base[param] === template.params[param]) texSrt[field] = template.texSrt[field];
    }
    const needsMatrix = entry !== null || mapMode !== 'texcoord' || !isIdentityTexSrt(texSrt);
    const at = (index: number): CoordinateContent => ({ texGen: sourceTexGen(sourceDoc, index), texSrt: { ...texSrt }, mapMode, entry: clone(entry), needsMatrix });
    const key = stableStringify({ ...at(0), texGen: { ...at(0).texGen, matrix: 0, postMatrix: 0 } });
    const hint = template ? template.index : sourceDoc.kind === 'uvSet' ? sourceDoc.set : null;
    return { chain, key, at, needsMatrix, hint };
  }

  /** The SRT0 entry a chain's motion nodes make, or null when nothing moves. */
  function motionEntry(chain: CoordinateChain, statics: GxTexSrtDoc, template: CoordinateTemplate | null): GxTexSrtAnimDoc | null {
    const owners = new Map<SrtComponent, GraphNode>();
    const claim = (component: SrtComponent, node: GraphNode) => {
      const previous = owners.get(component);
      if (previous && previous.id !== node.id) {
        warnOnce(
          `"${titleOf(previous)}" and "${titleOf(node)}" both drive the ${COMPONENT_WORDS[component]}; the one nearer the texture wins.`,
          node.id,
        );
      }
      owners.set(component, node);
    };
    for (const node of chain.nodes) {
      if (node.type === 'panner') {
        if (node.speedU !== 0) claim('translateS', node);
        if (node.speedV !== 0) claim('translateT', node);
      } else if (node.type === 'rotator') {
        if (node.speed !== 0) claim('rotation', node);
      } else if (node.type === 'uvAnimation') {
        for (const [name, track] of Object.entries(node.tracks ?? {})) {
          if (track && UV_TRACK_COMPONENT[name]) claim(UV_TRACK_COMPONENT[name], node);
        }
      } else if (node.type === 'flipbookSheet') {
        for (const component of ['scaleS', 'scaleT', 'translateS', 'translateT'] as const) claim(component, node);
      }
    }
    if (owners.size === 0) {
      // Nothing moves, so the static SRT can say it all — unless the file's entry used another
      // matrix convention than the material, which changes what the same numbers mean.
      const previous = template?.entry;
      if (!previous || previous.texMatrixMode === material.texMatrixMode || isIdentityTexSrt(statics)) return null;
      const still: GxTexSrtAnimDoc = {
        duration: previous.duration,
        loop: previous.loop,
        scaleS: { kind: 'constant', value: statics.scaleS },
        scaleT: { kind: 'constant', value: statics.scaleT },
        rotation: { kind: 'constant', value: statics.rotation },
        translateS: { kind: 'constant', value: statics.translateS },
        translateT: { kind: 'constant', value: statics.translateT },
        texMatrixMode: previous.texMatrixMode,
      };
      if (previous.file !== undefined) still.file = previous.file;
      return still;
    }

    // The length: a UV animation's or a flipbook sheet's own, else one the scroll, spin or wave loops on.
    type ClipNode = Extract<GraphNode, { type: 'uvAnimation' }> | GraphFlipbookSheetNode;
    const keyed = [...new Set([...owners.values()].filter((node) => node.type === 'uvAnimation' || node.type === 'flipbookSheet'))] as ClipNode[];
    const clipNode = keyed[keyed.length - 1];
    const clipOf = (node: ClipNode) => (node.type === 'uvAnimation' ? { frames: node.duration, loop: node.loop } : sheetClip(node));
    for (const other of keyed) {
      if (other !== clipNode && (clipOf(other).frames !== clipOf(clipNode).frames || clipOf(other).loop !== clipOf(clipNode).loop)) {
        warnOnce('Two keyframed motions in one chain have different lengths; the one nearer the texture sets the length.', other.id);
      }
    }
    // Panners and Rotators on the clock move at a steady speed; on a Wave they swing with it.
    const movers = [...owners.entries()].filter(([, node]) => node.type === 'panner' || node.type === 'rotator');
    const linear = movers.filter(([, node]) => timeWaveOf(chain.nodes, node) === null);
    const waved = movers.filter(([, node]) => timeWaveOf(chain.nodes, node) !== null);
    const waves = [...new Set(waved.map(([, node]) => timeWaveOf(chain.nodes, node)!))];
    const axes: LoopAxis[] = linear.map(([component, node]) => {
      if (node.type === 'panner') {
        const tiling = component === 'translateS' ? statics.scaleS : statics.scaleT;
        // A tiling the chain animates has no one value to measure the loop against.
        const animated = owners.has(component === 'translateS' ? 'scaleS' : 'scaleT');
        return { rate: (component === 'translateS' ? node.speedU : node.speedV) / 60, quantum: animated ? 1 : offsetQuantum(tiling) };
      }
      return { rate: (node as Extract<GraphNode, { type: 'rotator' }>).speed / 60, quantum: 360 };
    });
    const waveAxes: LoopAxis[] = waves.map((wave) => waveLoopAxis(wave));
    const allAxes = [...axes, ...waveAxes];
    const srtFiles = timebase.files.filter((file) => file.kind === 'srt0');
    const loopFiles = srtFiles.filter((file) => file.loop);
    let frames: number;
    let loop: boolean;
    let choice: LoopChoice | null = null;
    if (clipNode) {
      const clip = clipOf(clipNode);
      frames = Math.max(1, Math.min(MAX_ANIMATION_FRAMES, Math.round(clip.frames)));
      loop = clip.loop;
      if (allAxes.length > 0) choice = chooseLoopLength(allAxes, [], { fixed: frames, canCreate: true });
    } else {
      const pinners: GraphNode[] = [...linear.map(([, node]) => node), ...waves];
      const pins = pinners.map((node) => (node as { loopFrames?: number }).loopFrames).filter((value): value is number => typeof value === 'number' && value >= 1);
      const fixed = pins.length > 0 ? pins[pins.length - 1] : undefined;
      const mover = movers[movers.length - 1][1];
      if (new Set(pins).size > 1) warnOnce('Two nodes in one chain ask for different loop lengths; the one nearer the texture wins.', mover.id);
      choice = chooseLoopLength(allAxes, loopFiles.map((file) => file.duration), { fixed, canCreate: timebase.canCreateFiles });
      frames = choice.frames;
      loop = true;
    }
    // Rounding that would change a speed beyond `LOOP_SPEED_LIMIT` keeps the speed instead.
    const deltas = axes.map((axis, index) => {
      const exact = axis.rate * frames;
      const rounded = (choice?.counts[index] ?? 0) * axis.quantum;
      return Math.abs(rounded - exact) > LOOP_SPEED_LIMIT * Math.abs(exact) ? exact : rounded;
    });
    // Say so when the rounding moved a speed by more than float noise, or when the loop jumps.
    if (choice) {
      linear.forEach(([component, node], index) => {
        const axis = axes[index];
        if (deltas[index] === axis.rate * frames && Math.abs((choice!.counts[index] * axis.quantum) - deltas[index]) > 1e-9 * Math.max(1, Math.abs(deltas[index]))) {
          const what = node.type === 'panner' ? 'whole tiles' : 'whole turns';
          warnOnce(`At this speed the ${COMPONENT_WORDS[component]} does not move ${what} in the ${frames}-frame loop, so it jumps back when the loop restarts.`, node.id);
          return;
        }
        const effective = deltas[index] / frames;
        if (Math.abs(effective - axis.rate) <= 1e-9 * Math.max(1, Math.abs(axis.rate))) return;
        const silent = !clipNode && timebase.canCreateFiles && (node as { loopFrames?: number }).loopFrames === undefined && choice!.error <= LOOP_SPEED_TOLERANCE;
        if (silent) return;
        const unit = node.type === 'panner' ? 'tiles per second' : 'degrees per second';
        const why = clipNode
          ? `to loop seamlessly with the keyframed motion's ${frames} frames`
          : (node as { loopFrames?: number }).loopFrames !== undefined
            ? `to loop seamlessly in ${frames} frames`
            : !timebase.canCreateFiles
              ? `because this model only plays the animations it already has, and to loop seamlessly in its ${frames}-frame one`
              : `to loop seamlessly (${frames} frames)`;
        warnOnce(`The ${COMPONENT_WORDS[component]} speed was rounded to ${formatNumber(effective * 60)} ${unit} ${why}.`, node.id);
      });
    }
    // A wave loops on whole cycles: its period becomes the loop over a whole number of them.
    const wavePeriod = new Map<string, number>();
    waves.forEach((wave, index) => {
      const count = Math.abs(choice?.counts[axes.length + index] ?? 0);
      const exact = waveAxes[index].rate * frames;
      const seamless = count >= 1 && Math.abs(count - exact) <= LOOP_SPEED_LIMIT * Math.abs(exact);
      const period = seamless ? frames / count / WAVE_FRAMES_PER_SECOND : wave.period;
      wavePeriod.set(wave.id, period);
      const silent = timebase.canCreateFiles && !clipNode && wave.loopFrames === undefined && (choice?.error ?? 0) <= LOOP_SPEED_TOLERANCE;
      if (!seamless) {
        warnOnce(`This wave does not fit a whole number of times into the ${frames}-frame loop, so it jumps when the loop restarts.`, wave.id);
      } else if (Math.abs(period - wave.period) > 1e-9 * wave.period && !silent) {
        warnOnce(`The wave's period was rounded to ${formatNumber(period)} s to loop seamlessly in ${frames} frames.`, wave.id);
      }
    });

    const tracks = {} as Record<SrtComponent, GxFloatTrackDoc>;
    for (const component of SRT_COMPONENTS) {
      const owner = owners.get(component);
      if (!owner) {
        tracks[component] = { kind: 'constant', value: statics[component] };
      } else if (owner.type === 'uvAnimation') {
        const name = Object.entries(UV_TRACK_COMPONENT).find(([, value]) => value === component)![0] as keyof typeof owner.tracks;
        tracks[component] = clone(owner.tracks[name]!);
      } else if (owner.type === 'flipbookSheet') {
        tracks[component] = sheetTrack(owner, component as SheetComponent, frames, template?.entry?.texMatrixMode ?? material.texMatrixMode);
      } else {
        const wave = timeWaveOf(chain.nodes, owner);
        if (wave) {
          // offset(t) = rest + speed × wave(t): the wave's range scaled by the speed, from where it rests.
          const speed = owner.type === 'panner' ? (component === 'translateS' ? owner.speedU : owner.speedV) : (owner as Extract<GraphNode, { type: 'rotator' }>).speed;
          const params: WaveParams = { shape: wave.shape, period: wavePeriod.get(wave.id) ?? wave.period, phase: wave.phase };
          if (wave.duty !== undefined) params.duty = wave.duty;
          const range = { min: statics[component] + speed * wave.min, max: statics[component] + speed * wave.max };
          tracks[component] = bakeWaveTrack(params, range, frames);
        } else {
          const index = linear.findIndex(([entry]) => entry === component);
          tracks[component] = linearTrack(statics[component], deltas[index], frames);
        }
      }
    }

    const file = pickFile(template?.entry ?? null, frames, loop, 'srt0');
    if (file === undefined) warnAboutTarget('srt0', 'texture motion', clipNode?.id ?? movers[movers.length - 1][1].id);
    const entry: GxTexSrtAnimDoc = {
      duration: frames,
      loop,
      ...tracks,
      texMatrixMode: template?.entry?.texMatrixMode ?? material.texMatrixMode,
    };
    if (file !== undefined) entry.file = file;
    return entry;
  }

  function warnAboutTarget(kind: 'srt0' | 'pat0' | 'clr0', label: string, nodeId: string): void {
    if (timebase.canCreateFiles) return;
    if (timebase.files.some((file) => file.kind === kind)) {
      warnOnce(`Saving adjusts this ${label} to fit the closest animation in this model.`, nodeId);
    } else {
      warnOnce(`This ${label} may not play in game. The model has no matching animation file.`, nodeId);
    }
  }

  /** The file an entry should go into: the template's when its length still fits, else an existing one that does. */
  function pickFile(previous: { duration: number; loop: boolean; file?: string } | null, duration: number, loop: boolean, kind: 'srt0' | 'pat0' | 'clr0'): string | undefined {
    if (previous && previous.duration === duration && previous.loop === loop && previous.file !== undefined) return previous.file;
    const fits = timebase.files.filter((file) => file.kind === kind && file.duration === duration && file.loop === loop);
    const own = fits.find((file) => file.materials.includes(material.name));
    return (own ?? fits[0])?.name;
  }

  // Sharing: a chain identical to one already placed, or to a generator the material already has.
  const unplaced: Request[] = [];
  const byKey = new Map<string, number>();
  for (const [index, entry] of taken) byKey.set(entry.key, index);
  for (const request of pending) {
    const shared = byKey.get(request.key);
    if (shared !== undefined) {
      texCoordOf.set(request.chain.consumer.id, shared);
      continue;
    }
    let found = -1;
    const order = request.hint !== null ? [request.hint, ...oldGens.keys()] : [...oldGens.keys()];
    for (const index of order) {
      if (index < 0 || index >= oldGens.length || reserved.has(index)) continue;
      if (!pinned.has(index) && taken.has(index)) continue;
      if (sameAsExisting(request.at(index), index)) {
        found = index;
        break;
      }
    }
    if (found >= 0) {
      if (spare.has(found)) claimSpare(found, request.at(found), request.key);
      else if (!pinned.has(found)) taken.set(found, { content: request.at(found), key: request.key });
      byKey.set(request.key, found);
      texCoordOf.set(request.chain.consumer.id, found);
      continue;
    }
    unplaced.push(request);
  }

  // Fresh indices: the ones that need a texture matrix first, since only layers have one.
  const isFree = (index: number) => index < MAX_COORDINATES && !pinned.has(index) && !taken.has(index) && !reserved.has(index);
  const length = () => Math.max(oldGens.length, ...[...taken.keys()].map((index) => index + 1), 0);
  let failed = false;
  const ordered = [...unplaced.filter((entry) => entry.needsMatrix), ...unplaced.filter((entry) => !entry.needsMatrix)];
  const fitsFor = (request: Request) => (index: number) => isFree(index) && (!request.needsMatrix || index < samplers.length);
  const place = (request: Request, index: number) => {
    taken.set(index, { content: request.at(index), key: request.key });
    byKey.set(request.key, index);
    texCoordOf.set(request.chain.consumer.id, index);
  };
  // Where each chain was (its template's index, or its UV set) first, so editing one chain does
  // not shuffle the others; then the first free index; then a new layer.
  const homeless: Request[] = [];
  for (const request of ordered) {
    const shared = byKey.get(request.key);
    if (shared !== undefined) {
      texCoordOf.set(request.chain.consumer.id, shared);
      continue;
    }
    if (request.hint !== null && request.hint <= length() && fitsFor(request)(request.hint)) place(request, request.hint);
    else homeless.push(request);
  }
  for (const request of homeless) {
    const shared = byKey.get(request.key);
    if (shared !== undefined) {
      texCoordOf.set(request.chain.consumer.id, shared);
      continue;
    }
    const fits = fitsFor(request);
    let index = -1;
    for (let candidate = 0; index < 0 && candidate < MAX_COORDINATES; candidate++) if (fits(candidate)) index = candidate;
    // A generator nothing reads is kept while there is room, and given up before the layers grow.
    for (const candidate of [...spare].sort((a, b) => a - b)) {
      if (index >= 0) break;
      if (reserved.has(candidate) || (request.needsMatrix && candidate >= samplers.length)) continue;
      spare.delete(candidate);
      pinned.delete(candidate);
      index = candidate;
    }
    // Texture matrices are per layer: grow the layer list with a copy of this texture's layer.
    while (index < 0 && request.needsMatrix && samplers.length < MAX_COORDINATES) {
      const at = samplers.length;
      const copy = material.samplers[request.chain.consumer.sampler] ?? samplers[request.chain.consumer.sampler] ?? samplers[0];
      samplers.push(copy ? { ...copy, mapMode: 'texcoord' } : defaultSampler());
      texSrts.push(createIdentityTexSrt());
      if (isFree(at)) index = at;
    }
    if (index < 0) {
      if (!failed) {
        sink.error(
          request.needsMatrix
            ? 'This material needs more moving or transformed texture coordinates than the 8 texture matrices the hardware has. Let some textures share one.'
            : 'This material needs more texture coordinates than the 8 the hardware has. Let some textures share one.',
          request.chain.holder.id,
        );
      }
      failed = true;
      continue;
    }
    place(request, index);
  }

  // --- write the generators, matrices and SRT0 slots ----------------------------------------
  const outLength = Math.max(0, ...[...pinned].map((index) => index + 1), ...[...taken.keys()].map((index) => index + 1));
  const texGens: GxTexGenDoc[] = [];
  for (let index = 0; index < outLength; index++) {
    const placed = taken.get(index);
    if (placed) texGens.push({ ...placed.content.texGen });
    else if (index < oldGens.length) texGens.push({ ...oldGens[index] });
    else texGens.push(sourceTexGen({ kind: 'uvSet', set: index }, index));
  }
  for (const [index, { content }] of taken) {
    if (index < samplers.length) {
      texSrts[index] = { ...content.texSrt };
      samplers[index] = { ...samplers[index], mapMode: content.mapMode };
    }
    setSlot(animations.texSrt, index, clone(content.entry));
  }
  // A generator the graph no longer uses stops moving; one past the end is gone altogether.
  for (let index = 0; index < oldGens.length; index++) {
    if (!pinned.has(index) && !taken.has(index)) setSlot(animations.texSrt, index, null);
  }

  // --- distortions: indirect stages and matrices ---------------------------------------------
  const indirectOf = new Map<string, DistortionStageFields>();
  let indTexStages: GxIndTexStageDoc[] | undefined;
  let indMatrices: GxMaterialDoc['indMatrices'] | undefined;
  if (distortions.length > 0 || owned.stages.size > 0 || owned.matrices.size > 0) {
    const stagesOut = material.indTexStages.map((stage) => ({ ...stage }));
    const matricesOut = material.indMatrices.map((matrix) => ({ m: [...matrix.m] as GxIndMatrixDoc['m'], scaleExp: matrix.scaleExp })) as GxMaterialDoc['indMatrices'];
    const stageKeys = new Map<number, string>();
    const matrixKeys = new Map<number, string>();
    // Exact templates claim their own indices before anything else is placed.
    const ordered = [...distortions].sort((a, b) => Number(readTemplate(b).indirect !== undefined) - Number(readTemplate(a).indirect !== undefined));
    let full = false;
    for (const node of ordered) {
      const generator = texCoordOf.get(node.id);
      if (generator === undefined) continue;
      const template = readTemplate(node).indirect ?? null;
      const sameMap = template !== null && template.stageDoc.texMap === node.sampler && template.stageDoc.texCoordId === generator;
      const stageDoc: GxIndTexStageDoc = sameMap ? { ...template!.stageDoc } : distortionIndStage(node.sampler, generator);
      const stageKey = stableStringify(stageDoc);
      let stageIndex = [...stageKeys.entries()].find(([, key]) => key === stageKey)?.[0];
      if (stageIndex === undefined) {
        const free = (index: number) => !stageKeys.has(index) && (owned.stages.has(index) || index >= material.indTexStages.length);
        const candidates = [
          ...(template && free(template.indStage) && template.indStage <= stagesOut.length ? [template.indStage] : []),
          ...[0, 1, 2, 3].filter((index) => free(index) && index < stagesOut.length),
          stagesOut.length,
        ];
        stageIndex = candidates.find((index) => index < GX_MAX_IND_STAGES);
        if (stageIndex === undefined) {
          if (!full) sink.error('This material has more distortions than the 4 the hardware can do at once. Let some textures share one.', node.id);
          full = true;
          continue;
        }
        stageKeys.set(stageIndex, stageKey);
        if (stageIndex === stagesOut.length) stagesOut.push(stageDoc);
        else stagesOut[stageIndex] = stageDoc;
      }
      const sameMatrix = template !== null && template.sig === distortionSignature(node);
      const matrix: GxIndMatrixDoc = sameMatrix ? { m: [...template!.matrix.m] as GxIndMatrixDoc['m'], scaleExp: template!.matrix.scaleExp } : distortionMatrix(node);
      const matrixKey = stableStringify(matrix);
      let matrixSlot = [...matrixKeys.entries()].find(([, key]) => key === matrixKey)?.[0];
      if (matrixSlot === undefined) {
        const free = (slot: number) => !matrixKeys.has(slot) && (owned.matrices.has(slot) || owned.unusedMatrices.has(slot));
        matrixSlot = [...(template && free(template.matrixSlot) ? [template.matrixSlot] : []), 0, 1, 2].find(free);
        if (matrixSlot === undefined) {
          sink.error('This material has more different distortion strengths than the 3 the hardware can hold. Give some distortions the same strength.', node.id);
          continue;
        }
        matrixKeys.set(matrixSlot, matrixKey);
        matricesOut[matrixSlot] = matrix;
      }
      indirectOf.set(node.id, distortionStageFields(stageIndex, matrixSlot, node.centered));
    }
    // What a deleted Distortion owned goes: its matrix is reset, and its indirect stage too when it
    // is the last one (an earlier one keeps its place, so the indices other stages name stay right).
    for (const slot of owned.matrices) if (!matrixKeys.has(slot)) matricesOut[slot] = { m: [0, 0, 0, 0, 0, 0], scaleExp: -27 };
    while (stagesOut.length > 0 && owned.stages.has(stagesOut.length - 1) && !stageKeys.has(stagesOut.length - 1)) stagesOut.pop();
    indTexStages = stagesOut;
    indMatrices = matricesOut;
  }

  // --- flipbooks ------------------------------------------------------------------------------
  const patterns = new Map<number, { entry: GxPatternAnimDoc; node: GraphFlipbookNode; texture: string; palette: string }>();
  for (const consumer of allConsumers) {
    if (consumer.type !== 'flipbook') continue;
    const node = consumer as GraphFlipbookNode;
    const template = readTemplate(node).pattern;
    let built: { entry: GxPatternAnimDoc; texture: string; palette: string };
    if (template && template.sig === patternSignature(node)) {
      built = { entry: clone(template.entry), texture: template.texture, palette: template.palette };
    } else {
      const duration = Math.max(1, Math.min(MAX_ANIMATION_FRAMES, Math.round(node.duration)));
      // In the author's order: files do not always keep their keys sorted, and the game reads them as stored.
      const keys = (node.frames ?? []).map((key) => ({ frame: key.frame, texture: key.texture, palette: key.palette }));
      if (keys.length === 0) sink.warn('This flipbook has no images, so it shows the layer\'s own texture.', node.id);
      const entry: GxPatternAnimDoc = { duration, loop: node.loop, keys };
      const file = pickFile(template?.entry ?? null, duration, node.loop, 'pat0');
      if (file !== undefined) entry.file = file;
      if (file === undefined) warnAboutTarget('pat0', 'flipbook', node.id);
      const first = keys.find((key) => key.frame <= 0) ?? keys[0];
      const layer = samplers[node.sampler];
      built = {
        entry,
        texture: first && first.texture !== '' ? first.texture : layer?.texture ?? '',
        palette: first && first.palette !== '' ? first.palette : layer?.palette ?? '',
      };
    }
    const previous = patterns.get(node.sampler);
    if (previous && !sameData(previous.entry, built.entry)) {
      sink.error(`Two flipbooks play different images on layer ${node.sampler + 1}; a layer can only have one. Make them the same or use another layer.`, node.id);
      continue;
    }
    if (!previous) patterns.set(node.sampler, { ...built, node });
  }
  // The graph owns every layer's flipbook: no Flipbook card, no PAT0 entry.
  for (let layer = 0; layer < MAX_COORDINATES; layer++) setSlot(animations.pattern, layer, patterns.get(layer)?.entry ?? null);
  for (const [layer, built] of patterns) {
    if (layer >= samplers.length) continue;
    samplers[layer] = { ...samplers[layer], texture: built.texture, palette: built.palette };
  }

  // --- animated colours -----------------------------------------------------------------------
  const colors = new Map<number, { entry: GxColorAnimDoc; node: GraphAnimatedColorNode }>();
  for (const node of graph.nodes) {
    if (!reached.has(node.id)) continue;
    if (node.type !== 'animatedColor') continue;
    const target = colorTarget(node);
    const template = readTemplate(node).color;
    let entry: GxColorAnimDoc;
    if (template && template.sig === colorSignature(node)) {
      entry = clone(template.entry);
    } else {
      if (node.wave && (node.keys?.length ?? 0) >= 2) {
        // Wave mode: whole cycles, on a length the archive already plays when one fits.
        const lengths = [node.duration, ...timebase.files.filter((file) => file.kind === 'clr0' && file.loop === node.loop).map((file) => file.duration)];
        const choice = chooseLoopLength([waveLoopAxis(node.wave)], lengths, { canCreate: timebase.canCreateFiles });
        const count = Math.max(1, Math.abs(choice.counts[0] ?? 1));
        const params: WaveParams = { ...node.wave, period: choice.frames / count / WAVE_FRAMES_PER_SECOND };
        if (Math.abs(params.period - node.wave.period) > 1e-9 * node.wave.period && !(timebase.canCreateFiles && choice.error <= LOOP_SPEED_TOLERANCE)) {
          warnOnce(`The wave's period was rounded to ${formatNumber(params.period)} s to loop seamlessly in ${choice.frames} frames.`, node.id);
        }
        entry = {
          duration: choice.frames,
          loop: node.loop,
          mask: colorMask(node.animateRgb, node.animateAlpha),
          frames: bakeColorWaveFrames(params, node.keys[0].color, node.keys[1].color, choice.frames),
          constant: false,
        };
      } else {
        entry = bakeColorAnimation(node, material);
      }
      const file = pickFile(template?.entry ?? null, entry.duration, entry.loop, 'clr0');
      if (file !== undefined) entry.file = file;
      if (file === undefined) warnAboutTarget('clr0', 'colour animation', node.id);
    }
    const previous = colors.get(target);
    if (previous && !sameData(previous.entry, entry)) {
      sink.error('Two animated colours drive the same colour differently; there is only one of each. Make them the same.', node.id);
      continue;
    }
    if (!previous) colors.set(target, { entry, node });
  }
  // The graph owns the konst and start colours' CLR0 (4..10): no Animated colour card, no entry.
  // The lighting colours (0..3) are not graph nodes, so theirs pass through.
  for (let target = 4; target <= 10; target++) setSlot(animations.color, target, colors.get(target)?.entry ?? null);

  const patch: CompiledMaterialPatch = { texGens, texSrts, samplers };
  if (indTexStages) patch.indTexStages = indTexStages;
  if (indMatrices) patch.indMatrices = indMatrices;
  return { texCoordOf, patch, animations, used, chains, indirectOf };
}

/** Indirect stages a material can have. */
const GX_MAX_IND_STAGES = 4;

/**
 * A Distortion's stage fields without a compile context (TEV only, the material's indirect stages
 * and matrices kept as they are): the indices its template was read from, else the first of each.
 */
export function distortionBindingFromTemplate(node: GraphDistortionNode): DistortionStageFields {
  const template = readTemplate(node).indirect;
  return distortionStageFields(template?.indStage ?? 0, template?.matrixSlot ?? 0, node.centered);
}

/**
 * Which indirect stages and matrices are the graph's to (re)write, because only a Distortion can be
 * reading them: every stage of the material that uses one does so in the canonical shape
 * (`readDistortionStage`), and no node still carries an indirect setup naming it in its
 * `stageTemplate` (a graph decompiled without Distortion nodes keeps the warp there, and then the
 * stage is copied through exactly as before), nor a raw stage or an advanced Indirect warp node.
 * `unusedMatrices` are the matrix slots nothing reads at all, free for a new Distortion.
 */
export function ownedIndirect(material: GxMaterialDoc, graph: ShaderGraph): { stages: Set<number>; matrices: Set<number>; unusedMatrices: Set<number> } {
  const canonicalStages = new Set<number>();
  const blockedStages = new Set<number>();
  const canonicalMatrices = new Set<number>();
  const blockedMatrices = new Set<number>();
  const readsIndirect = (stage: GxTevStageDoc) => stage.indTexMatrix !== GX.IndTexMtxID.OFF;
  for (const stage of material.tevStages) {
    if (!readsIndirect(stage)) continue;
    const reading = readDistortionStage(stage, material);
    if (reading) {
      canonicalStages.add(reading.indStage);
      canonicalMatrices.add(reading.matrixSlot);
    } else {
      blockedStages.add(stage.indTexStage);
      if (stage.indTexMatrix >= GX.IndTexMtxID._0 && stage.indTexMatrix <= GX.IndTexMtxID._2) blockedMatrices.add(stage.indTexMatrix - GX.IndTexMtxID._0);
      else blockedMatrices.add((stage.indTexMatrix & 3) - 1);
    }
  }
  for (const node of graph.nodes) {
    const stages: GxTevStageDoc[] = [];
    if (node.stageTemplate) stages.push(node.stageTemplate);
    if (node.type === 'rawStage') stages.push(node.stage);
    for (const stage of stages) {
      if (!readsIndirect(stage)) continue;
      blockedStages.add(stage.indTexStage);
      blockedMatrices.add((stage.indTexMatrix & 3) - 1);
    }
    if (node.type === 'indirectWarp') {
      blockedStages.add(node.indStage);
      blockedMatrices.add((node.matrix & 3) - 1);
    }
  }
  const stages = new Set([...canonicalStages].filter((index) => !blockedStages.has(index)));
  const matrices = new Set([...canonicalMatrices].filter((slot) => !blockedMatrices.has(slot)));
  const unusedMatrices = new Set([0, 1, 2].filter((slot) => !canonicalMatrices.has(slot) && !blockedMatrices.has(slot)));
  return { stages, matrices, unusedMatrices };
}

function defaultSampler(): GxSamplerDoc {
  return {
    texture: '', palette: '', wrapS: GX.WrapMode.REPEAT, wrapT: GX.WrapMode.REPEAT, minFilter: GX.TexFilter.LIN_MIP_LIN,
    magFilter: GX.TexFilter.LINEAR, lodBias: -1, maxAnisotropy: GX.Anisotropy._1, biasClamp: false, edgeLod: false, mapMode: 'texcoord', tlutId: 0,
  };
}

function titleOf(node: GraphNode): string {
  return node.label ?? graphNodeSpec(node.type).title;
}

/** `GxAnimColorTarget` for an animated colour: konst slot n is 7 + n, start colour n is 4 + n. */
export function colorTarget(node: GraphAnimatedColorNode): number {
  return node.target.kind === 'konst' ? 7 + Math.max(0, Math.min(3, node.target.slot)) : 4 + Math.max(0, Math.min(2, node.target.slot));
}

// ---------------------------------------------------------------------------------------------
// Colours
// ---------------------------------------------------------------------------------------------

function toByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value * 255)));
}

export function packColor(color: GxColor): number {
  return ((toByte(color.r) << 24) | (toByte(color.g) << 16) | (toByte(color.b) << 8) | toByte(color.a)) >>> 0;
}

export function unpackColor(value: number): GxColor {
  return { r: ((value >>> 24) & 0xff) / 255, g: ((value >>> 16) & 0xff) / 255, b: ((value >>> 8) & 0xff) / 255, a: (value & 0xff) / 255 };
}

export function colorMask(animateRgb: boolean, animateAlpha: boolean): number {
  return ((animateRgb ? 0 : 0xffffff00) | (animateAlpha ? 0 : 0xff)) >>> 0;
}

/** The colour the material itself holds for an animated colour's slot. */
function materialColorOf(node: GraphAnimatedColorNode, material: GxMaterialDoc): GxColor {
  if (node.target.kind === 'konst') return material.konstColors[Math.max(0, Math.min(3, node.target.slot))] ?? { r: 1, g: 1, b: 1, a: 1 };
  const register = material.colorRegisters[Math.max(0, Math.min(2, node.target.slot))] ?? { r: 0, g: 0, b: 0, a: 0 };
  return { r: register.r / 255, g: register.g / 255, b: register.b / 255, a: register.a / 255 };
}

/** The colour at `frame`: linear between keys, held before the first and after the last. */
export function sampleColorKeys(keys: ReadonlyArray<{ frame: number; color: GxColor }>, frame: number): GxColor {
  if (keys.length === 0) return { r: 0, g: 0, b: 0, a: 0 };
  if (frame <= keys[0].frame) return keys[0].color;
  for (let index = 1; index < keys.length; index++) {
    const next = keys[index];
    if (frame > next.frame) continue;
    const previous = keys[index - 1];
    const span = next.frame - previous.frame;
    const t = span <= 0 ? 1 : (frame - previous.frame) / span;
    const mix = (a: number, b: number) => a + (b - a) * t;
    return { r: mix(previous.color.r, next.color.r), g: mix(previous.color.g, next.color.g), b: mix(previous.color.b, next.color.b), a: mix(previous.color.a, next.color.a) };
  }
  return keys[keys.length - 1].color;
}

/** An animated colour baked the way CLR0 stores it: one RGBA8 per frame, frames 0..duration. */
export function bakeColorAnimation(node: GraphAnimatedColorNode, material: GxMaterialDoc): GxColorAnimDoc {
  const duration = Math.max(1, Math.min(MAX_ANIMATION_FRAMES, Math.round(node.duration)));
  const keys = [...(node.keys ?? [])].sort((a, b) => a.frame - b.frame);
  const mask = colorMask(node.animateRgb, node.animateAlpha);
  if (keys.length <= 1) {
    const color = keys[0]?.color ?? materialColorOf(node, material);
    return { duration, loop: node.loop, mask, frames: [packColor(color)], constant: true };
  }
  // Interpolated between the keys' own RGBA8 values, which is what the decompiler measures runs
  // against, so keys it found redraw the table they came from.
  const bytes = keys.map((key) => [toByte(key.color.r), toByte(key.color.g), toByte(key.color.b), toByte(key.color.a)]);
  const frames: number[] = [];
  for (let frame = 0; frame <= duration; frame++) {
    let channels = bytes[bytes.length - 1];
    if (frame <= keys[0].frame) channels = bytes[0];
    else {
      for (let index = 1; index < keys.length; index++) {
        if (frame > keys[index].frame) continue;
        const span = keys[index].frame - keys[index - 1].frame;
        const t = span <= 0 ? 1 : (frame - keys[index - 1].frame) / span;
        channels = bytes[index].map((value, channel) => Math.round(bytes[index - 1][channel] + (value - bytes[index - 1][channel]) * t));
        break;
      }
    }
    frames.push(((channels[0] << 24) | (channels[1] << 16) | (channels[2] << 8) | channels[3]) >>> 0);
  }
  return { duration, loop: node.loop, mask, frames, constant: false };
}
