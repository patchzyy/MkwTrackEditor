// The Unreal-style material attributes: Blend Mode, Clip below, Fog, and where the light comes
// from. Same two laws as the rest of `materialSimple`: writing back what was read is the identity
// (by reference), and a setter touches only the fields its choice is about.

import { describe, expect, it } from 'vitest';
import * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import { createDefaultMaterialDoc, type GxMaterialDoc } from '../../lib/gxMaterial';
import { addLayer } from './materialDoc';
import {
  BLEND_MODE_CHOICES,
  LIGHT_FROM_CHOICES,
  ambientOverridden,
  applyMaterialAttributes,
  cutsHoles,
  describeMaterial,
  lightingSourceTitle,
  readsLightingChannel,
  getBlendMode,
  getClipValue,
  getLightFrom,
  getTrackLight,
  hasTrackLight,
  isBlendedMode,
  isFogged,
  litWithoutTrackLight,
  setBlendMode,
  setClipValue,
  setFogged,
  setLightFrom,
  setTrackLight,
  type BlendModeChoice,
} from './materialSimple';

function doc(): GxMaterialDoc {
  return addLayer(createDefaultMaterialDoc('road', 0), 'asphalt');
}

/** Every top-level field whose value differs between two documents. */
function changedFields(a: GxMaterialDoc, b: GxMaterialDoc): string[] {
  return (Object.keys(a) as Array<keyof GxMaterialDoc>).filter((key) => JSON.stringify(a[key]) !== JSON.stringify(b[key])).sort();
}

function withBlend(base: GxMaterialDoc, src: GX.BlendFactor, dst: GX.BlendFactor, mode = GX.BlendMode.BLEND): GxMaterialDoc {
  return { ...base, blend: { ...base.blend, mode, srcFactor: src, dstFactor: dst } };
}

// ---------------------------------------------------------------------------- blend mode

describe('blend mode', () => {
  it('reads every flavour the corpus has', () => {
    const base = doc();
    expect(getBlendMode(base)).toBe('opaque');
    expect(getBlendMode({ ...base, alphaTest: { compareA: GX.CompareType.GEQUAL, referenceA: 0.5, op: GX.AlphaOp.AND, compareB: GX.CompareType.LEQUAL, referenceB: 1 } })).toBe('masked');
    expect(getBlendMode(withBlend(base, GX.BlendFactor.SRCALPHA, GX.BlendFactor.INVSRCALPHA))).toBe('translucent');
    expect(getBlendMode(withBlend(base, GX.BlendFactor.SRCALPHA, GX.BlendFactor.ONE))).toBe('additive');
    expect(getBlendMode(withBlend(base, GX.BlendFactor.ONE, GX.BlendFactor.ONE))).toBe('additive');
    expect(getBlendMode(withBlend(base, GX.BlendFactor.ZERO, GX.BlendFactor.SRCCLR))).toBe('modulate');
    // As a source factor, SRCCLR means the destination colour: the other spelling of modulate.
    expect(getBlendMode(withBlend(base, GX.BlendFactor.SRCCLR, GX.BlendFactor.ZERO))).toBe('modulate');
  });

  it('calls anything else custom, including subtract and logic blending', () => {
    const base = doc();
    expect(getBlendMode(withBlend(base, GX.BlendFactor.SRCCLR, GX.BlendFactor.INVSRCALPHA))).toBe('custom');
    expect(getBlendMode(withBlend(base, GX.BlendFactor.SRCALPHA, GX.BlendFactor.SRCALPHA))).toBe('custom');
    expect(getBlendMode(withBlend(base, GX.BlendFactor.ONE, GX.BlendFactor.ONE, GX.BlendMode.SUBTRACT))).toBe('custom');
    expect(getBlendMode(withBlend(base, GX.BlendFactor.ONE, GX.BlendFactor.ZERO, GX.BlendMode.LOGIC))).toBe('custom');
  });

  it('ignores the draw pass: blending in the opaque pass is still translucent', () => {
    const blended = { ...withBlend(doc(), GX.BlendFactor.SRCALPHA, GX.BlendFactor.INVSRCALPHA), translucent: false };
    expect(getBlendMode(blended)).toBe('translucent');
  });

  it('reads a translucent material that also cuts holes as translucent, and still reports the cut', () => {
    const base = withBlend(doc(), GX.BlendFactor.SRCALPHA, GX.BlendFactor.INVSRCALPHA);
    const cut = { ...base, alphaTest: { compareA: GX.CompareType.GEQUAL, referenceA: 0.3, op: GX.AlphaOp.AND, compareB: GX.CompareType.LEQUAL, referenceB: 1 } };
    expect(getBlendMode(cut)).toBe('translucent');
    expect(cutsHoles(cut)).toBe(true);
    expect(getClipValue(cut)).toBeCloseTo(0.3);
  });

  it('round-trips every choice through every other', () => {
    for (const from of BLEND_MODE_CHOICES) {
      for (const to of BLEND_MODE_CHOICES) {
        const start = setBlendMode(doc(), from);
        expect(getBlendMode(start)).toBe(from);
        expect(getBlendMode(setBlendMode(start, to))).toBe(to);
      }
    }
  });

  it('touches only the blend unit, the alpha test, the draw pass and the depth write', () => {
    const base = doc();
    for (const mode of BLEND_MODE_CHOICES) {
      if (mode === 'opaque') continue;
      const next = setBlendMode(base, mode);
      for (const field of changedFields(base, next)) expect(['alphaTest', 'blend', 'depth', 'translucent']).toContain(field);
      // Only `write` moves inside depth.
      expect({ ...next.depth, write: base.depth.write }).toEqual(base.depth);
    }
  });

  it('draws blended modes after the solid pass without writing depth, and solid ones with it', () => {
    const base = doc();
    for (const mode of BLEND_MODE_CHOICES) {
      const next = setBlendMode(setBlendMode(base, mode === 'opaque' ? 'translucent' : 'opaque'), mode);
      expect(next.translucent).toBe(isBlendedMode(mode));
      expect(next.depth.write).toBe(!isBlendedMode(mode));
    }
  });

  it('writes the cut-off when masking and clears it otherwise', () => {
    const masked = setBlendMode(doc(), 'masked');
    expect(cutsHoles(masked)).toBe(true);
    expect(getClipValue(masked)).toBe(0.5);
    for (const mode of ['opaque', 'translucent', 'additive', 'modulate'] as BlendModeChoice[]) {
      expect(cutsHoles(setBlendMode(masked, mode))).toBe(false);
    }
  });

  it('keeps the logic operation and the constant alpha', () => {
    const base = { ...doc(), blend: { ...doc().blend, logicOp: GX.LogicOp.XOR, constantAlphaEnabled: true, constantAlpha: 0.25 } };
    const next = setBlendMode(base, 'additive');
    expect(next.blend.logicOp).toBe(GX.LogicOp.XOR);
    expect(next.blend.constantAlphaEnabled).toBe(true);
    expect(next.blend.constantAlpha).toBe(0.25);
  });
});

// ---------------------------------------------------------------------------- clip value

describe('clip value', () => {
  it('moves only the reference that does the cutting', () => {
    const masked = setBlendMode(doc(), 'masked');
    const next = setClipValue(masked, 0.75);
    expect(next.alphaTest).toEqual({ ...masked.alphaTest, referenceA: 0.75 });
  });

  it('finds the threshold in the second comparison when the first is a constant', () => {
    const base = { ...doc(), alphaTest: { compareA: GX.CompareType.ALWAYS, referenceA: 0, op: GX.AlphaOp.AND, compareB: GX.CompareType.GEQUAL, referenceB: 0.086 } };
    expect(getClipValue(base)).toBeCloseTo(0.086);
    expect(setClipValue(base, 0.2).alphaTest).toEqual({ ...base.alphaTest, referenceB: 0.2 });
  });

  it('leaves a material that cuts nothing alone', () => {
    const base = doc();
    expect(getClipValue(base)).toBe(0.5);
    expect(setClipValue(base, 0.3)).toBe(base);
  });

  it('clamps to 0..1', () => {
    const masked = setBlendMode(doc(), 'masked');
    expect(setClipValue(masked, 7).alphaTest.referenceA).toBe(1);
  });
});

// ---------------------------------------------------------------------------- fog

describe('fog', () => {
  it('reads the fog index', () => {
    expect(isFogged({ ...doc(), fogIndex: 0 })).toBe(true);
    expect(isFogged({ ...doc(), fogIndex: 4 })).toBe(true);
    expect(isFogged({ ...doc(), fogIndex: -1 })).toBe(false);
  });

  it('switches off to -1 and back on to the course fog, or the index the caller kept', () => {
    const fogged = { ...doc(), fogIndex: 4 };
    const off = setFogged(fogged, false);
    expect(off.fogIndex).toBe(-1);
    expect(setFogged(off, true).fogIndex).toBe(0);
    expect(setFogged(off, true, 4).fogIndex).toBe(4);
    expect(changedFields(fogged, off)).toEqual(['fogIndex']);
  });

  it('keeps an existing index when it is already on', () => {
    const fogged = { ...doc(), fogIndex: 4 };
    expect(setFogged(fogged, true)).toBe(fogged);
  });
});

// ---------------------------------------------------------------------------- light

describe('where the light comes from', () => {
  it('reads the four looks off channel 0', () => {
    const base = doc(); // stock: switch off, vertex colours
    expect(getLightFrom(base)).toBe('baked');
    const control = base.channels[0].color;
    const at = (lightingEnabled: boolean, materialSource: GX.ColorSrc, lightSetIndex = 0) => ({
      ...base,
      lightSetIndex,
      channels: [{ ...base.channels[0], color: { ...control, lightingEnabled, materialSource } }],
    });
    expect(getLightFrom(at(true, GX.ColorSrc.VTX))).toBe('sceneBaked');
    expect(getLightFrom(at(true, GX.ColorSrc.REG))).toBe('scene');
    expect(getLightFrom(at(false, GX.ColorSrc.REG, -1))).toBe('flat');
    expect(getLightFrom({ ...base, channels: [] })).toBeNull();
  });

  it('reads a material with a track light as lit, because the track lights it regardless', () => {
    const base = { ...doc(), lightSetIndex: 0 };
    expect(base.channels[0].color.lightingEnabled).toBe(false);
    expect(getLightFrom(base)).toBe('sceneBaked');
    // A set past the eighth names no light, so it does not.
    expect(getLightFrom({ ...doc(), lightSetIndex: 20 })).toBe('baked');
  });

  it('round-trips every choice through every other', () => {
    for (const from of LIGHT_FROM_CHOICES) {
      for (const to of LIGHT_FROM_CHOICES) {
        const start = setLightFrom(doc(), from);
        expect(getLightFrom(start)).toBe(from);
        expect(getLightFrom(setLightFrom(start, to))).toBe(to);
      }
    }
  });

  it('touches only channel 0 and the light set', () => {
    const base = doc();
    for (const choice of LIGHT_FROM_CHOICES) {
      const next = setLightFrom(base, choice);
      for (const field of changedFields(base, next)) expect(['channels', 'lightSetIndex']).toContain(field);
      expect(next.channels[0].materialColor).toEqual(base.channels[0].materialColor);
      expect(next.channels[0].ambientColor).toEqual(base.channels[0].ambientColor);
    }
  });

  it('picks Light 1 and gives the channel a falloff when the track lights go on', () => {
    const next = setLightFrom(doc(), 'sceneBaked');
    expect(next.lightSetIndex).toBe(0);
    expect(next.channels[0].color.lightingEnabled).toBe(true);
    expect(next.channels[0].color.diffuseFunction).toBe(GX.DiffuseFunction.CLAMP);
    expect(next.channels[0].color.attenuationFunction).toBe(GX.AttenuationFunction.SPOT);
    expect(litWithoutTrackLight(next)).toBe(false);
  });

  it('keeps a track light the material already picked', () => {
    const next = setLightFrom({ ...doc(), lightSetIndex: 3, channels: [{ ...doc().channels[0], color: { ...doc().channels[0].color, materialSource: GX.ColorSrc.REG } }] }, 'scene');
    // lightSetIndex 3 already reads as lit ('scene' wanted, reads 'scene'): the identity.
    expect(next.lightSetIndex).toBe(3);
    const fromBaked = setLightFrom({ ...doc(), lightSetIndex: 5 }, 'scene');
    expect(fromBaked.lightSetIndex).toBe(5);
  });

  it('clears the light set when the track lights go off, so the choice is what is drawn', () => {
    const lit = setLightFrom(doc(), 'sceneBaked');
    const baked = setLightFrom(lit, 'baked');
    expect(baked.lightSetIndex).toBe(-1);
    expect(getLightFrom(baked)).toBe('baked');
  });

  it('keeps the alpha half in step only when it was in step', () => {
    const base = doc();
    const inStep = setLightFrom(base, 'scene');
    expect(inStep.channels[0].alpha).toEqual(inStep.channels[0].color);
    const apart = { ...base, channels: [{ ...base.channels[0], alpha: { ...base.channels[0].alpha, materialSource: GX.ColorSrc.REG } }] };
    expect(setLightFrom(apart, 'sceneBaked').channels[0].alpha).toBe(apart.channels[0].alpha);
  });

  it('leaves the second channel alone', () => {
    const base = doc();
    const two = { ...base, channels: [base.channels[0], { ...base.channels[0], materialColor: { r: 0.2, g: 0.3, b: 0.4, a: 1 } }] };
    expect(setLightFrom(two, 'scene').channels[1]).toBe(two.channels[1]);
  });

  it('gives a channel to a material that has none', () => {
    const none = { ...doc(), channels: [] };
    const next = setLightFrom(none, 'baked');
    expect(next.channels).toHaveLength(1);
    expect(getLightFrom(next)).toBe('baked');
  });
});

describe('track light', () => {
  it('reads and writes the light set and nothing else', () => {
    const base = doc();
    expect(getTrackLight(base)).toBeNull();
    const next = setTrackLight(base, 2);
    expect(next.lightSetIndex).toBe(2);
    expect(changedFields(base, next)).toEqual(['lightSetIndex']);
    expect(getTrackLight(next)).toBe(2);
    expect(setTrackLight(next, null).lightSetIndex).toBe(-1);
  });

  it('keeps a custom index as itself', () => {
    expect(getTrackLight({ ...doc(), lightSetIndex: 20 })).toBe(20);
    expect(hasTrackLight({ ...doc(), lightSetIndex: 20 })).toBe(false);
  });

  it('says when the ambient colour comes from the track, and when lighting has nothing to receive', () => {
    const lit = setLightFrom(doc(), 'sceneBaked');
    expect(ambientOverridden(lit)).toBe(true);
    const noLight = setTrackLight(lit, null);
    expect(ambientOverridden(noLight)).toBe(false);
    expect(litWithoutTrackLight(noLight)).toBe(true);
    expect(litWithoutTrackLight(doc())).toBe(false);
  });
});

// ---------------------------------------------------------------------------- identity

describe('reading and writing back the attributes changes nothing', () => {
  function samples(): GxMaterialDoc[] {
    const base = doc();
    const out: GxMaterialDoc[] = [base, { ...base, channels: [] }, { ...base, fogIndex: 4 }, { ...base, lightSetIndex: 20 }, { ...base, lightSetIndex: -2 }];
    for (const mode of BLEND_MODE_CHOICES) out.push(setBlendMode(base, mode));
    for (const light of LIGHT_FROM_CHOICES) out.push(setLightFrom(base, light));
    out.push(withBlend(base, GX.BlendFactor.SRCCLR, GX.BlendFactor.INVSRCALPHA));
    out.push({ ...base, alphaTest: { compareA: GX.CompareType.ALWAYS, referenceA: 0, op: GX.AlphaOp.AND, compareB: GX.CompareType.GEQUAL, referenceB: 0.086 } });
    out.push({ ...base, alphaTest: { compareA: GX.CompareType.LESS, referenceA: 0.25, op: GX.AlphaOp.OR, compareB: GX.CompareType.GREATER, referenceB: 0.75 } });
    // Lit with no track light: the state 441 retail course materials are in.
    out.push({ ...base, channels: [{ ...base.channels[0], color: { ...base.channels[0].color, lightingEnabled: true } }] });
    return out;
  }

  it('is the identity for every attribute control', () => {
    for (const sample of samples()) {
      const mode = getBlendMode(sample);
      if (mode !== 'custom') expect(setBlendMode(sample, mode)).toBe(sample);
      expect(setClipValue(sample, getClipValue(sample))).toBe(sample);
      expect(setFogged(sample, isFogged(sample))).toBe(sample);
      const light = getLightFrom(sample);
      if (light !== null) expect(setLightFrom(sample, light)).toBe(sample);
      expect(setTrackLight(sample, getTrackLight(sample))).toBe(sample);
    }
  });
});

// ---------------------------------------------------------------------------- helpers around the panel

describe('what a Vertex colour node is called', () => {
  it('follows the channel: lighting, lit vertex colour, vertex colour, material colour', () => {
    expect(lightingSourceTitle(doc(), 0)).toBe('Vertex colour');
    expect(lightingSourceTitle(setLightFrom(doc(), 'sceneBaked'), 0)).toBe('Lit vertex colour');
    expect(lightingSourceTitle(setLightFrom(doc(), 'scene'), 0)).toBe('Lighting');
    expect(lightingSourceTitle(setLightFrom(doc(), 'flat'), 0)).toBe('Material colour');
  });

  it('numbers the second channel and leaves the bump and black sources alone', () => {
    const base = doc();
    expect(lightingSourceTitle({ ...base, channels: [base.channels[0], base.channels[0]] }, 1)).toBe('Vertex colour 2');
    expect(lightingSourceTitle(base, GX.RasColorChannelID.ALPHA_BUMP)).toBeNull();
    expect(lightingSourceTitle(base, GX.RasColorChannelID.COLOR_ZERO)).toBeNull();
    expect(lightingSourceTitle(null, 0)).toBe('Vertex colour');
  });
});

describe('whether the stages read a lighting channel', () => {
  it('sees a colour or alpha read of the channel, and nothing else', () => {
    const base = doc(); // TEXC x RASC
    expect(readsLightingChannel(base.tevStages, 0)).toBe(true);
    expect(readsLightingChannel(base.tevStages, 1)).toBe(false);
    const noRead = base.tevStages.map((stage) => ({ ...stage, colorInC: GX.CC.KONST, alphaInC: GX.CA.KONST }));
    expect(readsLightingChannel(noRead, 0)).toBe(false);
  });
});

describe('preset attributes', () => {
  it("applies the blend mode, the light and the sides with the panel's own setters", () => {
    const next = applyMaterialAttributes(doc(), { blendMode: 'additive', lightFrom: 'sceneBaked', twoSided: true });
    expect(getBlendMode(next)).toBe('additive');
    expect(getLightFrom(next)).toBe('sceneBaked');
    expect(next.cullMode).toBe(GX.CullMode.NONE);
  });

  it('changes nothing without attributes, or when the material already looks that way', () => {
    const base = doc();
    expect(applyMaterialAttributes(base, undefined)).toBe(base);
    expect(applyMaterialAttributes(base, { blendMode: 'opaque', lightFrom: 'baked' })).toBe(base);
  });
});

describe('the one-line summary', () => {
  it("speaks in the panel's own words", () => {
    expect(describeMaterial(setBlendMode(setLightFrom(doc(), 'scene'), 'additive'))).toBe('Additive · lit by the track · 1 texture.');
  });
});
