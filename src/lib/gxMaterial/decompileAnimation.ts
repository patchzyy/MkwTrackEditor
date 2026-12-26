// Texture coordinates and material animation, read back into nodes.
//
// `decompile.ts` turns the TEV stages into a graph whose texture nodes still name generators by
// index, the way graphs did before coordinates were nodes. This pass gives every texture its
// coordinate chain — a Texture coordinate node when the generator or its static SRT says anything
// beyond "UV set n, untransformed", then a Panner, Rotator or UV animation for the SRT0 entry that
// moves it — turns the textures of a layer with a PAT0 entry into Flipbooks, and the konst / start
// colour reads with a CLR0 entry into Animated colours.
//
// Each chain carries its original encoding as an `encodingTemplate` plus the signature of the
// parameters derived from it, so compiling the untouched graph re-emits the generator, the static
// SRT, the map mode and the SRT0 / PAT0 / CLR0 entry byte for byte. The parameters only have to be
// honest, not exact: a scroll whose tangents are 30% off a constant speed reads as a Panner.

import {
  PANNER_TANGENT_TOLERANCE,
  chainSignature,
  colorTarget,
  classifyTexGen,
  colorSignature,
  createIdentityTexSrt,
  isIdentityTexSrt,
  patternSignature,
  postMatrixFor,
  texGenMatrixFor,
  unpackColor,
  distortionSignature,
  ownedIndirect,
} from './graphAnimation';
import type { CoordinateTemplate, EncodingTemplate } from './graphAnimation';
import { fitColorWave, isWaveBake, type TrackWave } from './graphWave';
import { noDistortionStageFields, readDistortionMatrix, readDistortionStage } from './graphDistortion';
import type { GraphDistortionNode, GraphWaveNode } from './nodes/texture';
import type {
  GraphAnimatedColorNode,
  GraphEdge,
  GraphFlipbookNode,
  GraphNode,
  GraphTexCoordSource,
  GraphUvAnimationNode,
  GxColorAnimDoc,
  GxFloatTrackDoc,
  GxMaterialAnimDoc,
  GxMaterialDoc,
  GxPatternAnimDoc,
  GxTexSrtDoc,
  ShaderGraph,
} from './types';

/** How the chains of one material came out, for the coverage script and the tests. */
export interface AnimationDecompileStats {
  /** Textures / flipbooks whose coordinate is plain "UV set n": no node at all. */
  plain: number;
  /** Chains drawn with friendly nodes only: Texture coordinate (+ Panner / Rotator). */
  friendly: number;
  /** Chains that needed a UV animation for motion that is not a constant speed. */
  keyed: number;
  /** Chains whose Texture coordinate had to say "raw": a generator no friendly kind names. */
  rawSource: number;
  /** Stages naming a generator the material does not have. */
  absent: number;
  panners: number;
  rotators: number;
  uvAnimations: number;
  flipbooks: number;
  animatedColors: number;
  /** `rich` tier only: Animated colours read in Wave mode. */
  colorWaves: number;
  /** `rich` tier only: SRT0 tracks read as a Panner or Rotator on a Wave. */
  trackWaves: number;
  /** `rich` tier only: indirect setups read as Distortion nodes. */
  distortions: number;
}

export function emptyAnimationStats(): AnimationDecompileStats {
  return {
    plain: 0, friendly: 0, keyed: 0, rawSource: 0, absent: 0, panners: 0, rotators: 0, uvAnimations: 0, flipbooks: 0, animatedColors: 0,
    colorWaves: 0, trackWaves: 0, distortions: 0,
  };
}

/**
 * How much the decompiler reads into the file (see the decompile tiers in docs/MATERIAL-NODES-2.md):
 * `rich` adds the recognisers (colour and texture-motion waves, Distortion), `plain` is the reading
 * before them, `literal` the most literal one the format allows.
 */
export type AnimationTier = 'rich' | 'plain' | 'literal';

// ---------------------------------------------------------------------------------------------
// Reading one track
// ---------------------------------------------------------------------------------------------

type TrackShape =
  | { kind: 'still'; value: number }
  | { kind: 'linear'; start: number; delta: number }
  | { kind: 'other' };

/**
 * What a float track does over a clip of `duration` frames: stays put, moves at a constant speed
 * over the whole loop (a Panner's or Rotator's), or anything else.
 *
 * "Constant speed" is lenient where retail files are sloppy and strict where they mean something
 * else: the keys must lie on one straight line from frame 0 to the end of the loop (one frame
 * either way, a common exporter off-by-one), and every tangent must be within
 * `PANNER_TANGENT_TOLERANCE` of that line's slope. Tangent-0 keys are an ease in / out, not a scroll.
 */
export function classifyTrack(track: GxFloatTrackDoc | undefined, duration: number, loop: boolean): TrackShape {
  if (!track) return { kind: 'still', value: 0 };
  if (track.kind === 'constant') return { kind: 'still', value: track.value };
  const keys = track.keys;
  if (keys.length === 0) return { kind: 'other' };
  const first = keys[0];
  if (keys.length === 1) return { kind: 'still', value: first.value };
  const flat = keys.every((key) => key.value === first.value && key.tangent === 0);
  if (flat) return { kind: 'still', value: first.value };
  if (!loop || duration < 1) return { kind: 'other' };
  const last = keys[keys.length - 1];
  if (Math.abs(first.frame) > 1e-6 || Math.abs(last.frame - duration) > 1 + 1e-6) return { kind: 'other' };
  const delta = last.value - first.value;
  const span = last.frame - first.frame;
  if (delta === 0 || span <= 0) return { kind: 'other' };
  const slope = delta / span;
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index];
    if (index > 0 && key.frame <= keys[index - 1].frame) return { kind: 'other' };
    const onLine = first.value + slope * (key.frame - first.frame);
    if (Math.abs(onLine - key.value) > 1e-4 * Math.abs(delta) + 1e-7) return { kind: 'other' };
    if (Math.abs(key.tangent / slope - 1) > PANNER_TANGENT_TOLERANCE + 1e-3) return { kind: 'other' };
  }
  return { kind: 'linear', start: first.value, delta };
}

// ---------------------------------------------------------------------------------------------
// The pass
// ---------------------------------------------------------------------------------------------

type SrtComponent = 'scaleS' | 'scaleT' | 'rotation' | 'translateS' | 'translateT';

interface Builder {
  nodes: GraphNode[];
  edges: GraphEdge[];
  next: number;
}

function nextId(builder: Builder): string {
  return `uv${builder.next++}`;
}

function link(builder: Builder, from: string, to: string, socket = 'uv'): void {
  builder.edges.push({ id: `u${builder.edges.length}`, from: { node: from, socket: 'uv' }, to: { node: to, socket } });
}

/**
 * Adds coordinate chains, flipbooks and animated colours to a TEV-only decompiled graph. With
 * `literal`, every chain is drawn as plainly as the format allows — a raw Texture coordinate and
 * one UV animation holding every track — which is the fallback when the friendly reading would
 * not compile back exactly.
 */
export function addAnimationNodes(
  graph: ShaderGraph,
  material: GxMaterialDoc,
  animations: GxMaterialAnimDoc,
  tier: AnimationTier | boolean = 'plain',
): { graph: ShaderGraph; stats: AnimationDecompileStats } {
  const mode: AnimationTier = tier === true ? 'literal' : tier === false ? 'plain' : tier;
  const literal = mode === 'literal';
  const rich = mode === 'rich';
  const stats = emptyAnimationStats();
  const builder: Builder = { nodes: [], edges: [...graph.edges], next: 0 };
  const taken = new Set(graph.nodes.map((node) => node.id));
  while (taken.has(`uv${builder.next}`)) builder.next++;

  for (const original of graph.nodes) {
    // A copy: the chains below rewrite a texture's `texCoord`, and the caller may try again.
    let node: GraphNode = { ...original };
    if (node.type === 'texture') {
      const pattern = animations.pattern?.[node.sampler] ?? null;
      if (pattern) {
        node = flipbookFor(node, pattern, material);
        stats.flipbooks++;
      }
    } else if (node.type === 'constant' || node.type === 'register') {
      const converted = animatedColorFor(node, animations, rich);
      if (converted) {
        node = converted;
        stats.animatedColors++;
        if (converted.wave) stats.colorWaves++;
      }
    }
    builder.nodes.push(node);
  }

  // The graph owns every layer's PAT0 and every konst / start colour's CLR0: no node, no animation.
  // One no stage reads (a layer only a verbatim or indirect stage samples, a colour nothing reads)
  // still gets its card, unwired and marked `unusedResult`, so deleting that card removes it.
  const flipbookLayers = new Set(builder.nodes.filter((node) => node.type === 'flipbook').map((node) => (node as GraphFlipbookNode).sampler));
  (animations.pattern ?? []).forEach((pattern, layer) => {
    if (!pattern || flipbookLayers.has(layer)) return;
    const flipbook = flipbookFor({ id: unusedId(builder, taken), type: 'texture', sampler: layer, texCoord: 0, x: 0, y: 0 }, pattern, material);
    flipbook.unusedResult = true;
    builder.nodes.push(flipbook);
    stats.flipbooks++;
  });
  const colorTargets = new Set(builder.nodes.filter((node) => node.type === 'animatedColor').map((node) => colorTarget(node as GraphAnimatedColorNode)));
  (animations.color ?? []).forEach((entry, target) => {
    if (!entry || target < 4 || target > 10 || colorTargets.has(target)) return;
    const source: GraphNode = target >= 7
      ? { id: unusedId(builder, taken), type: 'constant', slot: target - 7, x: 0, y: 0 }
      : { id: unusedId(builder, taken), type: 'register', slot: target - 4, x: 0, y: 0 };
    const animated = animatedColorFor(source as Extract<GraphNode, { type: 'constant' | 'register' }>, animations, rich)!;
    animated.unusedResult = true;
    builder.nodes.push(animated);
    stats.animatedColors++;
    if (animated.wave) stats.colorWaves++;
  });

  // Distortions: the canonical indirect setups, read off the stages that sample the textures.
  const distortionOf = rich ? recogniseDistortions(builder, material, taken) : new Map<string, GraphDistortionNode>();
  stats.distortions = new Set(distortionOf.values()).size;

  // Coordinate chains: one per generator, fanned out to every card that reads it, so the copies of
  // a texture the layout put beside two far-apart steps still move as one.
  const shared = new Map<number, string>();
  for (const node of [...builder.nodes]) {
    if ((node.type !== 'texture' && node.type !== 'flipbook') || node.unusedResult) continue;
    buildChain(builder, node, material, animations, literal, rich, stats, shared);
    const distortion = distortionOf.get(node.id);
    if (!distortion) continue;
    // The Distortion sits between the texture's chain and the texture.
    const into = builder.edges.find((edge) => edge.to.node === node.id && edge.to.socket === 'uv');
    if (into) into.to = { node: distortion.id, socket: 'uv' };
    builder.edges.push({ id: `u${builder.edges.length}`, from: { node: distortion.id, socket: 'uv' }, to: { node: node.id, socket: 'uv' } });
  }
  // Each Distortion's map reads through a chain of its own (a scrolling map is a Panner here).
  for (const distortion of new Set(distortionOf.values())) {
    builder.nodes.push(distortion);
    buildChain(builder, distortion, material, animations, literal, rich, stats, shared, 'mapUv');
  }
  return { graph: { ...graph, nodes: builder.nodes, edges: builder.edges }, stats };
}

/**
 * Reads the canonical indirect setups (`readDistortionStage`) as Distortion nodes, one per texture
 * card a distorted stage samples, and clears the indirect fields from the stage templates of that
 * stage's nodes so the Distortion is the only thing saying it. Conservative: a card two stages read
 * with different setups, or an indirect stage or matrix that something else also reads, is left in
 * the stage template exactly as before.
 */
function recogniseDistortions(builder: Builder, material: GxMaterialDoc, taken: Set<string>): Map<string, GraphDistortionNode> {
  const result = new Map<string, GraphDistortionNode>();
  if (material.indTexStages.length === 0) return result;
  const owned = ownedIndirect(material, { version: 2, nodes: [], edges: [] });
  const groupOf = (id: string) => {
    const match = /^s(\d+)[ca][a-z]*$/.exec(id);
    return match ? Number(match[1]) : null;
  };
  // Which stages read each texture card.
  const readers = new Map<string, Set<number>>();
  for (const edge of builder.edges) {
    const group = groupOf(edge.to.node);
    if (group === null) continue;
    const from = builder.nodes.find((node) => node.id === edge.from.node);
    if (from?.type !== 'texture' && from?.type !== 'flipbook') continue;
    const set = readers.get(from.id) ?? new Set<number>();
    set.add(group);
    readers.set(from.id, set);
  }
  const readings = material.tevStages.map((stage) => readDistortionStage(stage, material));
  const key = (index: number) => {
    const reading = readings[index];
    return reading ? `${reading.indStage}|${reading.matrixSlot}|${reading.centered}` : 'none';
  };
  const recognised = new Set<number>();
  let next = 0;
  for (const [card, stages] of readers) {
    const list = [...stages];
    const reading = readings[list[0]];
    if (!reading || !list.every((index) => key(index) === key(list[0]))) continue;
    if (!owned.stages.has(reading.indStage) || !owned.matrices.has(reading.matrixSlot)) continue;
    const stageDoc = material.indTexStages[reading.indStage];
    const matrix = material.indMatrices[reading.matrixSlot];
    while (taken.has(`dist${next}`)) next++;
    const id = `dist${next++}`;
    taken.add(id);
    const strength = readDistortionMatrix(matrix);
    const node: GraphDistortionNode = {
      id, type: 'distortion', x: 0, y: 0,
      sampler: stageDoc.texMap, texCoord: stageDoc.texCoordId,
      strengthU: strength.strengthU, strengthV: strength.strengthV, angle: strength.angle, centered: reading.centered,
    };
    const template: EncodingTemplate = {
      indirect: {
        sig: distortionSignature(node),
        indStage: reading.indStage,
        stageDoc: { ...stageDoc },
        matrixSlot: reading.matrixSlot,
        matrix: { m: [...matrix.m] as typeof matrix.m, scaleExp: matrix.scaleExp },
      },
    };
    node.encodingTemplate = template;
    result.set(card, node);
    for (const index of list) recognised.add(index);
  }
  // The Distortion says it now; the templates stop saying it.
  const cleared = noDistortionStageFields();
  for (const node of builder.nodes) {
    const group = groupOf(node.id);
    if (group === null || !recognised.has(group) || !node.stageTemplate) continue;
    node.stageTemplate = { ...node.stageTemplate, ...cleared };
  }
  return result;
}
/** A fresh id for a card no stage reads. */
function unusedId(builder: Builder, taken: Set<string>): string {
  let index = builder.nodes.length;
  while (taken.has(`anim${index}`) || builder.nodes.some((node) => node.id === `anim${index}`)) index++;
  taken.add(`anim${index}`);
  return `anim${index}`;
}

/** A texture card whose layer has a PAT0 entry, as a Flipbook carrying the entry as its template. */
function flipbookFor(node: Extract<GraphNode, { type: 'texture' }>, pattern: GxPatternAnimDoc, material: GxMaterialDoc): GraphFlipbookNode {
  const flipbook: GraphFlipbookNode = {
    id: node.id, type: 'flipbook', x: node.x, y: node.y, sampler: node.sampler, texCoord: node.texCoord,
    duration: pattern.duration, loop: pattern.loop, frames: pattern.keys.map((key) => ({ ...key })),
  };
  if (node.label !== undefined) flipbook.label = node.label;
  const layer = material.samplers[node.sampler];
  const template: EncodingTemplate = {
    pattern: { sig: patternSignature(flipbook), entry: JSON.parse(JSON.stringify(pattern)), texture: layer?.texture ?? '', palette: layer?.palette ?? '' },
  };
  flipbook.encodingTemplate = template;
  return flipbook;
}

/** A konst or start colour read whose slot has a CLR0 entry, as an Animated colour. */
function animatedColorFor(node: Extract<GraphNode, { type: 'constant' | 'register' }>, animations: GxMaterialAnimDoc, rich = false): GraphAnimatedColorNode | null {
  let target: GraphAnimatedColorNode['target'];
  if (node.type === 'register') {
    target = { kind: 'register', slot: Math.max(0, Math.min(2, node.slot)) };
  } else {
    const sel = node.colorSel ?? node.alphaSel;
    // The eight hardware fractions are not a konst colour, so nothing animates them.
    if (sel !== undefined && sel < 0x0c) return null;
    target = { kind: 'konst', slot: Math.max(0, Math.min(3, node.slot)) };
  }
  const index = target.kind === 'konst' ? 7 + target.slot : 4 + target.slot;
  const entry = animations.color?.[index] ?? null;
  if (!entry) return null;
  const mask = entry.mask >>> 0;
  const animated: GraphAnimatedColorNode = {
    id: node.id, type: 'animatedColor', x: node.x, y: node.y, target,
    duration: entry.duration, loop: entry.loop, keys: colorKeys(entry),
    animateRgb: (mask & 0xffffff00) >>> 0 !== 0xffffff00, animateAlpha: (mask & 0xff) !== 0xff,
  };
  // A fade between two colours by a sine (or back and forth in straight lines) reads as Wave mode.
  const wave = rich ? fitColorWave(entry) : null;
  if (wave) {
    animated.keys = [{ frame: 0, color: wave.low }, { frame: entry.duration, color: wave.high }];
    animated.wave = wave.params;
  }
  if (node.label !== undefined) animated.label = node.label;
  if (node.type === 'constant') {
    if (node.colorSel !== undefined) animated.colorSel = node.colorSel;
    if (node.alphaSel !== undefined) animated.alphaSel = node.alphaSel;
  }
  const template: EncodingTemplate = { color: { sig: colorSignature(animated), entry: JSON.parse(JSON.stringify(entry)) } };
  animated.encodingTemplate = template;
  return animated;
}

/**
 * The fewest keys that redraw a CLR0 table: greedy straight runs, each extended while linear
 * interpolation stays within one step (of 255) of every frame on the channels the mask animates.
 */
export function colorKeys(entry: GxColorAnimDoc): Array<{ frame: number; color: GraphAnimatedColorNode['keys'][number]['color'] }> {
  const frames = entry.frames ?? [];
  if (entry.constant || frames.length <= 1) return [{ frame: 0, color: unpackColor(frames[0] ?? 0) }];
  const mask = entry.mask >>> 0;
  const channels = [24, 16, 8, 0].filter((shift) => ((mask >>> shift) & 0xff) !== 0xff);
  const byte = (value: number, shift: number) => (value >>> shift) & 0xff;
  const fits = (from: number, to: number): boolean => {
    for (let frame = from + 1; frame < to; frame++) {
      const t = (frame - from) / (to - from);
      for (const shift of channels) {
        const a = byte(frames[from], shift);
        const b = byte(frames[to], shift);
        if (Math.abs(Math.round(a + (b - a) * t) - byte(frames[frame], shift)) > 1) return false;
      }
    }
    return true;
  };
  const keys = [0];
  let at = 0;
  while (at < frames.length - 1) {
    let reach = at + 1;
    for (let to = at + 2; to < frames.length; to++) {
      if (!fits(at, to)) break;
      reach = to;
    }
    keys.push(reach);
    at = reach;
  }
  return keys.map((frame) => ({ frame, color: unpackColor(frames[frame]) }));
}

function buildChain(
  builder: Builder,
  consumer: Extract<GraphNode, { type: 'texture' | 'flipbook' }> | GraphDistortionNode,
  material: GxMaterialDoc,
  animations: GxMaterialAnimDoc,
  literal: boolean,
  rich: boolean,
  stats: AnimationDecompileStats,
  shared: Map<number, string>,
  socket = 'uv',
): void {
  const index = consumer.texCoord;
  const holderTemplate = (template: CoordinateTemplate, holder: GraphNode) => {
    const existing = (holder as { encodingTemplate?: EncodingTemplate }).encodingTemplate ?? {};
    (holder as { encodingTemplate?: EncodingTemplate }).encodingTemplate = { ...existing, coord: template };
  };

  if (index < 0 || index >= material.texGens.length) {
    // The stage names a generator the material does not have. Keep naming it, write nothing.
    holderTemplate({ sig: chainSignature([], consumer), index, absent: true }, consumer);
    stats.absent++;
    return;
  }

  const texGen = material.texGens[index];
  const hasLayer = index < material.samplers.length;
  const srt: GxTexSrtDoc = hasLayer ? material.texSrts[index] : createIdentityTexSrt();
  const mapMode = hasLayer ? material.samplers[index].mapMode : 'texcoord';
  const entry = animations.texSrt?.[index] ?? null;
  const canonicalMatrices = texGen.matrix === texGenMatrixFor(mapMode, index) && texGen.postMatrix === postMatrixFor(index);
  const friendlySource = classifyTexGen(texGen, mapMode);
  const source: GraphTexCoordSource = literal ? { kind: 'raw', texGen: { ...texGen }, mapMode } : friendlySource;
  const template: CoordinateTemplate = {
    sig: '',
    index,
    texGen: { ...texGen },
    texSrt: hasLayer ? { ...srt } : null,
    mapMode: hasLayer ? mapMode : null,
    entry: entry ? JSON.parse(JSON.stringify(entry)) : null,
    sourceKind: source.kind,
  };

  // Plain "UV set n": nothing to draw, the texture's own UV set says it.
  if (!literal && entry === null && source.kind === 'uvSet' && canonicalMatrices && isIdentityTexSrt(srt) && mapMode === 'texcoord') {
    consumer.texCoord = source.set;
    template.sig = chainSignature([], consumer);
    holderTemplate(template, consumer);
    stats.plain++;
    return;
  }

  // Another card already reads this generator: wire it from the same chain.
  const existing = shared.get(index);
  if (existing !== undefined) {
    link(builder, existing, consumer.id, socket);
    consumer.texCoord = source.kind === 'uvSet' ? source.set : 0;
    return;
  }

  // What each SRT component does, and so its static value: what is on screen when it stands still.
  const components: SrtComponent[] = ['scaleS', 'scaleT', 'rotation', 'translateS', 'translateT'];
  const shapes = new Map<SrtComponent, TrackShape>();
  for (const component of components) {
    if (!entry) shapes.set(component, { kind: 'still', value: srt[component] });
    else if (literal) shapes.set(component, { kind: 'other' });
    else shapes.set(component, classifyTrack(entry[component], entry.duration, entry.loop));
  }
  // `rich`: a swing that is exactly a baked wave reads as a Panner or Rotator on a Wave.
  const waves = new Map<SrtComponent, TrackWave>();
  if (rich && entry) {
    for (const component of ['rotation', 'translateS', 'translateT'] as const) {
      if (shapes.get(component)!.kind !== 'other') continue;
      const wave = isWaveBake(entry[component], entry.duration, entry.loop);
      if (wave) waves.set(component, wave);
    }
  }
  const staticOf = (component: SrtComponent): number => {
    const wave = waves.get(component);
    if (wave) return wave.range.min;
    const shape = shapes.get(component)!;
    return shape.kind === 'still' ? shape.value : shape.kind === 'linear' ? shape.start : srt[component];
  };

  const chain: GraphNode[] = [];
  const base: GraphNode = {
    id: nextId(builder), type: 'texCoord', x: 0, y: 0, source,
    tilingU: staticOf('scaleS'), tilingV: staticOf('scaleT'),
    offsetU: staticOf('translateS'), offsetV: staticOf('translateT'),
    rotation: staticOf('rotation'),
  };
  chain.push(base);

  if (entry) {
    const shape = (component: SrtComponent) => shapes.get(component)!;
    const keyed = components.filter((component) => shape(component).kind === 'other' && !waves.has(component));
    if (keyed.length > 0) {
      const tracks: GraphUvAnimationNode['tracks'] = {};
      const names: Record<SrtComponent, keyof GraphUvAnimationNode['tracks']> = {
        scaleS: 'scaleU', scaleT: 'scaleV', rotation: 'rotation', translateS: 'offsetU', translateT: 'offsetV',
      };
      for (const component of keyed) tracks[names[component]] = JSON.parse(JSON.stringify(entry[component]));
      chain.push({ id: nextId(builder), type: 'uvAnimation', x: 0, y: 0, duration: entry.duration, loop: entry.loop, tracks });
      stats.uvAnimations++;
    }
    const waveNode = (wave: TrackWave): GraphWaveNode => {
      stats.trackWaves++;
      return { id: nextId(builder), type: 'wave', x: 0, y: 0, ...wave.params, min: 0, max: 1 };
    };
    const rotationWave = waves.get('rotation');
    if (rotationWave) {
      chain.push(waveNode(rotationWave));
      chain.push({ id: nextId(builder), type: 'rotator', x: 0, y: 0, speed: rotationWave.range.max - rotationWave.range.min });
      stats.rotators++;
    }
    for (const component of ['translateS', 'translateT'] as const) {
      const wave = waves.get(component);
      if (!wave) continue;
      const span = wave.range.max - wave.range.min;
      chain.push(waveNode(wave));
      chain.push({ id: nextId(builder), type: 'panner', x: 0, y: 0, speedU: component === 'translateS' ? span : 0, speedV: component === 'translateT' ? span : 0 });
      stats.panners++;
    }
    const rotation = shape('rotation');
    if (rotation.kind === 'linear') {
      chain.push({ id: nextId(builder), type: 'rotator', x: 0, y: 0, speed: (rotation.delta / entry.duration) * 60 });
      stats.rotators++;
    }
    const u = shape('translateS');
    const v = shape('translateT');
    if (u.kind === 'linear' || v.kind === 'linear') {
      chain.push({
        id: nextId(builder), type: 'panner', x: 0, y: 0,
        speedU: u.kind === 'linear' ? (u.delta / entry.duration) * 60 : 0,
        speedV: v.kind === 'linear' ? (v.delta / entry.duration) * 60 : 0,
      });
      stats.panners++;
    }
    if (keyed.length > 0) stats.keyed++;
    else stats.friendly++;
  } else {
    stats.friendly++;
  }
  if (source.kind === 'raw') stats.rawSource++;

  for (const node of chain) builder.nodes.push(node);
  // Coordinates flow node to node; a Wave drives the clock of the mover after it.
  let previous: GraphNode | null = null;
  let clock: GraphNode | null = null;
  for (const node of chain) {
    if (node.type === 'wave') {
      clock = node;
      continue;
    }
    if (previous) link(builder, previous.id, node.id);
    if (clock) {
      builder.edges.push({ id: `u${builder.edges.length}`, from: { node: clock.id, socket: 'out' }, to: { node: node.id, socket: 'time' } });
      clock = null;
    }
    previous = node;
  }
  link(builder, previous!.id, consumer.id, socket);
  shared.set(index, previous!.id);
  consumer.texCoord = source.kind === 'uvSet' ? source.set : 0;
  template.sig = chainSignature(chain, consumer);
  if (base.type === 'texCoord') {
    template.params = { tilingU: base.tilingU, tilingV: base.tilingV, offsetU: base.offsetU, offsetV: base.offsetV, rotation: base.rotation };
  }
  holderTemplate(template, base);
}
