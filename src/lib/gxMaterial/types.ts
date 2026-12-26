// Material editor contract.
//
// The material editor lets a user author a Mario Kart Wii material: its textures (samplers),
// texture-coordinate generators, lighting channels, the TEV combiner stages that make up the
// "shader", and the fixed-function state around it (blend, alpha test, depth, cull). This file
// is the boundary between the two halves of the feature:
//
//   - `src/lib/gxMaterial/` implements everything below on top of the BRRES writer in
//     `src/lib/brres/`: decode a material out of an MDL0, encode it back, keep the archive
//     consistent (shared shaders, texture link table, sampler tables), and compile / decompile
//     the node graph.
//   - `src/ui/material/` renders the graph editor, the inspector, the stage table and the live
//     preview. It never touches MDL0 bytes directly and never implements TEV semantics itself.
//
// Numeric fields use the GX enums from the vendored noclip renderer (`gx_enum.ts`) so the UI,
// the encoder and the renderer's own material parser all agree on values. The BRRES material
// layout being targeted is MDL0 version 11 (what every Mario Kart Wii course and object ships).
//
// Everything here is plain data: JSON-serialisable, no classes, no methods, so documents can be
// put in the editor history, diffed, and stored in IndexedDB.

import type * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';

// ---------------------------------------------------------------------------------------------
// Material document
// ---------------------------------------------------------------------------------------------

/** 0..1 floats. Colors are stored unpremultiplied. */
export interface GxColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** `s10` TEV color register value, -1024..1023 per channel (the hardware range). */
export interface GxColorS10 {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** A texture slot on the material. Index in `GxMaterialDoc.samplers` is the `GX.TexMapID`. */
export interface GxSamplerDoc {
  /** TEX0 name in the same BRRES (`Textures(NW4R)`). */
  texture: string;
  /** PLT0 name for paletted textures, or `''`. */
  palette: string;
  wrapS: GX.WrapMode;
  wrapT: GX.WrapMode;
  minFilter: GX.TexFilter;
  magFilter: GX.TexFilter;
  /** LOD bias, -4..3.99 in game units. */
  lodBias: number;
  maxAnisotropy: GX.Anisotropy;
  biasClamp: boolean;
  edgeLod: boolean;
  /** Layer "type" byte the game stores next to the sampler; keep whatever was there. */
  mapMode: GxMapMode;
  /**
   * Palette (TLUT) slot the layer binds. Almost always 0; a few retail layers use 1. The decoder
   * always fills it in, and the encoder keeps whatever was stored when it is left undefined.
   */
  tlutId?: number;
}

/** How a layer's texture matrix is driven. Matches `MapMode` in the vendored `brres.ts`. */
export type GxMapMode = 'texcoord' | 'envCamera' | 'projection' | 'envLight' | 'envSpec';

/** Per-layer texture SRT and matrix mode, applied to `texGens[i]` for the same `i`. */
export interface GxTexSrtDoc {
  scaleS: number;
  scaleT: number;
  /** Degrees. */
  rotation: number;
  translateS: number;
  translateT: number;
  /** Which camera (`SCN0`) an env/projection matrix refers to, or -1. */
  refCamera: number;
  refLight: number;
}

export type GxTexMatrixMode = 'maya' | 'xsi' | 'max';

/** One texture-coordinate generator (XF). Index is the `GX.TexCoordID`. */
export interface GxTexGenDoc {
  type: GX.TexGenType;
  source: GX.TexGenSrc;
  matrix: GX.TexGenMatrix;
  normalize: boolean;
  postMatrix: GX.PostTexGenMatrix;
}

/** One lighting channel (color + alpha halves). Index 0/1 is the `GX.ColorChannelID` pair. */
export interface GxChannelDoc {
  /** Material color, used when `colorMaterialSource` is `REG`. */
  materialColor: GxColor;
  /** Ambient color, used when `colorAmbientSource` is `REG`. */
  ambientColor: GxColor;
  color: GxChannelControlDoc;
  alpha: GxChannelControlDoc;
}

export interface GxChannelControlDoc {
  lightingEnabled: boolean;
  materialSource: GX.ColorSrc;
  ambientSource: GX.ColorSrc;
  /** Bitmask of the 8 scene lights. */
  litMask: number;
  diffuseFunction: GX.DiffuseFunction;
  attenuationFunction: GX.AttenuationFunction;
}

/** One TEV stage. Mirrors noclip's `TevStage` field for field, minus renderer-only extras. */
export interface GxTevStageDoc {
  colorInA: GX.CC;
  colorInB: GX.CC;
  colorInC: GX.CC;
  colorInD: GX.CC;
  colorOp: GX.TevOp;
  colorBias: GX.TevBias;
  colorScale: GX.TevScale;
  colorClamp: boolean;
  colorRegId: GX.Register;

  alphaInA: GX.CA;
  alphaInB: GX.CA;
  alphaInC: GX.CA;
  alphaInD: GX.CA;
  alphaOp: GX.TevOp;
  alphaBias: GX.TevBias;
  alphaScale: GX.TevScale;
  alphaClamp: boolean;
  alphaRegId: GX.Register;

  texCoordId: GX.TexCoordID;
  texMap: GX.TexMapID;
  channelId: GX.RasColorChannelID;
  konstColorSel: GX.KonstColorSel;
  konstAlphaSel: GX.KonstAlphaSel;
  /** 0..3, index into `GxMaterialDoc.swapTables`. */
  rasSwapTable: number;
  texSwapTable: number;

  indTexStage: GX.IndTexStageID;
  indTexFormat: GX.IndTexFormat;
  indTexBiasSel: GX.IndTexBiasSel;
  indTexAlphaSel: GX.IndTexAlphaSel;
  indTexMatrix: GX.IndTexMtxID;
  indTexWrapS: GX.IndTexWrap;
  indTexWrapT: GX.IndTexWrap;
  indTexAddPrev: boolean;
  indTexUseOrigLOD: boolean;
}

/** `[r, g, b, a]` as `GX.TevColorChan` values. */
export type GxSwapTableDoc = [GX.TevColorChan, GX.TevColorChan, GX.TevColorChan, GX.TevColorChan];

export interface GxIndTexStageDoc {
  texCoordId: GX.TexCoordID;
  texMap: GX.TexMapID;
  scaleS: GX.IndTexScale;
  scaleT: GX.IndTexScale;
}

/**
 * 2x3 indirect matrix (row-major, `[a b c; d e f]`) plus its power-of-two scale exponent.
 *
 * `m` holds the *effective* coefficients, i.e. the 11-bit signed hardware values already
 * multiplied by `2 ** scaleExp`. The hardware stores a 6-bit exponent field biased by 27, so
 * `scaleExp` runs -27..36 and the encoder recovers the integer coefficients exactly.
 */
export interface GxIndMatrixDoc {
  m: [number, number, number, number, number, number];
  scaleExp: number;
}

export interface GxAlphaTestDoc {
  compareA: GX.CompareType;
  referenceA: number;
  op: GX.AlphaOp;
  compareB: GX.CompareType;
  referenceB: number;
}

export interface GxBlendDoc {
  mode: GX.BlendMode;
  srcFactor: GX.BlendFactor;
  dstFactor: GX.BlendFactor;
  logicOp: GX.LogicOp;
  /** Whether the "constant alpha" (dst alpha) register is enabled, and its value 0..1. */
  constantAlphaEnabled: boolean;
  constantAlpha: number;
}

export interface GxDepthDoc {
  test: boolean;
  func: GX.CompareType;
  write: boolean;
  /** `zCompLoc`: compare before texturing (true) or after (false). */
  compareBeforeTexture: boolean;
}

/**
 * Everything the MDL0 stores for one material, in editable form. Array lengths are the live
 * counts, not the hardware maximums: `samplers.length` is the number of layers (<= 8),
 * `tevStages.length` the number of stages (<= 16), `indTexStages.length` <= 4,
 * `texGens.length` <= 8 and `channels.length` <= 2.
 */
export interface GxMaterialDoc {
  name: string;
  /** Draw in the translucent pass (`DrawXlu`) instead of the opaque pass. */
  translucent: boolean;
  cullMode: GX.CullMode;
  /** SCN0 light set index, or -1. */
  lightSetIndex: number;
  /** SCN0 fog index, or -1. */
  fogIndex: number;
  texMatrixMode: GxTexMatrixMode;

  samplers: GxSamplerDoc[];
  /** One per sampler, same index. */
  texSrts: GxTexSrtDoc[];
  texGens: GxTexGenDoc[];
  channels: GxChannelDoc[];

  /** TEV color registers C0..C2 (`GX.Register.REG0..REG2`) initial values. */
  colorRegisters: [GxColorS10, GxColorS10, GxColorS10];
  /** Konst colors K0..K3. */
  konstColors: [GxColor, GxColor, GxColor, GxColor];
  swapTables: [GxSwapTableDoc, GxSwapTableDoc, GxSwapTableDoc, GxSwapTableDoc];
  tevStages: GxTevStageDoc[];
  indTexStages: GxIndTexStageDoc[];
  indMatrices: [GxIndMatrixDoc, GxIndMatrixDoc, GxIndMatrixDoc];

  alphaTest: GxAlphaTestDoc;
  blend: GxBlendDoc;
  depth: GxDepthDoc;
}

// ---------------------------------------------------------------------------------------------
// Locating materials inside an archive
// ---------------------------------------------------------------------------------------------

/** Where a material lives. `archivePath` is the path inside the track (`./course_model.brres`). */
export interface GxMaterialRef {
  archivePath: string;
  modelName: string;
  materialName: string;
}

export interface GxMaterialSummary extends GxMaterialRef {
  index: number;
  translucent: boolean;
  /** Layer texture names, for the outliner. */
  textures: string[];
  stageCount: number;
  /** Names of the other materials that share this material's TEV shader block. */
  sharedShaderWith: string[];
  /** Mesh (shape) names drawn with this material. */
  meshes: string[];
  /**
   * Which of the archive's animation files have an entry for this material: a moving texture
   * coordinate (SRT0), a flipbook (PAT0), a changing colour (CLR0). Entries are keyed by material
   * name only, so a same-named material in another model of the archive reports the same.
   */
  animated?: { uv: boolean; flipbook: boolean; color: boolean };
}

export interface GxTextureSummary {
  name: string;
  width: number;
  height: number;
  format: GX.TexFormat;
  mipCount: number;
  /** Materials in the same archive that sample it. */
  usedBy: string[];
}

export interface GxModelMaterials {
  modelName: string;
  materials: GxMaterialSummary[];
}

export interface GxArchiveMaterials {
  archivePath: string;
  models: GxModelMaterials[];
  textures: GxTextureSummary[];
}

// ---------------------------------------------------------------------------------------------
// Library API (implemented by `src/lib/gxMaterial/`)
// ---------------------------------------------------------------------------------------------

/** Lists every model, material and texture in a BRRES. Cheap; no display-list decoding. */
export type ListArchiveMaterials = (archivePath: string, brres: Uint8Array) => GxArchiveMaterials;

/** Decodes one material (header, samplers, display lists, shared TEV block) into a document. */
export type DecodeMaterial = (brres: Uint8Array, modelName: string, materialName: string) => GxMaterialDoc;

export interface ApplyMaterialOptions {
  /**
   * When the material's TEV shader block is shared with other materials and the TEV part of
   * `doc` differs from what is stored, `'clone'` gives this material its own shader block and
   * `'shared'` rewrites the shared block (changing every material that uses it). Default `'clone'`.
   */
  sharedShader?: 'clone' | 'shared';
}

export interface ApplyMaterialResult {
  /** old draw index to new draw index, when the material changed pass */
  indexMap?: number[];
  /** The whole archive, rewritten. Byte-identical to the input when `doc` matches what was stored. */
  brres: Uint8Array;
  /** Anything the encoder had to change or drop, in user-facing words. */
  warnings: string[];
  /** Materials whose rendering changed as a result (includes `materialName`). */
  affectedMaterials: string[];
}

export function composeDrawIndices(first?: number[], second?: number[]): number[] | undefined {
  if (!first || !second) return first ?? second;
  return first.map(index => second[index] ?? index);
}

/**
 * Writes `doc` back over the named material and returns the rewritten archive. Handles: growing
 * or shrinking the sampler / texgen / stage counts (relocating the material block when it no
 * longer fits), the MDL0 texture-link table, the MDL0 header counts, shared shader blocks, and
 * renaming when `doc.name` differs. Throws `GxMaterialError` when `doc` is out of hardware range.
 */
export type ApplyMaterial = (
  brres: Uint8Array,
  modelName: string,
  materialName: string,
  doc: GxMaterialDoc,
  options?: ApplyMaterialOptions,
) => ApplyMaterialResult;

export interface AddTextureOptions {
  name: string;
  format: GX.TexFormat;
  width: number;
  height: number;
  mipCount: number;
  /** Encoded GX texel data for every mip level, as produced by `encodeTex0Data`. */
  data: Uint8Array;
}

/** Adds (or replaces, when the name exists) a TEX0 in the archive. Returns the rewritten archive. */
export type AddTexture = (brres: Uint8Array, texture: AddTextureOptions) => Uint8Array;

/** Removes a TEX0 nobody samples. Throws `GxMaterialError` if a material still uses it. */
export type RemoveTexture = (brres: Uint8Array, name: string) => Uint8Array;

export class GxMaterialError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'GxMaterialError';
  }
}

// ---------------------------------------------------------------------------------------------
// Material animations (SRT0 / PAT0 / CLR0)
// ---------------------------------------------------------------------------------------------
//
// Mario Kart Wii animates materials with three archive-level file kinds, each a dictionary of
// per-material entries:
//
//   - SRT0 ("AnmTexSrt(NW4R)"): per texture matrix, keyframed scale / rotation / translation.
//     This is every scrolling road, flowing river and spinning fan.
//   - PAT0 ("AnmTexPat(NW4R)"): per layer, which texture (and palette) is bound from which frame.
//     A flipbook.
//   - CLR0 ("AnmClr(NW4R)"): per material colour (lighting material / ambient colours, the start
//     colours C0..C2, the konst colours K0..K3), one baked RGBA8 value per frame.
//
// One file holds many materials, and every entry in a file shares that file's length and loop
// mode. The editor never shows any of this: the shader graph's coordinate nodes (`texCoord`,
// `panner`, `rotator`, `uvAnimation`), `flipbook` and `animatedColor` are the authoring model, and
// `GxMaterialAnimDoc` is the plain-data view of everything those files hold for *one* material,
// which the library reads out of an archive and writes back into it.
//
// Frames are game frames: 60 per second.

/** One Hermite key, exactly as NW4R float animations store them. */
export interface GxAnimKey {
  frame: number;
  value: number;
  /** Slope at the key, in value units per frame. */
  tangent: number;
}

/** A float track: a constant (the file's "constant" flag) or one or more Hermite keys. */
export type GxFloatTrackDoc =
  | { kind: 'constant'; value: number }
  | { kind: 'keys'; keys: GxAnimKey[] };

/** How long an animation is and whether it repeats. Shared by every entry in one file. */
export interface GxAnimClip {
  /** Length in frames (the file's frame count). */
  duration: number;
  loop: boolean;
  /**
   * Optional. The file the data was read from, or should preferably go into. The encoder honours
   * it when that file exists and its length / loop agree, and otherwise picks or creates a file
   * that does (see `ApplyMaterialAnimations`). A doc built by hand may leave it out.
   */
  file?: string;
}

/**
 * One animated texture matrix. Once a matrix is in an SRT0 the file drives *all five* values (a
 * component the file does not store is 1 for scale and 0 for rotation / translation), so every
 * track is present; the MDL0's static texture SRT is ignored while the animation plays.
 */
export interface GxTexSrtAnimDoc extends GxAnimClip {
  scaleS: GxFloatTrackDoc;
  scaleT: GxFloatTrackDoc;
  /** Degrees. */
  rotation: GxFloatTrackDoc;
  translateS: GxFloatTrackDoc;
  translateT: GxFloatTrackDoc;
  /** The SRT0 file's matrix convention (stored per file, not per material). */
  texMatrixMode: GxTexMatrixMode;
}

export interface GxPatternKeyDoc {
  frame: number;
  /** TEX0 name bound from this frame on, or `''` when the file only animates the palette. */
  texture: string;
  /** PLT0 name, or `''` when the file only animates the texture. */
  palette: string;
}

/** One layer's flipbook. Keys are sorted by frame; the first is normally at frame 0. */
export interface GxPatternAnimDoc extends GxAnimClip {
  keys: GxPatternKeyDoc[];
}

/**
 * Which material colour a CLR0 entry drives, in the file's (and noclip's `AnimatableColor`) order:
 * 0/1 lighting material colours, 2/3 lighting ambient colours, 4..6 start colours C0..C2,
 * 7..10 konst colours K0..K3.
 */
export type GxAnimColorTarget = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

export interface GxColorAnimDoc extends GxAnimClip {
  /**
   * The entry's mask, verbatim: the bits of the material's own colour the animation leaves alone
   * (a set bit keeps the material's value). `0` drives all of R, G, B and A.
   */
  mask: number;
  /** One packed `0xRRGGBBAA` per frame; a single value when the file stores it as constant. */
  frames: number[];
  /** True when the file stores one constant value rather than a per-frame table. */
  constant: boolean;
}

/** Everything the archive's SRT0 / PAT0 / CLR0 files hold for one material. */
export interface GxMaterialAnimDoc {
  /** Indexed by texture matrix: 0..7 texture matrices, 8..10 indirect matrices. `null` = not animated. */
  texSrt: (GxTexSrtAnimDoc | null)[];
  /** Indexed by layer (sampler) 0..7. */
  pattern: (GxPatternAnimDoc | null)[];
  /** Indexed by `GxAnimColorTarget`. */
  color: (GxColorAnimDoc | null)[];
}

/** What the compiler may choose when it needs an animation length. */
export interface GxAnimTimebase {
  /**
   * True when the game plays every animation file in the archive regardless of its name
   * (`course_model.brres`), so the encoder may create new files. False for object archives, where
   * the object's code plays files by name and only entries in the files it already has will play.
   */
  canCreateFiles: boolean;
  /** Every animation file in the archive. */
  files: Array<{ kind: 'srt0' | 'pat0' | 'clr0'; name: string; duration: number; loop: boolean; materials: string[] }>;
}

/** Reads every animation entry the archive has for one material. Missing files are simply empty. */
export type DecodeMaterialAnimations = (brres: Uint8Array, modelName: string, materialName: string) => GxMaterialAnimDoc;

export interface ApplyMaterialAnimationsResult {
  /** The whole archive, rewritten. Byte-identical to the input when `anim` matches what was stored. */
  brres: Uint8Array;
  warnings: string[];
}

/**
 * Writes `anim` over the material's entries in every SRT0 / PAT0 / CLR0 of the archive: entries
 * that changed are rewritten, removed ones dropped (and a file left with no entries removed), new
 * ones added to a file whose length and loop mode match (`GxAnimClip.file` first), or to a new
 * file named the retail way (`<model>`, `<model>2`, ...) when `timebase.canCreateFiles`. Untouched
 * entries and files keep their bytes. Throws `GxMaterialError` when `anim` is out of range.
 */
export type ApplyMaterialAnimations = (
  brres: Uint8Array,
  modelName: string,
  materialName: string,
  anim: GxMaterialAnimDoc,
  options?: { archivePath?: string },
) => ApplyMaterialAnimationsResult;

/** Describes the archive's animation files for the compiler (`GraphCompileContext.timebase`). */
export type DescribeAnimationTimebase = (brres: Uint8Array, archivePath: string) => GxAnimTimebase;

// ---------------------------------------------------------------------------------------------
// Shader graph
// ---------------------------------------------------------------------------------------------
//
// The graph is the authoring model; TEV stages are the target. Every node maps onto something
// the GX TEV can do in one stage, so the compiler is a lowering pass rather than a search.
// A TEV stage computes, for color and alpha independently:
//
//     out = clamp?( (d + lerp(a, b, c) [+/- via op] + bias) * scale )
//
// where a, b, c, d each come from: the previous stage's result (PREV), one of three registers
// (C0..C2), the stage's texture (TEXC / TEXA), the stage's rasterised channel (RASC / RASA), one
// konst color (KONST), or the constants ZERO / HALF / ONE. One stage binds at most one texture,
// one texcoord, one raster channel and one konst selection.
//
// Sockets carry either `rgb` or `alpha`. A texture node exposes both. There is no `rgba` wire:
// the color and alpha pipelines are compiled separately and zipped onto the same stages.
//
// The third socket type, `uv`, is a texture coordinate. It never reaches a TEV stage: a chain of
// coordinate nodes wired into a texture's `uv` input (Texture coordinate -> Panner -> Rotator ->
// ... -> Texture) is folded by the compiler into one texture-coordinate generator, one texture
// matrix (the MDL0's static SRT) and, when anything in the chain moves, one SRT0 entry. The
// compiler allocates generators and matrices itself; two textures fed by the same chain share them.
// A texture with nothing wired into `uv` reads UV set `texCoord` untransformed.

// More socket types may follow (an animated `scalar` for time / wave nodes, say). Code that
// switches on a socket type treats one it does not know as "neither pipeline", so adding one is
// additive.
export type GraphSocketType = 'rgb' | 'alpha' | 'uv' | 'curve';
// 'curve' is a value over time (a Wave node's output). It is never a TEV operand by itself: the
// compile pipeline bakes whatever a curve feeds into an animated konst colour or SRT0 track.

/**
 * The node types this contract declares. Node types are an *open* set: `GraphNodeTypeMap` below is
 * an interface, and a node area adds its own types by module augmentation, without editing this
 * file:
 *
 *     declare module '../types' { interface GraphNodeTypeMap { oneMinus: GraphOneMinusNode } }
 *
 * and then registers the type's sockets and behaviour in `nodes/<area>.ts` (see
 * `nodes/registry.ts`). Code that needs a node's sockets asks `graphNodeSpec(type)` instead of
 * indexing a table, so it keeps working for types it has never heard of.
 */
export type BuiltinGraphNodeType =
  | 'output' // the material result: `color` (rgb) and `alpha` (alpha) inputs
  | 'texture' // sample a layer: outputs `rgb`, `alpha`
  | 'vertexColor' // rasterised channel 0/1 (vertex color, lit when the channel says so): `rgb`, `alpha`
  | 'constant' // a konst color: `rgb`, `alpha`
  | 'register' // initial value of C0..C2: `rgb`, `alpha`
  | 'storedValue' // whatever a step left in the working slot or one of C0..C2: `rgb`, `alpha`
  | 'value' // ZERO / HALF / ONE literal: `rgb`, `alpha`; usually typed into the input instead (`inputValues`)
  | 'alphaAsColor' // reads an alpha source into a color input (CC.TEXA, CC.RASA, CC.APREV, ...)
  | 'multiply' // a * b
  | 'add' // a + b
  | 'subtract' // a - b
  | 'lerp' // lerp(a, b, t): (1 - t) * a + t * b
  | 'scale' // x * (0.5 | 1 | 2 | 4), optional +/- 0.5 bias, optional clamp
  | 'compare' // TEV compare op: (a op b) ? c : 0, plus d; advanced
  | 'indirectWarp' // advanced: routes an indirect stage into the texture sampled by its consumer
  | 'rawStage' // escape hatch: one verbatim TEV stage the graph cannot express; read-only
  | 'comment'
  // Texture coordinates (`uv` sockets) and animation. See the `uv` note above.
  | 'texCoord' // where a coordinate comes from (UV set, reflection, projection) + static tiling / offset / rotation: `uv`
  | 'panner' // scrolls a coordinate at a constant speed: uv -> uv (SRT0 translation)
  | 'rotator' // spins a coordinate at a constant speed: uv -> uv (SRT0 rotation)
  | 'uvAnimation' // keyframed scale / rotation / offset, for motion that is not a constant speed: uv -> uv (SRT0)
  | 'flipbook' // a texture that swaps images over time (PAT0): uv -> rgb, alpha
  | 'animatedColor' // a colour that changes over time (CLR0 on a konst or start colour): rgb, alpha
  // Organisation: never reaches the compiler (`flattenGraph` splices these out first).
  | 'reroute' // a wire's elbow: in -> out, any socket type
  | 'namedReroute' // a named wire end: in -> out; usages elsewhere read what is wired into it
  | 'namedRerouteUsage'; // reads a named reroute without a wire: out

/** Node type -> node interface. Open for augmentation; see `BuiltinGraphNodeType`. */
export interface GraphNodeTypeMap {
  output: GraphOutputNode;
  texture: GraphTextureNode;
  vertexColor: GraphVertexColorNode;
  constant: GraphConstantNode;
  register: GraphRegisterNode;
  storedValue: GraphStoredValueNode;
  value: GraphValueNode;
  alphaAsColor: GraphAlphaAsColorNode;
  multiply: GraphMathNode;
  add: GraphMathNode;
  subtract: GraphMathNode;
  lerp: GraphMathNode;
  scale: GraphScaleNode;
  compare: GraphCompareNode;
  indirectWarp: GraphIndirectWarpNode;
  rawStage: GraphRawStageNode;
  comment: GraphCommentNode;
  texCoord: GraphTexCoordNode;
  panner: GraphPannerNode;
  rotator: GraphRotatorNode;
  uvAnimation: GraphUvAnimationNode;
  flipbook: GraphFlipbookNode;
  animatedColor: GraphAnimatedColorNode;
  reroute: GraphRerouteNode;
  namedReroute: GraphNamedRerouteNode;
  namedRerouteUsage: GraphNamedRerouteUsageNode;
}

export type GraphNodeType = keyof GraphNodeTypeMap;

/** The interface of one node type: `GraphNodeOf<'texture'>` is `GraphTextureNode`. */
export type GraphNodeOf<T extends GraphNodeType> = GraphNodeTypeMap[T];

/**
 * A node exposed as a parameter: a name (and an optional group) the Details panel lists, so a value
 * can be tweaked without opening the graph. Pure metadata; the compiler never reads it.
 */
export interface GraphParameterInfo {
  name: string;
  group?: string;
  /** Lower sorts first within a group; ties sort by name. */
  priority?: number;
  description?: string;
  /**
   * Which of the node's values this exposes, when its type has more than one (a colour slot's
   * colour, its alpha alone, or one grey amount). Absent: the node type's main value.
   */
  field?: string;
}

export interface GraphNodeBase {
  id: string;
  type: GraphNodeType;
  /** Graph-space position, top-left of the node. */
  x: number;
  y: number;
  /** Free text under the title. */
  label?: string;
  /**
   * Optional. A TEV stage stores fields the graph has no opinion about: the konst selections and
   * raster channel it names even when it reads neither, the swap tables, the indirect setup. When
   * this node is the root of the cluster that becomes a stage, those fields are taken from here.
   * The decompiler fills it in so recompiling an untouched graph reproduces the material exactly;
   * the editor never has to show it, and a node built by hand may leave it out.
   */
  stageTemplate?: GxTevStageDoc;
  /**
   * Optional, and only ever set by the decompiler. Marks the root of a cluster whose result no
   * later step reads: the hardware still runs the stage, so the compiler emits it even though the
   * walk from the material output never reaches it. Deleting the node is safe — it changes
   * nothing on screen — which is what the card says.
   */
  unusedResult?: boolean;
  /**
   * Optional. Unreal-style inline values: what an input socket reads when no wire is plugged into
   * it, typed into the node itself instead of wired from a separate "Value" node. Keyed by input
   * socket name. A wired socket ignores its entry; a socket with no entry falls back to the
   * socket spec's `default`. The decompiler writes these for ZERO / HALF / ONE operands, so a
   * decompiled graph has no shared literal node fanned out across the canvas.
   */
  inputValues?: Partial<Record<string, GraphInlineLiteral>>;
  /** Optional. Set when the author exposed this node as a parameter; see `GraphParameterInfo`. */
  parameter?: GraphParameterInfo;
  /** Optional. More values of the same node exposed under their own names (a tint's opacity). */
  extraParameters?: GraphParameterInfo[];
}

/** The TEV's free constants: the inline values that cost nothing (the 0 / ½ / 1 quick picks). */
export type GraphInlineValue = 0 | 0.5 | 1;

/** A colour typed into an unwired colour input (0..1 per channel). */
export interface GraphInlineColor {
  r: number;
  g: number;
  b: number;
}

/**
 * What an unwired input may hold: any number, or a colour. The free constants (`GraphInlineValue`)
 * cost nothing; any other value is placed on a konst colour lane (or a fixed fraction) by the
 * compile pipeline's `allocateConstants` pass (maths area, `graphConstants.ts`).
 */
export type GraphInlineLiteral = number | GraphInlineColor;

/** Unlit: `color` is the final colour. Lit: `color` is multiplied by the lighting channel. */
export type GraphShadingModel = 'unlit' | 'lit';

export interface GraphOutputNode extends GraphNodeBase {
  type: 'output';
  /** Absent means 'unlit', which is what every graph saved before this field existed is. */
  shadingModel?: GraphShadingModel;
  /** Lit only: the hardware scale on the lighting stage ("Light boost"). Absent means 1. */
  lightingScale?: 0.5 | 1 | 2 | 4;
  /**
   * Optional, decompiler-only: which nodes the lit stage was lifted from and which multiply input
   * held the lighting, so recompiling an untouched lifted graph is byte-exact.
   */
  litStage?: { ids: { root: string; inner?: string; scale?: string }; lightingInput: 'a' | 'b' };
}

export interface GraphTextureNode extends GraphNodeBase {
  type: 'texture';
  /** Index into `GxMaterialDoc.samplers`. */
  sampler: number;
  /**
   * Without a `GraphCompileContext` (and in graphs saved before coordinates were nodes): which
   * texgen feeds the sampler, usually the same index. With one: the UV set read when nothing is
   * wired into `uv`.
   */
  texCoord: number;
  /** Optional, decompiler-only: which generator the unwired coordinate was read from. See `GraphTexCoordNode`. */
  encodingTemplate?: unknown;
}

export interface GraphVertexColorNode extends GraphNodeBase {
  type: 'vertexColor';
  /**
   * The rasterised channel, as a `GX.RasColorChannelID`. 0 and 1 are the two lighting channels,
   * which is all a graph saved before this field grew its extra values ever holds; 5 and 6 are the
   * bump-alpha sources an indirect stage feeds, and 7 is the constant-black one that a stage names
   * when it wants the rasteriser to contribute nothing.
   */
  channel: number;
}

export interface GraphConstantNode extends GraphNodeBase {
  type: 'constant';
  /** 0..3, into `GxMaterialDoc.konstColors`. */
  slot: number;
  /**
   * Optional. The exact konst selection to use, for the cases `slot` cannot name: the eight
   * hardware fractions (1, 7/8 ... 1/8) and the single-channel reads (`K1[GGG]`). Defaults to
   * `KCSEL_K{slot}` / `KASEL_K{slot}_A`.
   */
  colorSel?: GX.KonstColorSel;
  alphaSel?: GX.KonstAlphaSel;
}

export interface GraphRegisterNode extends GraphNodeBase {
  type: 'register';
  /** 0..2, into `GxMaterialDoc.colorRegisters`. */
  slot: number;
}

/**
 * Reads a slot back: `'prev'` is the working slot every step writes to unless told otherwise, and
 * 0..2 are the three stored slots (C0..C2). Unlike `register`, which is the colour a slot *starts*
 * at, this is whatever the steps before it left there — including, when nothing did, the start
 * colour, which is how a file that reads the working slot in its very first stage round trips.
 */
export interface GraphStoredValueNode extends GraphNodeBase {
  type: 'storedValue';
  slot: 'prev' | 0 | 1 | 2;
}

/**
 * The one place the colour and alpha halves meet. A TEV colour input can name an alpha source —
 * the texture's alpha, the vertex colour's alpha, a slot's alpha, a constant's alpha — and that is
 * how nearly every character model mixes two textures. There is no node the other way round,
 * because an alpha input cannot name a colour: the hardware simply has no such operand.
 *
 * Only a source can be wired in, not a step's result: a colour input names a *place*, so a value
 * a step computed has to be parked in a slot (`outputRegister`) and read back with `storedValue`.
 */
export interface GraphAlphaAsColorNode extends GraphNodeBase {
  type: 'alphaAsColor';
}

/** Which slot a step writes its result into. `'prev'` is the working slot and is the default. */
export type GraphOutputRegister = 'prev' | 0 | 1 | 2;

/** "Constant": one number. 0, ½ and 1 are free; any other value takes a konst lane or fraction. */
export interface GraphValueNode extends GraphNodeBase {
  type: 'value';
  value: number;
}

export interface GraphMathNode extends GraphNodeBase {
  type: 'multiply' | 'add' | 'subtract' | 'lerp';
  /** Where the step leaves its result. Defaults to the working slot. */
  outputRegister?: GraphOutputRegister;
}

export interface GraphScaleNode extends GraphNodeBase {
  type: 'scale';
  scale: 0.5 | 1 | 2 | 4;
  bias: -0.5 | 0 | 0.5;
  clamp: boolean;
  outputRegister?: GraphOutputRegister;
}

export interface GraphCompareNode extends GraphNodeBase {
  type: 'compare';
  op: GX.TevOp;
  outputRegister?: GraphOutputRegister;
}

export interface GraphIndirectWarpNode extends GraphNodeBase {
  type: 'indirectWarp';
  /** Index into `GxMaterialDoc.indTexStages`. */
  indStage: number;
  matrix: GX.IndTexMtxID;
  format: GX.IndTexFormat;
  bias: GX.IndTexBiasSel;
  wrapS: GX.IndTexWrap;
  wrapT: GX.IndTexWrap;
  addPrevious: boolean;
}

export interface GraphCommentNode extends GraphNodeBase {
  type: 'comment';
  width: number;
  height: number;
  text: string;
  /** Optional tag colour, an index into the editor's comment palette. */
  color?: number;
}

/**
 * Organisation nodes. None of them compiles to anything: `flattenGraph` (graphFlatten.ts) splices
 * them out before lowering, wiring whatever feeds them straight into whatever they feed, so a graph
 * with reroutes compiles to exactly the stages the same graph without them does. A reroute takes
 * the type of whatever is wired into it, texture coordinates included.
 */
export interface GraphRerouteNode extends GraphNodeBase {
  type: 'reroute';
}

/** Unreal's Named Reroute Declaration: what is wired into `in` can be read by name elsewhere. */
export interface GraphNamedRerouteNode extends GraphNodeBase {
  type: 'namedReroute';
  name: string;
  /** Optional tag colour, an index into the editor's comment palette. */
  color?: number;
}

/** Unreal's Named Reroute Usage: reads the declaration with this node id, without a wire. */
export interface GraphNamedRerouteUsageNode extends GraphNodeBase {
  type: 'namedRerouteUsage';
  declaration: string;
}

/**
 * A TEV stage the node vocabulary cannot express — a color input the graph has no node for
 * (`CC.RASA`), a non-default swap table, a compare op the `compare` node does not cover. The
 * decompiler emits one of these instead of guessing, and the compiler copies `stage` out
 * verbatim (its binding checks still apply). The editor renders it as a read-only card.
 *
 * The `prev` and `prevAlpha` inputs carry no value; they only say which stage runs before this
 * one in each pipeline, so a chain of raw stages keeps its order and the colour and alpha halves
 * of the stage before it are both kept. Both outputs are the stage's result, read back from
 * whichever register it writes.
 */
export interface GraphRawStageNode extends GraphNodeBase {
  type: 'rawStage';
  stage: GxTevStageDoc;
  /**
   * One plain sentence saying what about this step the editor could not draw, written by the
   * decompiler and shown on the card. Optional: a graph saved by an older build has none, and the
   * card falls back to the general wording.
   */
  reason?: string;
}

// --- Texture coordinates and animation -------------------------------------------------------
//
// Every node below holds its parameters itself (Unreal-style) and the compiler writes them into
// the material (`texGens`, `texSrts`, `samplers`) and into `GxMaterialAnimDoc`. The decompiler
// reads them back out. As with `stageTemplate`, a decompiled node may carry an `encodingTemplate`:
// the exact original encoding (texgen, static SRT, SRT0 / PAT0 / CLR0 entry) plus the parameter
// values the decompiler derived from it. While the node's parameters still equal those values the
// compiler re-emits the template verbatim, which is what keeps an untouched graph byte-exact even
// where the friendly parameters are an approximation (a scroll whose tangents are a hair off a
// constant speed still reads as a Panner). Editing a parameter drops the template's influence.

/** Where a coordinate comes from. Plain words in the UI; the GX texgen in the compiler. */
export type GraphTexCoordSource =
  /** The mesh's UV set 0..7 (`TEX0..TEX7`, `MTX2x4`). */
  | { kind: 'uvSet'; set: number }
  /** Sphere-map reflection from the normals, relative to the camera (`envCamera`). Shiny metal, chrome. */
  | { kind: 'reflection' }
  /** Reflection of a light (`envLight`). */
  | { kind: 'lightReflection' }
  /** Specular highlight (`envSpec`). */
  | { kind: 'specular' }
  /** Projected onto the model from a camera (`projection`, positions). */
  | { kind: 'projection' }
  /** Anything else a texgen can say; kept exactly. */
  | { kind: 'raw'; texGen: GxTexGenDoc; mapMode: GxMapMode };

export interface GraphTexCoordNode extends GraphNodeBase {
  type: 'texCoord';
  source: GraphTexCoordSource;
  /** Static texture SRT (the MDL0's), Unreal's UTiling / VTiling plus offset and rotation. */
  tilingU: number;
  tilingV: number;
  offsetU: number;
  offsetV: number;
  /** Degrees. */
  rotation: number;
  encodingTemplate?: unknown;
}

/**
 * Scrolls by `speedU` / `speedV` tiles per second. The compiler picks an animation length on which
 * the scroll loops seamlessly (whole tiles), preferring a length a file in the archive already has
 * (`GxAnimTimebase`); `loopFrames` pins it.
 */
export interface GraphPannerNode extends GraphNodeBase {
  type: 'panner';
  speedU: number;
  speedV: number;
  loopFrames?: number;
  encodingTemplate?: unknown;
}

/** Spins by `speed` degrees per second around the texture's centre. */
export interface GraphRotatorNode extends GraphNodeBase {
  type: 'rotator';
  speed: number;
  loopFrames?: number;
  encodingTemplate?: unknown;
}

/**
 * Arbitrary keyframed motion: any of the five SRT components. A track left out is not driven by
 * this node (the coordinate's static value, or another node in the chain, supplies it).
 */
export interface GraphUvAnimationNode extends GraphNodeBase {
  type: 'uvAnimation';
  duration: number;
  loop: boolean;
  tracks: {
    scaleU?: GxFloatTrackDoc;
    scaleV?: GxFloatTrackDoc;
    rotation?: GxFloatTrackDoc;
    offsetU?: GxFloatTrackDoc;
    offsetV?: GxFloatTrackDoc;
  };
  encodingTemplate?: unknown;
}

/** A texture that changes image over time. Samples like `texture`; the first frame's image is the layer's. */
export interface GraphFlipbookNode extends GraphNodeBase {
  type: 'flipbook';
  /** Index into `GxMaterialDoc.samplers`. */
  sampler: number;
  /** UV set used when nothing is wired into `uv`. */
  texCoord: number;
  duration: number;
  loop: boolean;
  frames: GxPatternKeyDoc[];
  encodingTemplate?: unknown;
}

/**
 * A konst colour or start colour that changes over time. Reads exactly like `constant` /
 * `register` with the same slot; the keys are baked to one RGBA8 value per frame (linear between
 * keys) into a CLR0 entry.
 */
export interface GraphAnimatedColorNode extends GraphNodeBase {
  type: 'animatedColor';
  target: { kind: 'konst' | 'register'; slot: number };
  duration: number;
  loop: boolean;
  keys: Array<{ frame: number; color: GxColor }>;
  /** Which halves the animation drives; the rest keep the material's own value. */
  animateRgb: boolean;
  animateAlpha: boolean;
  /**
   * Optional, konst targets only: the exact konst selection a stage reads, as on `constant` — a
   * single-channel read (`K0[R]`) of an animated konst colour. Defaults to `KCSEL_K{slot}` /
   * `KASEL_K{slot}_A`.
   */
  colorSel?: GX.KonstColorSel;
  alphaSel?: GX.KonstAlphaSel;
  encodingTemplate?: unknown;
}

/** Every node, built-in or registered by a node area: a discriminated union on `type`. */
export type GraphNode = GraphNodeTypeMap[GraphNodeType];

/** A wire. Socket names are fixed per node type; see `GRAPH_NODE_SOCKETS`. */
export interface GraphEdge {
  id: string;
  from: { node: string; socket: string };
  to: { node: string; socket: string };
}

/**
 * Bump when the shape of `ShaderGraph` changes; graphs with an older version are re-decompiled.
 * 2: texture coordinates and animation became nodes (`uv` sockets).
 */
export const SHADER_GRAPH_VERSION = 2;

export interface ShaderGraph {
  version: typeof SHADER_GRAPH_VERSION;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface GraphSocketSpec {
  name: string;
  type: GraphSocketType;
  /** For inputs: what the compiler assumes when nothing is wired and no value is typed in. */
  default?: 0 | 0.5 | 1;
  /** Outputs: one number that reads as grey in a colour input or as an alpha in an alpha input. */
  adapts?: boolean;
}

export interface GraphNodeSpec {
  title: string;
  inputs: GraphSocketSpec[];
  outputs: GraphSocketSpec[];
}

/**
 * Socket layout per built-in node type. Math nodes are polymorphic: every input and output takes
 * the type of whatever is wired in first, and all sockets of one math node must agree.
 *
 * Built-ins only. To look up any node, including the ones a node area registers, use
 * `graphNodeSpec(type)` from `nodes/`, which reads this table for the built-ins.
 */
export const GRAPH_NODE_SOCKETS: Readonly<Record<BuiltinGraphNodeType, GraphNodeSpec>> = Object.freeze({
  output: { title: 'Material', inputs: [{ name: 'color', type: 'rgb', default: 0 }, { name: 'emissive', type: 'rgb', default: 0 }, { name: 'alpha', type: 'alpha', default: 1 }], outputs: [] },
  texture: { title: 'Texture', inputs: [{ name: 'uv', type: 'uv' }], outputs: [{ name: 'rgb', type: 'rgb' }, { name: 'alpha', type: 'alpha' }] },
  vertexColor: { title: 'Vertex color', inputs: [], outputs: [{ name: 'rgb', type: 'rgb' }, { name: 'alpha', type: 'alpha' }] },
  constant: { title: 'Color', inputs: [], outputs: [{ name: 'rgb', type: 'rgb' }, { name: 'alpha', type: 'alpha' }] },
  register: { title: 'Register', inputs: [], outputs: [{ name: 'rgb', type: 'rgb' }, { name: 'alpha', type: 'alpha' }] },
  storedValue: { title: 'Stored value', inputs: [], outputs: [{ name: 'rgb', type: 'rgb' }, { name: 'alpha', type: 'alpha' }] },
  alphaAsColor: { title: 'Alpha as colour', inputs: [{ name: 'alpha', type: 'alpha' }], outputs: [{ name: 'rgb', type: 'rgb' }] },
  value: { title: 'Value', inputs: [], outputs: [{ name: 'rgb', type: 'rgb' }, { name: 'alpha', type: 'alpha' }] },
  multiply: { title: 'Multiply', inputs: [{ name: 'a', type: 'rgb', default: 1 }, { name: 'b', type: 'rgb', default: 1 }], outputs: [{ name: 'out', type: 'rgb' }] },
  add: { title: 'Add', inputs: [{ name: 'a', type: 'rgb', default: 0 }, { name: 'b', type: 'rgb', default: 0 }], outputs: [{ name: 'out', type: 'rgb' }] },
  subtract: { title: 'Subtract', inputs: [{ name: 'a', type: 'rgb', default: 0 }, { name: 'b', type: 'rgb', default: 0 }], outputs: [{ name: 'out', type: 'rgb' }] },
  lerp: { title: 'Lerp', inputs: [{ name: 'a', type: 'rgb', default: 0 }, { name: 'b', type: 'rgb', default: 1 }, { name: 't', type: 'rgb', default: 0.5 }], outputs: [{ name: 'out', type: 'rgb' }] },
  scale: { title: 'Scale', inputs: [{ name: 'x', type: 'rgb', default: 0 }], outputs: [{ name: 'out', type: 'rgb' }] },
  compare: { title: 'Compare', inputs: [{ name: 'a', type: 'rgb', default: 0 }, { name: 'b', type: 'rgb', default: 0 }, { name: 'c', type: 'rgb', default: 1 }, { name: 'd', type: 'rgb', default: 0 }], outputs: [{ name: 'out', type: 'rgb' }] },
  indirectWarp: { title: 'Indirect warp', inputs: [{ name: 'bump', type: 'rgb' }, { name: 'uv', type: 'uv' }], outputs: [{ name: 'uv', type: 'uv' }] },
  rawStage: { title: 'Raw stage', inputs: [{ name: 'prev', type: 'rgb' }, { name: 'prevAlpha', type: 'alpha' }], outputs: [{ name: 'out', type: 'rgb' }, { name: 'alpha', type: 'alpha' }] },
  comment: { title: 'Comment', inputs: [], outputs: [] },
  texCoord: { title: 'Texture coordinate', inputs: [], outputs: [{ name: 'uv', type: 'uv' }] },
  // `time` (texture area): a Wave wired in replaces the clock, so the scroll or spin swings back and forth.
  panner: { title: 'Panner', inputs: [{ name: 'uv', type: 'uv' }, { name: 'time', type: 'curve' }], outputs: [{ name: 'uv', type: 'uv' }] },
  rotator: { title: 'Rotator', inputs: [{ name: 'uv', type: 'uv' }, { name: 'time', type: 'curve' }], outputs: [{ name: 'uv', type: 'uv' }] },
  uvAnimation: { title: 'UV animation', inputs: [{ name: 'uv', type: 'uv' }], outputs: [{ name: 'uv', type: 'uv' }] },
  flipbook: { title: 'Flipbook', inputs: [{ name: 'uv', type: 'uv' }], outputs: [{ name: 'rgb', type: 'rgb' }, { name: 'alpha', type: 'alpha' }] },
  animatedColor: { title: 'Animated colour', inputs: [], outputs: [{ name: 'rgb', type: 'rgb' }, { name: 'alpha', type: 'alpha' }] },
  // Organisation. The declared `rgb` is a placeholder: these take the type wired into them.
  reroute: { title: 'Reroute', inputs: [{ name: 'in', type: 'rgb' }], outputs: [{ name: 'out', type: 'rgb' }] },
  namedReroute: { title: 'Named reroute', inputs: [{ name: 'in', type: 'rgb' }], outputs: [{ name: 'out', type: 'rgb' }] },
  namedRerouteUsage: { title: 'Named reroute usage', inputs: [], outputs: [{ name: 'out', type: 'rgb' }] },
});

// ---------------------------------------------------------------------------------------------
// Compiler
// ---------------------------------------------------------------------------------------------

export type GraphDiagnosticSeverity = 'error' | 'warning';

export interface GraphDiagnostic {
  severity: GraphDiagnosticSeverity;
  message: string;
  /** Node the message is about, for the badge in the editor. */
  nodeId?: string;
  edgeId?: string;
}

/** What the compiler needs besides the graph and the material, for the animation half. */
export interface GraphCompileContext {
  /** The material's current animations; the compiler replaces what the graph owns and keeps the rest. */
  animations: GxMaterialAnimDoc;
  /** The archive's animation files, for choosing lengths. Absent: assume a course archive with no files. */
  timebase?: GxAnimTimebase;
}

/**
 * The material state a compile owns besides the TEV stages: the coordinate generators, the static
 * texture SRTs (one per layer) and the layers themselves (a flipbook sets its layer's texture, and
 * a graph that needs more texture matrices than there are layers grows the list by duplicating the
 * sampler). Applied with `withCompiledShader`.
 *
 * Expected to grow (konst colours a node allocated, start colours, lighting channels, render state
 * such as blending, the alpha test and culling). New members will be optional and
 * `withCompiledShader` applies only the ones present, so a consumer that ignores them keeps working.
 */
export interface CompiledMaterialPatch {
  texGens: GxTexGenDoc[];
  texSrts: GxTexSrtDoc[];
  samplers: GxSamplerDoc[];
  /** Present when the graph owns indirect stages (Distortion nodes). */
  indTexStages?: GxIndTexStageDoc[];
  indMatrices?: GxMaterialDoc['indMatrices'];
}

export interface CompiledShader {
  /** Zero stages when `ok` is false. */
  tevStages: GxTevStageDoc[];
  /**
   * Absent when `ok` is false, and when the graph was compiled without a `GraphCompileContext`
   * (then only the TEV stages are meaningful, which is what a version-1 caller expects).
   */
  materialPatch?: CompiledMaterialPatch;
  /** The material's animations after the compile: what the graph owns rewritten, the rest kept. */
  animations?: GxMaterialAnimDoc;
  /**
   * With a context: the generator each reached `texture` / `flipbook` node binds, by node id. The
   * generator index is also its texture matrix (`materialPatch.texSrts[i]`, the map mode on
   * `materialPatch.samplers[i]`) and its SRT0 slot (`animations.texSrt[i]`).
   */
  textureCoordinates?: Record<string, number>;
  /**
   * Present when `ok`: the stage indices each node's work landed in, keyed by the id of the node
   * the author sees (a macro's inner nodes report as the macro on the canvas). Only nodes that put
   * work on a stage appear: the steps, a raw stage, a source wired straight to the output (it needs
   * a copy stage), and a node whose value had to be copied into a stored slot to stay alive.
   * Sources a stage merely reads (textures, colours) cost nothing and are absent.
   */
  nodeStages?: Record<string, number[]>;
  /**
   * Present when authored nodes claimed konst lanes (constants, Constant colour, baked waves): the
   * material's konst colours with those lanes written. Applies without a compile context.
   */
  konstColors?: GxMaterialDoc['konstColors'];
  /** Present when a node needed a channel shuffle (Swizzle, Break out channels, Desaturation). */
  swapTables?: GxMaterialDoc['swapTables'];
  /** Which konst lanes the graph owns and for which canvas nodes, for the Colours section and Stats. */
  konstOwners?: Array<{ slot: number; lanes: Array<'r' | 'g' | 'b' | 'a'>; nodeIds: string[] }>;
  /** Waves (or subtrees of them) baked into an animated konst slot, by canvas node id. */
  bakedValues?: Record<string, { konstSlot: number; frames: number }>;
  /** Stage-level view for the "Stages" panel and for the decompiler round trip. */
  diagnostics: GraphDiagnostic[];
  ok: boolean;
  /** Which samplers / texgens / channels / konst / registers / indirect stages the shader uses. */
  usage: {
    samplers: number[];
    texCoords: number[];
    channels: number[];
    konstColors: number[];
    registers: number[];
    indTexStages: number[];
  };
}

/**
 * Lowers a graph to TEV stages against the current material (the compiler needs to know how
 * many samplers, channels and indirect stages exist). Pure and deterministic: the same graph
 * always yields the same stages. Never throws; problems come back as diagnostics.
 */
export type CompileShaderGraph = (graph: ShaderGraph, material: GxMaterialDoc, context?: GraphCompileContext) => CompiledShader;

/**
 * Builds a graph that reproduces `material.tevStages` exactly: one lerp / add / scale cluster
 * per stage, textures and channels as source nodes, registers wired through. Compiling the
 * result gives back the same stages (`compile(decompile(m), m).tevStages` deep-equals
 * `m.tevStages` for every retail material). The hardware constants are typed into the inputs
 * (`inputValues`), not wired from Value nodes, and positions come from `layoutShaderGraph`.
 */
/**
 * With `animations`, the coordinate chains and animations become nodes too, and the round trip
 * also covers them: `compile(decompile(m, a), m, { animations: a })` gives back `m`'s texGens,
 * texSrts and samplers and an `animations` deep-equal to `a`.
 */
export type DecompileShader = (material: GxMaterialDoc, animations?: GxMaterialAnimDoc, options?: DecompileOptions) => ShaderGraph;

/**
 * Decompile tiers, tried in order until one compiles back exactly (see docs/MATERIAL-NODES-2.md):
 * 'rich' adds the recognisers (waves, Distortion, lit output), 'plain' is the pre-pass-2 output,
 * 'literal' pins anything unexpressible as a raw stage.
 */
export interface DecompileOptions {
  tier?: 'rich' | 'plain' | 'literal';
  liftLighting?: boolean;
}

/** Applies a compile result to a document: the TEV stages and, when present, `materialPatch`. */
export function withCompiledShader(material: GxMaterialDoc, compiled: CompiledShader): GxMaterialDoc {
  const next: GxMaterialDoc = { ...material, tevStages: compiled.tevStages.map((stage) => ({ ...stage })) };
  const patch = compiled.materialPatch;
  if (patch) {
    next.texGens = patch.texGens.map((texGen) => ({ ...texGen }));
    next.texSrts = patch.texSrts.map((srt) => ({ ...srt }));
    next.samplers = patch.samplers.map((sampler) => ({ ...sampler }));
    if (patch.indTexStages) next.indTexStages = patch.indTexStages.map((stage) => ({ ...stage }));
    if (patch.indMatrices) next.indMatrices = patch.indMatrices.map((matrix) => ({ ...matrix })) as GxMaterialDoc['indMatrices'];
  }
  if (compiled.konstColors) next.konstColors = compiled.konstColors.map((color) => ({ ...color })) as GxMaterialDoc['konstColors'];
  if (compiled.swapTables) next.swapTables = compiled.swapTables.map((table) => [...table]) as GxMaterialDoc['swapTables'];
  return next;
}

// ---------------------------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------------------------

/** Ready-made graphs the "New material" and "Reset shader" menus offer. */
export interface ShaderGraphPreset {
  id: string;
  title: string;
  description: string;
  /** How many samplers the preset expects; the UI adds empty layers to match. */
  samplerCount: number;
  graph: ShaderGraph;
  /** Material settings the preset also applies (blend mode, light source, two-sided). */
  attributes?: MaterialAttributesPreset;
  /**
   * What each texture layer holds once the look is applied: the material's current main texture,
   * a reflection map (an environment texture from the archive, or a bundled one), or the second
   * texture the material already had. Absent: every layer gets the main texture.
   */
  layers?: LookLayerRole[];
  /** The colour slots the look's controls read, set to these values when it is applied. */
  konstColors?: Partial<Record<0 | 1 | 2 | 3, GxColor>>;
  /**
   * The controls the look puts in Details, in order: parameter names on its nodes, plus `Edge`
   * (the cutout threshold, a material setting).
   */
  controls?: string[];
  /** It moves (a scroll, a colour cycle), so it needs an animation the game can find. */
  animated?: boolean;
}

export type LookLayerRole = 'main' | 'reflection' | 'overlay';

export interface MaterialAttributesPreset {
  blendMode?: 'opaque' | 'masked' | 'translucent' | 'additive' | 'modulate';
  lightFrom?: 'baked' | 'flat' | 'scene' | 'sceneBaked';
  twoSided?: boolean;
}
