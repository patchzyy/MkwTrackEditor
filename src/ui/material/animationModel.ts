// Pure helpers behind the coordinate and animation nodes: how they read on a card, the curve and
// gradient maths their Details panels edit, and the timing a compile actually chose. No React, no
// DOM — everything here is unit tested in `animationModel.test.ts`.
//
// The editor never says SRT0, PAT0, CLR0 or texgen. A scroll is "tiles per second", a spin
// "degrees per second", a length "Loops every 12 s". Frames are game frames, 60 per second.
import type {
  CompiledShader,
  GraphTexCoordSource,
  GxAnimKey,
  GxColor,
  GxFloatTrackDoc,
  GxMapMode,
  GxPatternKeyDoc,
  GxTexGenDoc,
  GxTexSrtAnimDoc,
} from '../../lib/gxMaterial/types';
import type { EditorGraphNode, EditorShaderGraph } from './graphModel';

export const FRAMES_PER_SECOND = 60;

// ---------------------------------------------------------------------------- time

/** Frames as seconds, the way a person says it: `12 s`, `1.5 s`, `0.25 s`. */
export function formatSeconds(frames: number): string {
  const seconds = frames / FRAMES_PER_SECOND;
  const rounded = Math.abs(seconds) >= 10 ? Math.round(seconds * 10) / 10 : Math.round(seconds * 100) / 100;
  return `${rounded} s`;
}

/** "Loops every 12 s" or "Plays once, 2 s". */
export function describeLoop(duration: number, loop: boolean): string {
  return loop ? `Loops every ${formatSeconds(duration)}` : `Plays once, ${formatSeconds(duration)}`;
}

/** A number with at most `digits` decimals and no trailing zeros: `0.1`, `2`, `0.125`. */
export function formatAmount(value: number, digits = 3): string {
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

// ---------------------------------------------------------------------------- curves

/**
 * A Hermite curve exactly as NW4R plays one: before the first key the first value, after the last
 * the last value, and between two keys the cubic through both values with the keys' slopes.
 */
export function evaluateKeys(keys: readonly GxAnimKey[], frame: number): number {
  if (keys.length === 0) return 0;
  if (frame <= keys[0].frame) return keys[0].value;
  const last = keys[keys.length - 1];
  if (frame >= last.frame) return last.value;
  let index = 0;
  while (index < keys.length - 2 && keys[index + 1].frame <= frame) index++;
  const a = keys[index];
  const b = keys[index + 1];
  const span = b.frame - a.frame;
  if (span <= 0) return b.value;
  const t = (frame - a.frame) / span;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * a.value
    + (t3 - 2 * t2 + t) * span * a.tangent
    + (-2 * t3 + 3 * t2) * b.value
    + (t3 - t2) * span * b.tangent;
}

export function evaluateTrack(track: GxFloatTrackDoc | undefined, frame: number, fallback = 0): number {
  if (!track) return fallback;
  return track.kind === 'constant' ? track.value : evaluateKeys(track.keys, frame);
}

/** `count` evenly spaced samples of a track over `0..duration`, for a sparkline or a plot. */
export function sampleTrack(track: GxFloatTrackDoc | undefined, duration: number, count: number): number[] {
  const samples: number[] = [];
  for (let index = 0; index < count; index++) {
    samples.push(evaluateTrack(track, count === 1 ? 0 : (index / (count - 1)) * duration));
  }
  return samples;
}

/** An SVG polyline `points` string for samples drawn into a `width` x `height` box. */
export function sparklinePoints(samples: readonly number[], width: number, height: number): string {
  if (samples.length === 0) return '';
  const min = Math.min(...samples);
  const max = Math.max(...samples);
  const range = max - min || 1;
  return samples
    .map((value, index) => {
      const x = samples.length === 1 ? width / 2 : (index / (samples.length - 1)) * width;
      const y = max === min ? height / 2 : height - ((value - min) / range) * height;
      return `${formatAmount(x, 2)},${formatAmount(y, 2)}`;
    })
    .join(' ');
}

/**
 * How the slopes at the keys are set. Linear moves at a constant speed between keys (exact for two
 * keys, which is every steady scroll); Smooth eases through each key along the line joining its
 * neighbours; Ease stops at every key, the way the item box bobs.
 */
export type TangentPreset = 'linear' | 'smooth' | 'ease';

export const TANGENT_PRESETS: ReadonlyArray<{ value: TangentPreset; label: string; tooltip: string }> = [
  { value: 'linear', label: 'Linear', tooltip: 'A steady speed from key to key.' },
  { value: 'smooth', label: 'Smooth', tooltip: 'Flows through each key without a corner.' },
  { value: 'ease', label: 'Ease', tooltip: 'Slows to a stop at every key, then speeds up again.' },
];

function segmentSlope(a: GxAnimKey, b: GxAnimKey): number {
  const span = b.frame - a.frame;
  return span === 0 ? 0 : (b.value - a.value) / span;
}

/** The slope `preset` gives the key at `index`. */
export function presetTangent(keys: readonly GxAnimKey[], index: number, preset: TangentPreset): number {
  if (preset === 'ease' || keys.length < 2) return 0;
  const before = index > 0 ? segmentSlope(keys[index - 1], keys[index]) : null;
  const after = index < keys.length - 1 ? segmentSlope(keys[index], keys[index + 1]) : null;
  if (preset === 'linear') return after ?? before ?? 0;
  if (before === null) return after ?? 0;
  if (after === null) return before;
  return (before + after) / 2;
}

/** The same keys with every slope set by `preset`. */
export function withTangentPreset(keys: readonly GxAnimKey[], preset: TangentPreset): GxAnimKey[] {
  return keys.map((key, index) => ({ ...key, tangent: presetTangent(keys, index, preset) }));
}

/** Which preset the keys' slopes match, or null for hand-set slopes ("Custom"). */
export function detectTangentPreset(keys: readonly GxAnimKey[]): TangentPreset | null {
  if (keys.length < 2) return null;
  for (const preset of ['linear', 'smooth', 'ease'] as const) {
    if (keys.every((key, index) => Math.abs(key.tangent - presetTangent(keys, index, preset)) < 1e-6)) return preset;
  }
  return null;
}

function sortKeys(keys: GxAnimKey[]): GxAnimKey[] {
  return keys.sort((a, b) => a.frame - b.frame);
}

/**
 * Adds a key at `frame`, on the curve where it already is unless `value` says otherwise, then
 * re-sets the slopes when the track was following a preset (so the curve keeps its character).
 */
export function addKey(keys: readonly GxAnimKey[], frame: number, value?: number): GxAnimKey[] {
  const preset = detectTangentPreset(keys) ?? (keys.length < 2 ? 'linear' : null);
  const at = Math.round(frame);
  const existing = keys.findIndex((key) => key.frame === at);
  const nextValue = value ?? evaluateKeys(keys, at);
  const next = existing >= 0
    ? keys.map((key, index) => (index === existing ? { ...key, value: nextValue } : { ...key }))
    : sortKeys([...keys.map((key) => ({ ...key })), { frame: at, value: nextValue, tangent: 0 }]);
  return preset ? withTangentPreset(next, preset) : next;
}

/**
 * Moves one key to a new frame and value. The keys stay sorted, so the moved key may change place;
 * its new index comes back with the keys. A key cannot land on another key's frame.
 */
export function moveKey(keys: readonly GxAnimKey[], index: number, frame: number, value: number): { keys: GxAnimKey[]; index: number } {
  if (!keys[index]) return { keys: keys.map((key) => ({ ...key })), index };
  const preset = detectTangentPreset(keys);
  const wanted = Math.max(0, Math.round(frame));
  const taken = (at: number) => keys.some((key, other) => other !== index && key.frame === at);
  let at = wanted;
  // The nearest free frame to the one asked for.
  for (let distance = 1; taken(at); distance++) at = !taken(wanted + distance) ? wanted + distance : wanted - distance >= 0 && !taken(wanted - distance) ? wanted - distance : at;
  const moved = { ...keys[index], frame: at, value };
  const next = sortKeys([...keys.filter((_, other) => other !== index).map((key) => ({ ...key })), moved]);
  return { keys: preset ? withTangentPreset(next, preset) : next, index: next.indexOf(moved) };
}

/** Removes one key. The last one cannot go: a track with no keys has nothing to say. */
export function removeKey(keys: readonly GxAnimKey[], index: number): GxAnimKey[] {
  if (keys.length <= 1) return keys.map((key) => ({ ...key }));
  const preset = detectTangentPreset(keys);
  const next = keys.filter((_, other) => other !== index).map((key) => ({ ...key }));
  return preset ? withTangentPreset(next, preset) : next;
}

/** The UV animation node's five tracks, in the order and words its Details panel lists them. */
export const UV_TRACKS = [
  { key: 'offsetU', label: 'Offset across', unit: 'tiles', rest: 0 },
  { key: 'offsetV', label: 'Offset down', unit: 'tiles', rest: 0 },
  { key: 'rotation', label: 'Rotation', unit: '°', rest: 0 },
  { key: 'scaleU', label: 'Tiling across', unit: '×', rest: 1 },
  { key: 'scaleV', label: 'Tiling down', unit: '×', rest: 1 },
] as const;

export type UvTrackKey = (typeof UV_TRACKS)[number]['key'];

/** A fresh keyed track: from `rest` at the start to `rest + 1` at the end, at a steady speed. */
export function defaultTrack(rest: number, duration: number): GxFloatTrackDoc {
  return { kind: 'keys', keys: withTangentPreset([{ frame: 0, value: rest, tangent: 0 }, { frame: duration, value: rest + 1, tangent: 0 }], 'linear') };
}

// ---------------------------------------------------------------------------- coordinates

/** Where a coordinate comes from, in words. */
export function texCoordSourceLabel(source: GraphTexCoordSource): string {
  switch (source.kind) {
    case 'uvSet': return `UV set ${source.set + 1}`;
    case 'reflection': return 'Reflection (shiny)';
    case 'lightReflection': return 'Light reflection';
    case 'specular': return 'Specular highlight';
    case 'projection': return 'Projected';
    case 'raw': return 'Custom';
  }
}

/** "UV set 1 · ×2 tiling", the line the Texture coordinate card shows. */
export function texCoordSummary(node: Extract<EditorGraphNode, { type: 'texCoord' }>): string {
  const parts = [texCoordSourceLabel(node.source)];
  if (node.tilingU !== 1 || node.tilingV !== 1) {
    parts.push(node.tilingU === node.tilingV ? `×${formatAmount(node.tilingU)} tiling` : `×${formatAmount(node.tilingU)}/${formatAmount(node.tilingV)} tiling`);
  }
  if (node.offsetU !== 0 || node.offsetV !== 0) parts.push('offset');
  if (node.rotation !== 0) parts.push(`${formatAmount(node.rotation, 1)}°`);
  return parts.join(' · ');
}

/** "0.1 tiles/s", or "0.1 / 0.05 tiles/s" when it moves on both axes. */
export function pannerSpeedLabel(speedU: number, speedV: number): string {
  if (speedU === 0 && speedV === 0) return 'still';
  if (speedV === 0) return `${formatAmount(speedU)} tiles/s →`;
  if (speedU === 0) return `${formatAmount(speedV)} tiles/s ↓`;
  return `${formatAmount(speedU)} / ${formatAmount(speedV)} tiles/s`;
}

/** Which way a panner's arrow points on screen, in CSS degrees (0 = right, 90 = down). */
export function pannerAngle(speedU: number, speedV: number): number {
  if (speedU === 0 && speedV === 0) return 0;
  return Math.round((Math.atan2(speedV, speedU) * 180) / Math.PI);
}

/**
 * How long one pass of a card's little animation takes, in seconds, so a faster scroll or spin
 * looks faster. Clamped so a crawl still visibly moves and a blur is still readable.
 */
export function glyphPeriod(unitsPerSecond: number, unitsPerCycle: number): number {
  const speed = Math.abs(unitsPerSecond);
  if (speed === 0) return 0;
  return Math.max(0.4, Math.min(8, unitsPerCycle / speed));
}

/** The nodes upstream of `nodeId`'s `uv` input, nearest first: Panner, then Texture coordinate. */
export function coordinateChain(graph: EditorShaderGraph, nodeId: string): EditorGraphNode[] {
  const chain: EditorGraphNode[] = [];
  const seen = new Set<string>([nodeId]);
  let current = nodeId;
  for (;;) {
    const edge = graph.edges.find((entry) => entry.to.node === current && entry.to.socket === 'uv');
    if (!edge || seen.has(edge.from.node)) return chain;
    const node = graph.nodes.find((entry) => entry.id === edge.from.node);
    if (!node) return chain;
    chain.push(node);
    seen.add(node.id);
    current = node.id;
  }
}

/** What a texture's coordinates do, one line per node, for the texture's Details. */
export function describeCoordinateChain(chain: readonly EditorGraphNode[], uvSet: number): Array<{ nodeId: string | null; text: string }> {
  if (chain.length === 0) return [{ nodeId: null, text: `UV set ${uvSet + 1}, as the mesh has it` }];
  const lines: Array<{ nodeId: string | null; text: string }> = [];
  // Read from the source outwards, the order the coordinate is built in.
  for (const node of [...chain].reverse()) {
    switch (node.type) {
      case 'texCoord': lines.push({ nodeId: node.id, text: texCoordSummary(node) }); break;
      case 'panner': lines.push({ nodeId: node.id, text: node.speedU === 0 && node.speedV === 0 ? 'Panner, standing still' : `Scrolls ${pannerSpeedLabel(node.speedU, node.speedV)}` }); break;
      case 'rotator': lines.push({ nodeId: node.id, text: node.speed === 0 ? 'Rotator, standing still' : `Spins ${formatAmount(node.speed, 1)}°/s` }); break;
      case 'uvAnimation': lines.push({ nodeId: node.id, text: `Keyframed motion · ${describeLoop(node.duration, node.loop).toLowerCase()}` }); break;
      case 'indirectWarp': lines.push({ nodeId: node.id, text: 'Warped by another texture' }); break;
      default: lines.push({ nodeId: node.id, text: 'Coordinates' });
    }
  }
  return lines;
}

/** The nodes downstream of a coordinate node that actually sample a texture with it. */
export function samplingNodes(graph: EditorShaderGraph, nodeId: string): EditorGraphNode[] {
  const found: EditorGraphNode[] = [];
  const seen = new Set<string>();
  const stack = [nodeId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const edge of graph.edges) {
      if (edge.from.node !== current || edge.to.socket !== 'uv') continue;
      const node = graph.nodes.find((entry) => entry.id === edge.to.node);
      if (!node) continue;
      if (node.type === 'texture' || node.type === 'flipbook') found.push(node);
      else stack.push(node.id);
    }
  }
  return found;
}

/** What a compile made of a coordinate chain: the generator a drawn texture reads it through. */
export interface CompiledCoordinate {
  /**
   * The generator's index. It is also the texture matrix's (`materialPatch.texSrts[index]`, its map
   * mode on `materialPatch.samplers[index]`) and the animation slot's (`animations.texSrt[index]`).
   */
  index: number;
  texGen: GxTexGenDoc;
  /** Whether the matrix is plain, a reflection or a projection. */
  mapMode: GxMapMode;
}

/**
 * The generator behind the first drawn texture a coordinate node feeds (or a texture node itself
 * reads), from the compile's `textureCoordinates`. Null when the node feeds nothing that is drawn.
 */
export function compiledCoordinate(graph: EditorShaderGraph, nodeId: string, compiled: CompiledShader | null): CompiledCoordinate | null {
  const patch = compiled?.materialPatch;
  const bound = compiled?.textureCoordinates;
  if (!compiled?.ok || !patch || !bound) return null;
  const self = graph.nodes.find((node) => node.id === nodeId);
  const targets = self && (self.type === 'texture' || self.type === 'flipbook') ? [self] : samplingNodes(graph, nodeId);
  for (const node of targets) {
    const index = bound[node.id];
    const texGen = index === undefined ? undefined : patch.texGens[index];
    if (index === undefined || !texGen) continue;
    return { index, texGen, mapMode: patch.samplers[index]?.mapMode ?? 'texcoord' };
  }
  return null;
}

/**
 * The motion a compile actually wrote for a coordinate node: the texture-matrix animation behind
 * the first texture the node feeds. It is how a Panner's Details can say "Loops every 12 s" — the
 * compiler picks the length, preferring one the archive already plays. Null when the node feeds
 * nothing that is drawn, or nothing in its chain moves.
 */
export function compiledMotion(graph: EditorShaderGraph, nodeId: string, compiled: CompiledShader | null): GxTexSrtAnimDoc | null {
  const coordinate = compiledCoordinate(graph, nodeId, compiled);
  return coordinate ? (compiled?.animations?.texSrt[coordinate.index] ?? null) : null;
}

/** Average speed of a track over a clip, in units per second. */
export function trackSpeed(track: GxFloatTrackDoc, duration: number): number {
  if (duration <= 0) return 0;
  return ((evaluateTrack(track, duration) - evaluateTrack(track, 0)) * FRAMES_PER_SECOND) / duration;
}

// ---------------------------------------------------------------------------- length

/**
 * A new length for a clip keeps its shape: every key moves proportionally (and a curve's slopes
 * scale to match), so making an animation twice as long plays it at half the speed.
 */
export function rescaleTrack(track: GxFloatTrackDoc, factor: number): GxFloatTrackDoc {
  if (track.kind === 'constant' || factor === 1 || factor <= 0) return track;
  return { kind: 'keys', keys: track.keys.map((key) => ({ frame: Math.round(key.frame * factor), value: key.value, tangent: key.tangent / factor })) };
}

export function rescaleFrames<T extends { frame: number }>(entries: readonly T[], factor: number): T[] {
  if (factor === 1 || factor <= 0) return entries.map((entry) => ({ ...entry }));
  return entries.map((entry) => ({ ...entry, frame: Math.round(entry.frame * factor) }));
}

/** Frames from a seconds field: whole frames, at least one. */
export function secondsToFrames(seconds: number): number {
  return Math.max(1, Math.round(seconds * FRAMES_PER_SECOND));
}

// ---------------------------------------------------------------------------- colour

export type ColorKey = { frame: number; color: GxColor };

/** The colour at `frame`, linear between keys (which is how the compiler bakes it). */
export function colorAtFrame(keys: readonly ColorKey[], frame: number): GxColor {
  if (keys.length === 0) return { r: 0, g: 0, b: 0, a: 1 };
  const sorted = [...keys].sort((a, b) => a.frame - b.frame);
  if (frame <= sorted[0].frame) return { ...sorted[0].color };
  const last = sorted[sorted.length - 1];
  if (frame >= last.frame) return { ...last.color };
  let index = 0;
  while (index < sorted.length - 2 && sorted[index + 1].frame <= frame) index++;
  const a = sorted[index];
  const b = sorted[index + 1];
  const t = b.frame === a.frame ? 1 : (frame - a.frame) / (b.frame - a.frame);
  const mix = (x: number, y: number) => x + (y - x) * t;
  return { r: mix(a.color.r, b.color.r), g: mix(a.color.g, b.color.g), b: mix(a.color.b, b.color.b), a: mix(a.color.a, b.color.a) };
}

function cssColor(color: GxColor): string {
  const channel = (value: number) => Math.max(0, Math.min(255, Math.round(value * 255)));
  return `rgb(${channel(color.r)} ${channel(color.g)} ${channel(color.b)})`;
}

/** A CSS gradient showing the colour over the whole clip, left to right. */
export function gradientCss(keys: readonly ColorKey[], duration: number): string {
  if (keys.length === 0) return 'transparent';
  const sorted = [...keys].sort((a, b) => a.frame - b.frame);
  const stops = sorted.map((key) => `${cssColor(key.color)} ${formatAmount(duration > 0 ? (Math.min(key.frame, duration) / duration) * 100 : 0, 2)}%`);
  if (sorted.length === 1) stops.push(`${cssColor(sorted[0].color)} 100%`);
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

/** Keeps colour keys sorted and inside the clip after an edit. */
export function normalizeColorKeys(keys: readonly ColorKey[], duration: number): ColorKey[] {
  return [...keys]
    .map((key) => ({ frame: Math.max(0, Math.min(duration, Math.round(key.frame))), color: { ...key.color } }))
    .sort((a, b) => a.frame - b.frame);
}

// ---------------------------------------------------------------------------- flipbook

/** Which page of a flipbook shows at `frame`. */
export function flipbookPageAt(frames: readonly GxPatternKeyDoc[], frame: number): number {
  let page = 0;
  for (let index = 0; index < frames.length; index++) if (frames[index].frame <= frame) page = index;
  return page;
}

/** Frames per second when the pages are evenly spaced over the clip, otherwise null. */
export function flipbookRate(frames: readonly GxPatternKeyDoc[], duration: number): number | null {
  if (frames.length === 0 || duration <= 0) return null;
  const step = duration / frames.length;
  const even = frames.every((entry, index) => Math.abs(entry.frame - index * step) < 0.5);
  return even ? Math.round((FRAMES_PER_SECOND / step) * 100) / 100 : null;
}

/** Spaces the pages evenly at `fps` pages per second; the clip becomes exactly one pass. */
export function spaceFlipbook(frames: readonly GxPatternKeyDoc[], fps: number): { frames: GxPatternKeyDoc[]; duration: number } {
  const step = Math.max(1, Math.round(FRAMES_PER_SECOND / Math.max(0.1, fps)));
  return {
    frames: frames.map((entry, index) => ({ ...entry, frame: index * step })),
    duration: Math.max(1, frames.length * step),
  };
}
