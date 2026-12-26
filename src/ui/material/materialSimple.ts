// The "simple view" model: the handful of choices an author actually thinks in, and how each one
// maps onto the GX fields underneath.
//
// Every reader here answers a question about a `GxMaterialDoc` ("is this cut out?", "does anything
// read constant colour 3?") and every writer returns a fresh document. Two rules hold for all of
// them, and the unit tests in `materialSimple.test.ts` assert both:
//
//   1. **Writing back what was read is the identity.** `setX(doc, getX(doc)) === doc`, by
//      reference. That is what lets a retail material be opened, looked at and closed without a
//      single byte changing — the inspector renders from these getters and only calls a setter
//      when the user picks something different.
//   2. **A setter touches only the fields its choice is about.** Picking "Cutout" rewrites the
//      alpha test, the blend mode and the draw pass, and nothing else; it does not reach into
//      depth, culling or the stages.
//
// Imports go straight at `types.ts` and the vendored `gx_enum.ts` — both leaf modules — rather
// than at the `gxMaterial` barrel, so the simple inspector does not drag the BRRES writer into
// the main bundle. Same reason `materialDoc.ts` does it.
import * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import type {
  GxAlphaTestDoc,
  GxChannelControlDoc,
  GxChannelDoc,
  GxMaterialDoc,
  GxSamplerDoc,
  MaterialAttributesPreset,
  GxTevStageDoc,
} from '../../lib/gxMaterial/types';

// ---------------------------------------------------------------------------- transparency

/**
 * The three ways a surface can deal with alpha, in the words an author uses.
 *
 * - `opaque` — solid. No blending, and the alpha test lets everything through.
 * - `cutout` — hard-edged holes: the alpha test throws away texels below a threshold. Leaves,
 *   fences, chain link. Still drawn in the opaque pass, so it sorts correctly and is cheap.
 * - `transparent` — real blending against what is already on screen, drawn after the opaque
 *   pass, back to front.
 */
export type TransparencyMode = 'opaque' | 'cutout' | 'transparent';

/** The alpha test a material has when it is not cutting anything out. */
const ALPHA_TEST_OFF: GxAlphaTestDoc = {
  compareA: GX.CompareType.ALWAYS,
  referenceA: 0,
  op: GX.AlphaOp.AND,
  compareB: GX.CompareType.ALWAYS,
  referenceB: 0,
};

/** What the "Cutout" choice writes, around whatever threshold is in play. */
function cutoutAlphaTest(threshold: number): GxAlphaTestDoc {
  return {
    compareA: GX.CompareType.GEQUAL,
    referenceA: clamp01(threshold),
    op: GX.AlphaOp.AND,
    compareB: GX.CompareType.ALWAYS,
    referenceB: 0,
  };
}

export const DEFAULT_CUTOUT_THRESHOLD = 0.5;

function compare(func: GX.CompareType, value: number, reference: number): boolean {
  switch (func) {
    case GX.CompareType.NEVER: return false;
    case GX.CompareType.LESS: return value < reference;
    case GX.CompareType.EQUAL: return value === reference;
    case GX.CompareType.LEQUAL: return value <= reference;
    case GX.CompareType.GREATER: return value > reference;
    case GX.CompareType.NEQUAL: return value !== reference;
    case GX.CompareType.GEQUAL: return value >= reference;
    case GX.CompareType.ALWAYS: return true;
    default: return true;
  }
}

/**
 * True when the alpha test discards nothing, whatever the incoming alpha is.
 *
 * Evaluated rather than pattern-matched: the hardware has two comparisons joined by and / or /
 * xor / xnor, and there are far too many spellings of "always passes" to list. 256 alphas is the
 * whole input domain of an 8-bit alpha, so this is exact, not a sample.
 */
export function alphaTestPassesEverything(test: GxAlphaTestDoc): boolean {
  for (let step = 0; step <= 255; step++) {
    const alpha = step / 255;
    const a = compare(test.compareA, alpha, test.referenceA);
    const b = compare(test.compareB, alpha, test.referenceB);
    const passed =
      test.op === GX.AlphaOp.AND ? a && b
      : test.op === GX.AlphaOp.OR ? a || b
      : test.op === GX.AlphaOp.XOR ? a !== b
      : a === b;
    if (!passed) return false;
  }
  return true;
}

/**
 * Which of the three the material is doing now. Blending wins over cutting out: a material that
 * both blends and alpha-tests is a transparent one whose test is a detail, and the test stays
 * visible (and editable) in Advanced either way.
 */
export function getTransparencyMode(doc: GxMaterialDoc): TransparencyMode {
  if (doc.blend.mode === GX.BlendMode.BLEND || doc.blend.mode === GX.BlendMode.SUBTRACT) return 'transparent';
  if (!alphaTestPassesEverything(doc.alphaTest)) return 'cutout';
  return 'opaque';
}

/**
 * Sets the blend mode, the alpha test and the draw pass together, because those three have to
 * agree and getting one of them wrong is the classic way a custom track ends up with black boxes
 * around its trees.
 *
 * Returns `doc` itself when the material is already in that mode, so re-selecting the current
 * choice writes nothing. Blend *factors* are only filled in when the material was not blending
 * before — a material that already blends keeps whatever factors it was authored with.
 */
export function setTransparencyMode(doc: GxMaterialDoc, mode: TransparencyMode): GxMaterialDoc {
  if (getTransparencyMode(doc) === mode) return doc;
  switch (mode) {
    case 'opaque':
      return {
        ...doc,
        translucent: false,
        blend: { ...doc.blend, mode: GX.BlendMode.NONE },
        alphaTest: ALPHA_TEST_OFF,
      };
    case 'cutout':
      return {
        ...doc,
        translucent: false,
        blend: { ...doc.blend, mode: GX.BlendMode.NONE },
        alphaTest: cutoutAlphaTest(getCutoutThreshold(doc)),
      };
    case 'transparent':
      return {
        ...doc,
        translucent: true,
        blend: {
          ...doc.blend,
          mode: GX.BlendMode.BLEND,
          srcFactor: GX.BlendFactor.SRCALPHA,
          dstFactor: GX.BlendFactor.INVSRCALPHA,
        },
        alphaTest: ALPHA_TEST_OFF,
      };
  }
}

/**
 * The cutout threshold, 0..1. A material that is not cutting anything out has no threshold of
 * its own, so the slider starts at the halfway point the "Cutout" choice would write.
 */
export function getCutoutThreshold(doc: GxMaterialDoc): number {
  if (getTransparencyMode(doc) !== 'cutout') return DEFAULT_CUTOUT_THRESHOLD;
  return clamp01(doc.alphaTest.referenceA);
}

/** Moves the cutout threshold without disturbing the rest of the alpha test. */
export function setCutoutThreshold(doc: GxMaterialDoc, threshold: number): GxMaterialDoc {
  const next = clamp01(threshold);
  if (doc.alphaTest.referenceA === next) return doc;
  return { ...doc, alphaTest: { ...doc.alphaTest, referenceA: next } };
}

// ---------------------------------------------------------------------------- sides and depth

/** No culling: both faces of every triangle are drawn. */
export function isTwoSided(doc: GxMaterialDoc): boolean {
  return doc.cullMode === GX.CullMode.NONE;
}

/**
 * Two-sided on means "cull nothing"; off means "cull the back faces", which is what an exporter
 * writes for a normal solid surface. A material set to "draw nothing" reads as one-sided, and
 * turning the switch on rescues it — the raw four-way choice is still in Advanced.
 */
export function setTwoSided(doc: GxMaterialDoc, twoSided: boolean): GxMaterialDoc {
  if (isTwoSided(doc) === twoSided) return doc;
  return { ...doc, cullMode: twoSided ? GX.CullMode.NONE : GX.CullMode.BACK };
}

/** Whether the material stamps its depth, i.e. whether it hides what is drawn after it. */
export function getWritesDepth(doc: GxMaterialDoc): boolean {
  return doc.depth.write;
}

export function setWritesDepth(doc: GxMaterialDoc, write: boolean): GxMaterialDoc {
  if (doc.depth.write === write) return doc;
  return { ...doc, depth: { ...doc.depth, write } };
}

// ---------------------------------------------------------------------------- layers

export type WrapChoice = 'repeat' | 'mirror' | 'clamp';

const WRAP_TO_CHOICE: Record<number, WrapChoice> = {
  [GX.WrapMode.REPEAT]: 'repeat',
  [GX.WrapMode.MIRROR]: 'mirror',
  [GX.WrapMode.CLAMP]: 'clamp',
};

const CHOICE_TO_WRAP: Record<WrapChoice, GX.WrapMode> = {
  repeat: GX.WrapMode.REPEAT,
  mirror: GX.WrapMode.MIRROR,
  clamp: GX.WrapMode.CLAMP,
};

export function wrapChoiceOf(mode: GX.WrapMode): WrapChoice {
  return WRAP_TO_CHOICE[mode] ?? 'repeat';
}

export function wrapModeOf(choice: WrapChoice): GX.WrapMode {
  return CHOICE_TO_WRAP[choice];
}

/** The layer's wrapping when both axes agree, or `null` when they do not. */
export function getLayerWrap(sampler: GxSamplerDoc): WrapChoice | null {
  return sampler.wrapS === sampler.wrapT ? wrapChoiceOf(sampler.wrapS) : null;
}

/** Sets both axes at once. The per-axis pair stays reachable in the layer's advanced block. */
export function setLayerWrap(doc: GxMaterialDoc, index: number, choice: WrapChoice): GxMaterialDoc {
  const sampler = doc.samplers[index];
  if (!sampler) return doc;
  const mode = wrapModeOf(choice);
  if (sampler.wrapS === mode && sampler.wrapT === mode) return doc;
  return patchSamplerAt(doc, index, { wrapS: mode, wrapT: mode });
}

export type FilterChoice = 'smooth' | 'pixelated';

/** True for the four `*_MIP_*` filters — the ones that read the texture's mip chain. */
function filterUsesMips(filter: GX.TexFilter): boolean {
  return filter === GX.TexFilter.NEAR_MIP_NEAR
    || filter === GX.TexFilter.LIN_MIP_NEAR
    || filter === GX.TexFilter.NEAR_MIP_LIN
    || filter === GX.TexFilter.LIN_MIP_LIN;
}

/**
 * Smoothed or blocky, read off the magnification filter — the one that decides what a texture
 * looks like close up, which is the thing the author is actually choosing between.
 */
export function getLayerFilter(sampler: GxSamplerDoc): FilterChoice {
  return sampler.magFilter === GX.TexFilter.NEAR ? 'pixelated' : 'smooth';
}

/**
 * Sets magnification and minification together, keeping whether the layer reads its mips. A
 * pixel-art texture that had trilinear filtering becomes "point, discrete mip", not "point, no
 * mip": dropping the mip chain would make it shimmer at distance.
 */
export function setLayerFilter(doc: GxMaterialDoc, index: number, choice: FilterChoice): GxMaterialDoc {
  const sampler = doc.samplers[index];
  if (!sampler || getLayerFilter(sampler) === choice) return doc;
  const mips = filterUsesMips(sampler.minFilter);
  return patchSamplerAt(doc, index, {
    magFilter: choice === 'pixelated' ? GX.TexFilter.NEAR : GX.TexFilter.LINEAR,
    minFilter: choice === 'pixelated'
      ? (mips ? GX.TexFilter.NEAR_MIP_NEAR : GX.TexFilter.NEAR)
      : (mips ? GX.TexFilter.LIN_MIP_LIN : GX.TexFilter.LINEAR),
  });
}

function patchSamplerAt(doc: GxMaterialDoc, index: number, patch: Partial<GxSamplerDoc>): GxMaterialDoc {
  return { ...doc, samplers: doc.samplers.map((sampler, i) => (i === index ? { ...sampler, ...patch } : sampler)) };
}

// ---------------------------------------------------------------------------- shading

/**
 * How the material's rasterised colour is produced, as three named looks rather than as the
 * channel's `lightingEnabled` / `materialSource` pair.
 *
 * - `lit` — the scene's lights shade it.
 * - `vertex` — the mesh's own baked vertex colours, which is what most Mario Kart Wii course
 *   surfaces use (the lightmap is painted into the vertices).
 * - `unlit` — a flat colour from the material itself: emissive signs, skyboxes, UI.
 */
export type ShadingMode = 'lit' | 'vertex' | 'unlit';

/** The colour half of channel 0 is the one every course material actually uses. */
export function getShadingMode(doc: GxMaterialDoc): ShadingMode {
  const channel = doc.channels[0];
  if (!channel) return 'unlit';
  if (channel.color.lightingEnabled) return 'lit';
  return channel.color.materialSource === GX.ColorSrc.VTX ? 'vertex' : 'unlit';
}

/**
 * Writes the mode onto channel 0's colour half. Switching to `lit` leaves the sources alone —
 * lighting reads the material colour or the vertex colour depending on them, and both are
 * legitimate lit setups — so only the switch itself moves.
 */
export function setShadingMode(doc: GxMaterialDoc, mode: ShadingMode): GxMaterialDoc {
  const channel = doc.channels[0];
  if (!channel || getShadingMode(doc) === mode) return doc;
  const color = mode === 'lit'
    ? { ...channel.color, lightingEnabled: true }
    : { ...channel.color, lightingEnabled: false, materialSource: mode === 'vertex' ? GX.ColorSrc.VTX : GX.ColorSrc.REG };
  return { ...doc, channels: doc.channels.map((entry, i) => (i === 0 ? { ...entry, color } : entry)) };
}

/** True when channel 0's colour comes from the material's own colour, so the swatch means something. */
export function usesMaterialColor(doc: GxMaterialDoc): boolean {
  const channel = doc.channels[0];
  return channel !== undefined && channel.color.materialSource === GX.ColorSrc.REG;
}

/** How many of the eight scene lights channel 0's colour half is allowed to see. */
export function countLitLights(doc: GxMaterialDoc): number {
  const mask = doc.channels[0]?.color.litMask ?? 0;
  let count = 0;
  for (let bit = 0; bit < 8; bit++) if ((mask & (1 << bit)) !== 0) count++;
  return count;
}

// ---------------------------------------------------------------------------- material attributes
//
// The Unreal-style material root: Blend Mode, Clip below, Fog, and where the light comes from.
// These sit beside the older Transparency / Shading readers above (which stay, unchanged, for the
// callers that still use them) and obey the same two laws.

/**
 * Unreal's Blend Mode, in the five flavours a Mario Kart Wii material can actually be.
 *
 * - `opaque` — solid; no blending, nothing cut away.
 * - `masked` — solid with hard-edged holes: the alpha test throws away texels below the clip value.
 * - `translucent` — blended over what is behind it by its opacity.
 * - `additive` — added on top of what is behind it: glows, light shafts, sparks.
 * - `modulate` — multiplies what is behind it: shadows and stains painted onto the road.
 */
export type BlendModeChoice = 'opaque' | 'masked' | 'translucent' | 'additive' | 'modulate';

/** What a material reads as. `custom` is any other blend setup; it is shown, never written. */
export type BlendModeReading = BlendModeChoice | 'custom';

export const BLEND_MODE_CHOICES: readonly BlendModeChoice[] = ['opaque', 'masked', 'translucent', 'additive', 'modulate'];

/**
 * In GX the source factor `SRCCLR` (2) means the *destination* colour and the destination factor
 * `SRCCLR` means the source colour, so "multiply by what is behind" has two spellings.
 */
function isModulate(src: GX.BlendFactor, dst: GX.BlendFactor): boolean {
  return (src === GX.BlendFactor.ZERO && dst === GX.BlendFactor.SRCCLR) || (src === GX.BlendFactor.SRCCLR && dst === GX.BlendFactor.ZERO);
}

/**
 * Which blend mode the material is in. Read off the blend unit and the alpha test only, never off
 * the draw pass: retail files do blend in the opaque pass, and that is still "translucent".
 *
 * A material that blends *and* cuts holes (the corpus has a few dozen) reads as translucent; its
 * clip value is still shown and editable (`cutsHoles`).
 */
export function getBlendMode(doc: GxMaterialDoc): BlendModeReading {
  const blend = doc.blend;
  if (blend.mode === GX.BlendMode.NONE) return alphaTestPassesEverything(doc.alphaTest) ? 'opaque' : 'masked';
  if (blend.mode !== GX.BlendMode.BLEND) return 'custom';
  const { srcFactor: src, dstFactor: dst } = blend;
  if (src === GX.BlendFactor.SRCALPHA && dst === GX.BlendFactor.INVSRCALPHA) return 'translucent';
  if ((src === GX.BlendFactor.SRCALPHA || src === GX.BlendFactor.ONE) && dst === GX.BlendFactor.ONE) return 'additive';
  if (isModulate(src, dst)) return 'modulate';
  return 'custom';
}

/** True when the alpha test throws texels away — the material cuts holes, whatever it blends. */
export function cutsHoles(doc: GxMaterialDoc): boolean {
  return !alphaTestPassesEverything(doc.alphaTest);
}

/** True for the modes that draw over what is behind them rather than replacing it. */
export function isBlendedMode(mode: BlendModeReading): boolean {
  return mode === 'translucent' || mode === 'additive' || mode === 'modulate';
}

/**
 * Sets the blend unit, the alpha test, the draw pass and the depth write together, because those
 * four have to agree: a blended surface that still writes depth hides whatever is drawn after it,
 * which is the classic "invisible box around the glass" bug. Solid modes write depth, blended ones
 * do not — the same default Unreal has, and what retail files do (318 of 343 blended course
 * materials leave depth alone). The toggle in Translucency still overrides it afterwards.
 *
 * Returns `doc` itself when the material already reads as `mode`.
 */
export function setBlendMode(doc: GxMaterialDoc, mode: BlendModeChoice): GxMaterialDoc {
  if (getBlendMode(doc) === mode) return doc;
  const solid = mode === 'opaque' || mode === 'masked';
  const blend = (() => {
    switch (mode) {
      case 'opaque':
      case 'masked':
        return { ...doc.blend, mode: GX.BlendMode.NONE };
      case 'translucent':
        return { ...doc.blend, mode: GX.BlendMode.BLEND, srcFactor: GX.BlendFactor.SRCALPHA, dstFactor: GX.BlendFactor.INVSRCALPHA };
      case 'additive':
        return { ...doc.blend, mode: GX.BlendMode.BLEND, srcFactor: GX.BlendFactor.SRCALPHA, dstFactor: GX.BlendFactor.ONE };
      case 'modulate':
        return { ...doc.blend, mode: GX.BlendMode.BLEND, srcFactor: GX.BlendFactor.ZERO, dstFactor: GX.BlendFactor.SRCCLR };
    }
  })();
  return {
    ...doc,
    translucent: !solid,
    blend,
    alphaTest: mode === 'masked' ? cutoutAlphaTest(getClipValue(doc)) : ALPHA_TEST_OFF,
    depth: doc.depth.write === solid ? doc.depth : { ...doc.depth, write: solid },
  };
}

/**
 * Unreal's Opacity Mask Clip Value: the alpha below which a texel is thrown away. The material's
 * own value whenever it cuts holes (masked, or translucent-and-cut), else the halfway point the
 * Masked choice would write.
 */
export function getClipValue(doc: GxMaterialDoc): number {
  return cutsHoles(doc) ? clamp01(doc.alphaTest[clipField(doc.alphaTest)]) : DEFAULT_CUTOUT_THRESHOLD;
}

/**
 * Which of the two comparisons holds the threshold: the first, unless it is a constant pass /
 * fail and the second does the cutting (some object archives write "always AND alpha >= 0.09").
 */
function clipField(test: GxAlphaTestDoc): 'referenceA' | 'referenceB' {
  const constant = (func: GX.CompareType) => func === GX.CompareType.ALWAYS || func === GX.CompareType.NEVER;
  return constant(test.compareA) && !constant(test.compareB) ? 'referenceB' : 'referenceA';
}

/**
 * Moves the clip value: that one reference, nothing else. A material that cuts nothing has no clip
 * value of its own (the row is not shown), so this leaves it alone rather than invent a test.
 */
export function setClipValue(doc: GxMaterialDoc, value: number): GxMaterialDoc {
  if (!cutsHoles(doc)) return doc;
  const field = clipField(doc.alphaTest);
  const next = clamp01(value);
  if (doc.alphaTest[field] === next) return doc;
  return { ...doc, alphaTest: { ...doc.alphaTest, [field]: next } };
}

/** Whether the material fades into the track's fog. The game fogs a material with a fog index. */
export function isFogged(doc: GxMaterialDoc): boolean {
  return doc.fogIndex >= 0;
}

/**
 * Turns fog on or off. Off is index -1, the value the sky and self-lit signs carry; on is
 * `restoreIndex` (the index the material had before it was switched off, when the caller kept it),
 * else 0 — the course's fog.
 */
export function setFogged(doc: GxMaterialDoc, fogged: boolean, restoreIndex = 0): GxMaterialDoc {
  if (isFogged(doc) === fogged) return doc;
  return { ...doc, fogIndex: fogged ? Math.max(0, Math.round(restoreIndex)) : -1 };
}

// ---------------------------------------------------------------------------- where the light comes from
//
// What "lit" means on a track, as the renderer applies it (noclip's `LightSet` in `rres/brres.ts`,
// following NW4R): a material's light set (`lightSetIndex`) picks one of the track's lights from
// `posteffect.blight`. When it names a set with a light in it, the renderer switches channel 0's
// lighting on by itself, fills in the light mask, and replaces the ambient colour with the track's
// ambient. A material with no light set gets no light at all: switching its lighting on only
// multiplies by the ambient colour, which is white on almost every retail material, so it looks
// exactly like vertex colours. (441 of the 661 "lit" course materials in the RetroRewind6 corpus
// are in that state.) The readers below therefore describe what is drawn, not just the switch.

/** How many track lights a material can pick. The course `.blight` gives eight to models. */
export const TRACK_LIGHT_COUNT = 8;

/**
 * Where a surface's light comes from, in an author's words.
 *
 * - `baked` — the mesh's vertex colours, which is where a Mario Kart Wii course keeps its lighting.
 * - `flat` — one flat colour from the material: a tint, no shading.
 * - `scene` — the track's lights, on a surface of one colour (the tint).
 * - `sceneBaked` — the track's lights, multiplied over the vertex colours.
 */
export type LightFrom = 'baked' | 'flat' | 'scene' | 'sceneBaked';

export const LIGHT_FROM_CHOICES: readonly LightFrom[] = ['baked', 'sceneBaked', 'scene', 'flat'];

/** True when the light set names one of the track's lights, so the track lights this material. */
export function hasTrackLight(doc: GxMaterialDoc): boolean {
  return doc.lightSetIndex >= 0 && doc.lightSetIndex < TRACK_LIGHT_COUNT;
}

/**
 * Where the light comes from, or null when the material has no lighting channel at all. A
 * material with a track light reads as lit even with its own switch off, because that is what is
 * drawn (see above).
 */
export function getLightFrom(doc: GxMaterialDoc): LightFrom | null {
  const channel = doc.channels[0];
  if (!channel) return null;
  const vertex = channel.color.materialSource === GX.ColorSrc.VTX;
  const lit = channel.color.lightingEnabled || hasTrackLight(doc);
  if (lit) return vertex ? 'sceneBaked' : 'scene';
  return vertex ? 'baked' : 'flat';
}

/** A lighting channel with the switch off, reading vertex colours: what a fresh material has. */
function blankChannel(): GxChannelDoc {
  const control: GxChannelControlDoc = {
    lightingEnabled: false,
    materialSource: GX.ColorSrc.VTX,
    ambientSource: GX.ColorSrc.REG,
    litMask: 0,
    diffuseFunction: GX.DiffuseFunction.NONE,
    attenuationFunction: GX.AttenuationFunction.NONE,
  };
  return { materialColor: { r: 1, g: 1, b: 1, a: 1 }, ambientColor: { r: 1, g: 1, b: 1, a: 1 }, color: { ...control }, alpha: { ...control } };
}

function sameControl(a: GxChannelControlDoc, b: GxChannelControlDoc): boolean {
  return a.lightingEnabled === b.lightingEnabled && a.materialSource === b.materialSource && a.ambientSource === b.ambientSource
    && a.litMask === b.litMask && a.diffuseFunction === b.diffuseFunction && a.attenuationFunction === b.attenuationFunction;
}

/**
 * Sets where the light comes from: channel 0's switch and base-colour source, and the light set.
 *
 * - The alpha half follows the colour half when the two were identical, as they are on 98% of
 *   retail materials, so the pair stays in step; a material that set them apart keeps its alpha.
 * - Turning the track's lights on also gives the channel a falloff when it had none ("clamp" and
 *   "spot", what every retail lit material uses) — without one the light would not shade — and
 *   picks Light 1 when no track light was chosen, because without one nothing reaches it.
 * - Turning them off clears the light set, because a material that names one is lit regardless.
 * - A material without a lighting channel gets one: there is no other way to say the choice.
 *
 * Returns `doc` itself when the material already reads as `next`.
 */
export function setLightFrom(doc: GxMaterialDoc, next: LightFrom): GxMaterialDoc {
  if (getLightFrom(doc) === next) return doc;
  const channels = doc.channels.length > 0 ? doc.channels : [blankChannel()];
  const channel = channels[0];
  const lit = next === 'scene' || next === 'sceneBaked';
  const patch = (control: GxChannelControlDoc): GxChannelControlDoc => {
    const updated: GxChannelControlDoc = {
      ...control,
      lightingEnabled: lit,
      materialSource: next === 'baked' || next === 'sceneBaked' ? GX.ColorSrc.VTX : GX.ColorSrc.REG,
    };
    if (lit && control.diffuseFunction === GX.DiffuseFunction.NONE) updated.diffuseFunction = GX.DiffuseFunction.CLAMP;
    if (lit && control.attenuationFunction === GX.AttenuationFunction.NONE) updated.attenuationFunction = GX.AttenuationFunction.SPOT;
    return updated;
  };
  const color = patch(channel.color);
  const alpha = sameControl(channel.color, channel.alpha) ? patch(channel.alpha) : channel.alpha;
  const lightSetIndex = lit ? (hasTrackLight(doc) ? doc.lightSetIndex : 0) : hasTrackLight(doc) ? -1 : doc.lightSetIndex;
  return {
    ...doc,
    lightSetIndex,
    channels: channels.map((entry, i) => (i === 0 ? { ...entry, color, alpha } : entry)),
  };
}

/**
 * The track light the material picks: 0..7 for Light 1..8, `null` for none. Any other stored index
 * (a custom track's light set past the eighth) comes back as itself, for a "Custom" entry.
 */
export function getTrackLight(doc: GxMaterialDoc): number | null {
  return doc.lightSetIndex < 0 ? null : doc.lightSetIndex;
}

/** Sets the light set and nothing else. `null` stores -1, unless the material already has no set. */
export function setTrackLight(doc: GxMaterialDoc, light: number | null): GxMaterialDoc {
  if (light === null) return doc.lightSetIndex < 0 ? doc : { ...doc, lightSetIndex: -1 };
  const index = Math.max(0, Math.round(light));
  return doc.lightSetIndex === index ? doc : { ...doc, lightSetIndex: index };
}

/**
 * True when the track replaces the material's ambient colour with its own — whenever the material
 * has a track light. The swatch is then a no-op on a track, so the panel says where it comes from
 * instead of offering it.
 */
export function ambientOverridden(doc: GxMaterialDoc): boolean {
  return hasTrackLight(doc);
}

/**
 * Lighting switched on with no track light to receive: on a track this draws exactly like vertex
 * colours (times the ambient colour). The panel warns, and offers to pick Light 1.
 */
export function litWithoutTrackLight(doc: GxMaterialDoc): boolean {
  return doc.channels[0]?.color.lightingEnabled === true && !hasTrackLight(doc);
}

// ---------------------------------------------------------------------------- colours in use

/** A colour slot the shader reads, and the 1-based stage numbers that read it. */
export interface ColorSlotUsage {
  slot: number;
  stages: number[];
}

const KONST_COLOR_SLOT_FIRST = GX.KonstColorSel.KCSEL_K0; // 0x0C, the four whole K registers
const KONST_SWIZZLE_FIRST = 0x10; // K0[RRR] .. K3[AAA] for colour, K0[R] .. K3[A] for alpha

/** The K slot a konst *colour* selection reads, or -1 for the hardware fractions. */
export function konstColorSlot(sel: number): number {
  if (sel >= KONST_COLOR_SLOT_FIRST && sel <= GX.KonstColorSel.KCSEL_K3) return sel - KONST_COLOR_SLOT_FIRST;
  if (sel >= KONST_SWIZZLE_FIRST && sel <= GX.KonstColorSel.KCSEL_K3_A) return (sel - KONST_SWIZZLE_FIRST) % 4;
  return -1;
}

/** The K slot a konst *alpha* selection reads, or -1 for the fractions. */
export function konstAlphaSlot(sel: number): number {
  if (sel >= KONST_SWIZZLE_FIRST && sel <= GX.KonstAlphaSel.KASEL_K3_A) return (sel - KONST_SWIZZLE_FIRST) % 4;
  return -1;
}

function stageReadsKonstColor(stage: GxTevStageDoc): boolean {
  return stage.colorInA === GX.CC.KONST || stage.colorInB === GX.CC.KONST
    || stage.colorInC === GX.CC.KONST || stage.colorInD === GX.CC.KONST;
}

function stageReadsKonstAlpha(stage: GxTevStageDoc): boolean {
  return stage.alphaInA === GX.CA.KONST || stage.alphaInB === GX.CA.KONST
    || stage.alphaInC === GX.CA.KONST || stage.alphaInD === GX.CA.KONST;
}

/**
 * Which of the four konst colours the stages actually sample, and where.
 *
 * A stage names a konst selection whether or not any of its inputs is `KONST`, so reading the
 * selection alone would report all four as "in use" on nearly every retail material. Only a
 * stage with a `KONST` input counts.
 */
export function usedKonstColors(stages: readonly GxTevStageDoc[]): ColorSlotUsage[] {
  const byslot = new Map<number, number[]>();
  stages.forEach((stage, index) => {
    const slots: number[] = [];
    if (stageReadsKonstColor(stage)) slots.push(konstColorSlot(stage.konstColorSel));
    if (stageReadsKonstAlpha(stage)) slots.push(konstAlphaSlot(stage.konstAlphaSel));
    for (const slot of slots) {
      if (slot < 0) continue;
      const list = byslot.get(slot) ?? [];
      if (!list.includes(index + 1)) list.push(index + 1);
      byslot.set(slot, list);
    }
  });
  return [...byslot.entries()].sort((a, b) => a[0] - b[0]).map(([slot, stagesUsing]) => ({ slot, stages: stagesUsing }));
}

const COLOR_REGISTER_READS: Record<number, number> = {
  [GX.CC.C0]: 0, [GX.CC.A0]: 0,
  [GX.CC.C1]: 1, [GX.CC.A1]: 1,
  [GX.CC.C2]: 2, [GX.CC.A2]: 2,
};

const ALPHA_REGISTER_READS: Record<number, number> = {
  [GX.CA.A0]: 0, [GX.CA.A1]: 1, [GX.CA.A2]: 2,
};

/** `GX.Register.REG0..REG2` are 1..3; `PREV` is 0 and is not one of the three start colours. */
function registerWritten(regId: number): number {
  return regId >= GX.Register.REG0 && regId <= GX.Register.REG2 ? regId - GX.Register.REG0 : -1;
}

/**
 * Which of C0..C2 the shader reads *before* anything has written to it — the only case in which
 * the register's stored start value affects what is drawn. A register a stage writes on its way
 * past is a scratch variable, and editing its start colour would do nothing.
 */
export function usedColorRegisters(stages: readonly GxTevStageDoc[]): ColorSlotUsage[] {
  const written = new Set<number>();
  const byslot = new Map<number, number[]>();
  stages.forEach((stage, index) => {
    const reads = new Set<number>();
    for (const input of [stage.colorInA, stage.colorInB, stage.colorInC, stage.colorInD]) {
      const slot = COLOR_REGISTER_READS[input];
      if (slot !== undefined) reads.add(slot);
    }
    for (const input of [stage.alphaInA, stage.alphaInB, stage.alphaInC, stage.alphaInD]) {
      const slot = ALPHA_REGISTER_READS[input];
      if (slot !== undefined) reads.add(slot);
    }
    for (const slot of reads) {
      if (written.has(slot)) continue;
      const list = byslot.get(slot) ?? [];
      list.push(index + 1);
      byslot.set(slot, list);
    }
    // The write happens after this stage's own reads, so it only shadows later stages.
    const colorOut = registerWritten(stage.colorRegId);
    const alphaOut = registerWritten(stage.alphaRegId);
    if (colorOut >= 0) written.add(colorOut);
    if (alphaOut >= 0) written.add(alphaOut);
  });
  return [...byslot.entries()].sort((a, b) => a[0] - b[0]).map(([slot, stagesUsing]) => ({ slot, stages: stagesUsing }));
}

/** "stage 2" / "stages 1 and 3" / "stages 1, 2 and 4", for the caption under a colour swatch. */
export function describeStages(stages: readonly number[]): string {
  if (stages.length === 0) return 'no stage';
  const word = stages.length === 1 ? 'stage' : 'stages';
  if (stages.length === 1) return `${word} ${stages[0]}`;
  return `${word} ${stages.slice(0, -1).join(', ')} and ${stages[stages.length - 1]}`;
}

// ---------------------------------------------------------------------------- summary line

/**
 * One sentence describing what the material is, for the strip under the inspector header. Built
 * from the same getters the controls use, so it can never disagree with them.
 */
export function describeMaterial(doc: GxMaterialDoc): string {
  const parts: string[] = [];
  const blend = getBlendMode(doc);
  parts.push(blend === 'custom' ? 'Custom blend' : `${blend.charAt(0).toUpperCase()}${blend.slice(1)}`);
  const light = getLightFrom(doc);
  parts.push(light === null ? 'no lighting'
    : light === 'baked' ? 'vertex-lit'
    : light === 'flat' ? 'flat colour'
    : 'lit by the track');
  parts.push(doc.samplers.length === 0
    ? 'no texture'
    : `${doc.samplers.length} texture${doc.samplers.length === 1 ? '' : 's'}`);
  if (isTwoSided(doc)) parts.push('two-sided');
  return `${parts.join(' · ')}.`;
}

/**
 * Whether any stage reads lighting channel `channel` (0 or 1) — the only case in which that
 * channel's settings change what is drawn, so the Lighting category is worth showing.
 */
export function readsLightingChannel(stages: readonly GxTevStageDoc[], channel: 0 | 1 = 0): boolean {
  const ras = channel === 0 ? GX.RasColorChannelID.COLOR0A0 : GX.RasColorChannelID.COLOR1A1;
  return stages.some((stage) => stage.channelId === ras && (
    [stage.colorInA, stage.colorInB, stage.colorInC, stage.colorInD].some((input) => input === GX.CC.RASC || input === GX.CC.RASA)
    || [stage.alphaInA, stage.alphaInB, stage.alphaInC, stage.alphaInD].some((input) => input === GX.CA.RASA)));
}

/**
 * What a Vertex colour node reading lighting channel `channel` actually hands the graph, as its
 * card title: "Lighting" (the track's light on a flat surface), "Lit vertex colour", "Vertex
 * colour" or "Material colour". The second channel says so ("Vertex colour 2"); anything that is
 * not one of the two channels returns null and keeps its own name.
 */
export function lightingSourceTitle(doc: GxMaterialDoc | null | undefined, channel: number): string | null {
  if (channel !== GX.RasColorChannelID.COLOR0A0 && channel !== GX.RasColorChannelID.COLOR1A1) return null;
  const suffix = channel === GX.RasColorChannelID.COLOR1A1 ? ' 2' : '';
  const entry = doc?.channels[channel];
  if (!doc || !entry) return `Vertex colour${suffix}`;
  // The track only lights channel 1 (index 0), and does it whenever the material has a track light.
  const lit = entry.color.lightingEnabled || (channel === GX.RasColorChannelID.COLOR0A0 && hasTrackLight(doc));
  const vertex = entry.color.materialSource === GX.ColorSrc.VTX;
  const title = lit ? (vertex ? 'Lit vertex colour' : 'Lighting') : vertex ? 'Vertex colour' : 'Material colour';
  return `${title}${suffix}`;
}

/** The look a preset asks for (`ShaderGraphPreset.attributes`), written with the same setters the panel uses. */
export function applyMaterialAttributes(doc: GxMaterialDoc, attributes: MaterialAttributesPreset | undefined): GxMaterialDoc {
  if (!attributes) return doc;
  let next = doc;
  if (attributes.blendMode !== undefined) next = setBlendMode(next, attributes.blendMode);
  if (attributes.lightFrom !== undefined) next = setLightFrom(next, attributes.lightFrom);
  if (attributes.twoSided !== undefined) next = setTwoSided(next, attributes.twoSided);
  return next;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}
