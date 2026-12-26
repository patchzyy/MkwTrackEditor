// The material Details' categories, rendered on their own: the rows each one shows for a given
// material, and that none of them puts GX words in front of the user.

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createDefaultMaterialDoc, type GxMaterialDoc } from '../../../lib/gxMaterial';
import { addLayer } from '../materialDoc';
import { setBlendMode, setLightFrom, setTrackLight } from '../materialSimple';
import * as library from '../../../lib/gxMaterial';
import { autoLayout, type EditorShaderGraph } from '../graphModel';
import { detectLook } from '../looks';
import { AppearanceCategory, BlendRows, BlockedLine, MaterialAdvancedCategory } from '../SimpleMaterialSections';
import type { SimpleMaterial } from '../useSimpleMaterial';
import { LightingSection } from './LightingSection';
import { TranslucencySection } from './TranslucencySection';

const noop = () => {};

/** What `useSimpleMaterial` hands the sections, without React state: nothing commits. */
function simple(material: GxMaterialDoc, graph: EditorShaderGraph = autoLayout(library.decompileShader(material))): SimpleMaterial {
  const ctx = { doc: material, graph, animations: library.createEmptyMaterialAnimDoc(), textures: [{ name: 'asphalt' }] };
  const notReady = { ok: false as const, reason: '' };
  return {
    library,
    ctx,
    looks: library.SHADER_GRAPH_PRESETS,
    current: detectLook(graph, material, library.SHADER_GRAPH_PRESETS),
    run: () => true,
    commit: () => true,
    blocked: null,
    clearBlocked: noop,
    applyLook: () => notReady,
    writeParameter: () => notReady,
  };
}

function doc(): GxMaterialDoc {
  return addLayer(createDefaultMaterialDoc('road', 0), 'asphalt');
}

/** Text a user would see: element content and the attributes that become tooltips or names. */
function visibleText(html: string): string {
  const attributes = [...html.matchAll(/(?:title|aria-label)="([^"]*)"/g)].map((match) => match[1]);
  return `${html.replace(/<[^>]+>/g, ' ')} ${attributes.join(' ')}`;
}

const JARGON = /\b(TEV|KONST|RASC|RASA|TEXC|SRCALPHA|INVSRCALPHA|lightSet|litMask|fogIndex|alphaTest|GX_|zCompLoc|CLR0|SRT0|PAT0)\b/;

describe('Appearance', () => {
  it('offers the graph alongside the hardware error', () => {
    const blocked = 'All 4 constant colours are in use.';
    const markup = renderToStaticMarkup(<BlockedLine material={{ ...simple(doc()), blocked }} onEditShaderGraph={noop} />);
    expect(markup).toContain(blocked);
    expect(markup).toContain('Edit shader graph');
  });

  it('leads with tint, blend, two-sided and lit, and keeps raw settings out', () => {
    const html = renderToStaticMarkup(<AppearanceCategory material={simple(doc())} doc={doc()} textures={[]} onChange={noop} />);
    for (const label of ['Tint', 'Blend', 'Two-sided', 'Lit']) expect(html).toContain(label);
    expect(html).not.toContain('Clip below');
    expect(html).not.toContain('Edge');
  });

  it('shows the edge on a cutout and the opacity on a see-through material', () => {
    const cutout = setBlendMode(doc(), 'masked');
    expect(renderToStaticMarkup(<BlendRows material={simple(cutout)} doc={cutout} onChange={noop} />)).toContain('Edge');
    const glass = setBlendMode(doc(), 'translucent');
    expect(renderToStaticMarkup(<BlendRows material={simple(glass)} doc={glass} onChange={noop} />)).toContain('Opacity');
  });

  it('lists a look\'s own controls under their plain names', () => {
    const glow = library.SHADER_GRAPH_PRESETS.find((preset) => preset.id === 'glow')!;
    const material = simple(doc(), autoLayout(glow.graph));
    const html = renderToStaticMarkup(<AppearanceCategory material={material} doc={doc()} textures={[]} onChange={noop} />);
    expect(html).toContain('Glow colour');
    expect(html).toContain('Brightness');
  });
});

describe('the Lighting category', () => {
  it('reads a stock material as baked, with no track light row', () => {
    const html = renderToStaticMarkup(<LightingSection doc={doc()} onChange={noop} />);
    expect(html).toContain('Light from');
    expect(html).toContain('Baked (vertex colours)');
    expect(html).not.toContain('aria-label="Track light"');
  });

  it('shows the track light, and the ambient as coming from the track, when lit by one', () => {
    const html = renderToStaticMarkup(<LightingSection doc={setLightFrom(doc(), 'sceneBaked')} onChange={noop} />);
    expect(html).toContain('aria-label="Track light"');
    expect(html).toContain('From the track&#x27;s lighting');
    expect(html).not.toContain('No track light reaches');
  });

  it('warns about a lit material with no track light, and offers the ambient swatch', () => {
    const html = renderToStaticMarkup(<LightingSection doc={setTrackLight(setLightFrom(doc(), 'sceneBaked'), null)} onChange={noop} />);
    expect(html).toContain('No track light reaches this surface');
    expect(html).toContain('Use Light 1');
    expect(html).toContain('Ambient');
    expect(html).not.toContain('From the track');
  });

  it('shows the tint only when the light falls on a flat colour', () => {
    expect(renderToStaticMarkup(<LightingSection doc={doc()} onChange={noop} />)).not.toContain('Tint');
    expect(renderToStaticMarkup(<LightingSection doc={setLightFrom(doc(), 'flat')} onChange={noop} />)).toContain('Tint');
  });

  it('offers to add lighting to a material that has none', () => {
    expect(renderToStaticMarkup(<LightingSection doc={{ ...doc(), channels: [] }} onChange={noop} />)).toContain('Add lighting');
  });
});

describe('Advanced', () => {
  it('holds every hardware section, closed', () => {
    const html = renderToStaticMarkup(<MaterialAdvancedCategory doc={doc()} graph={null} issues={[]} summary={null} textures={[]} onChange={noop} onImportTexture={() => false} />);
    expect(html).toContain('Advanced');
    expect(html).toContain('aria-expanded="false"');
  });
});

describe('the Translucency category', () => {
  it('keeps the simple rows for blended materials', () => {
    expect(renderToStaticMarkup(<TranslucencySection doc={doc()} onChange={noop} />)).not.toContain('Hides what is behind');
    const html = renderToStaticMarkup(<TranslucencySection doc={setBlendMode(doc(), 'translucent')} onChange={noop} />);
    expect(html).toContain('Hides what is behind');
    expect(html).toContain('Shows through walls');
    expect(html).toContain('Draw after solid surfaces');
  });
});

describe('no GX words reach the user', () => {
  it('holds for every category in every state', () => {
    const states = [doc(), setBlendMode(doc(), 'masked'), setBlendMode(doc(), 'additive'), setLightFrom(doc(), 'scene'), setTrackLight(setLightFrom(doc(), 'sceneBaked'), null)];
    for (const state of states) {
      const html = [
        renderToStaticMarkup(<AppearanceCategory material={simple(state)} doc={state} textures={[]} onChange={noop} />),
        renderToStaticMarkup(<LightingSection doc={state} onChange={noop} />),
        renderToStaticMarkup(<TranslucencySection doc={state} onChange={noop} />),
      ].join('');
      expect(visibleText(html)).not.toMatch(JARGON);
    }
  });
});
