import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createDefaultMaterialDoc,
  type GxMaterialDoc,
  type GxMaterialRef,
  type MaterialIssue,
  type ShaderGraph,
  type ShaderGraphPreset,
} from '../../lib/gxMaterial';
import { MaterialInspector } from './MaterialInspector';
import type { InstanceControls } from './instances';
import { ShaderGraphDock } from './ShaderGraphDock';
import { StagesTable } from './StagesTable';
import { addLayer } from './materialDoc';
import { setBlendMode } from './materialSimple';
import { loadMaterialLibrary } from './materialLibrary';

beforeAll(async () => {
  await loadMaterialLibrary();
});

const noop = () => {};
const ref: GxMaterialRef = { archivePath: 'course_model.brres', modelName: 'course', materialName: 'road' };

function docWithLayer(): GxMaterialDoc {
  return {
    ...addLayer(createDefaultMaterialDoc('road', 0), 'asphalt'),
    channels: [
      {
        materialColor: { r: 1, g: 1, b: 1, a: 1 },
        ambientColor: { r: 0.2, g: 0.2, b: 0.2, a: 1 },
        color: { lightingEnabled: true, materialSource: 0 as never, ambientSource: 0 as never, litMask: 3, diffuseFunction: 2 as never, attenuationFunction: 2 as never },
        alpha: { lightingEnabled: false, materialSource: 1 as never, ambientSource: 0 as never, litMask: 0, diffuseFunction: 0 as never, attenuationFunction: 2 as never },
      },
    ],
    indTexStages: [{ texCoordId: 0 as never, texMap: 1 as never, scaleS: 0 as never, scaleT: 0 as never }],
    tevStages: [sampleStage()],
  };
}

/** One plain "texture x vertex colour" stage, the shape most course surfaces use. */
function sampleStage() {
  return {
    colorInA: 15, colorInB: 8, colorInC: 10, colorInD: 15,
    colorOp: 0, colorBias: 0, colorScale: 0, colorClamp: true, colorRegId: 0,
    alphaInA: 7, alphaInB: 4, alphaInC: 5, alphaInD: 7,
    alphaOp: 0, alphaBias: 0, alphaScale: 0, alphaClamp: true, alphaRegId: 0,
    texCoordId: 0, texMap: 0, channelId: 0,
    konstColorSel: 0x0c, konstAlphaSel: 0x1c,
    rasSwapTable: 0, texSwapTable: 0,
    indTexStage: 0, indTexFormat: 0, indTexBiasSel: 0, indTexAlphaSel: 0,
    indTexMatrix: 0, indTexWrapS: 0, indTexWrapT: 0,
    indTexAddPrev: false, indTexUseOrigLOD: false,
  } as GxMaterialDoc['tevStages'][number];
}

function renderInspector(
  doc: GxMaterialDoc | null,
  materialRef: GxMaterialRef | null = ref,
  hasTrack = true,
  issues: MaterialIssue[] = [],
  selection: { graph?: ShaderGraph; selectedNodeIds?: string[]; displayName?: string; instance?: InstanceControls; onSurface?: boolean } = {},
): string {
  return renderToStaticMarkup(
    <MaterialInspector
      materialRef={materialRef}
      instance={selection.instance}
      displayName={selection.displayName}
      onSurface={selection.onSurface}
      doc={doc}
      issues={issues}
      summary={null}
      textures={[]}
      archivePath="course_model.brres"
      archiveBytes={null}
      meshCount={4}
      onChange={noop}
      onImportTexture={() => true}
      hasTrack={hasTrack}
      graph={selection.graph ?? null}
      selectedNodeIds={selection.selectedNodeIds ?? []}
      onSelectNodes={noop}
      onChangeNode={noop}
    />,
  );
}

/** A small graph with one node of each kind the Details panel treats differently. */
function detailsGraph(): ShaderGraph {
  return {
    version: 2,
    nodes: [
      { id: 'out', type: 'output', x: 400, y: 0 },
      { id: 'tex', type: 'texture', x: 0, y: 0, sampler: 0, texCoord: 0 },
      { id: 'missing', type: 'texture', x: 0, y: 80, sampler: 3, texCoord: 3 },
      { id: 'konst', type: 'constant', x: 0, y: 160, slot: 1 },
      { id: 'vtx', type: 'vertexColor', x: 0, y: 240, channel: 0 },
      { id: 'mul', type: 'multiply', x: 200, y: 0 },
    ],
    edges: [],
  };
}

function renderSelected(...selectedNodeIds: string[]): string {
  const doc = docWithLayer();
  doc.texSrts[0] = { ...doc.texSrts[0], rotation: 45, scaleS: 2 };
  return renderInspector(doc, ref, true, [], { graph: detailsGraph(), selectedNodeIds });
}

describe('MaterialInspector', () => {
  it('uses the track for previews when editing a surface in place', () => {
    const markup = renderInspector(docWithLayer(), ref, true, [], { onSurface: true, displayName: 'Main Road' });
    expect(markup).toContain('Main Road');
    expect(markup).toContain('Moving sign');
    expect(markup).toContain('data-category="Textures"');
    expect(markup).not.toContain('materialPreviewToolbar');
  });
  it('shows visual presets and the Wii budget in the material overview', () => {
    const markup = renderInspector(docWithLayer(), ref, true, [], { instance: { create: noop } });
    for (const label of ['Make instance', 'Sphere', 'Plane', 'Wii hardware limits', 'Water', 'Lava', 'Grass', 'Glass', 'Metal', 'Moving sign', 'Glow']) {
      expect(markup).toContain(label);
    }
  });
  it('edits an instance through named controls and a parent link without showing the graph', () => {
    const graph = detailsGraph();
    graph.nodes[1].parameter = { name: 'Pattern' };
    const markup = renderInspector(docWithLayer(), ref, true, [], {
      graph,
      instance: { link: { graph, model: ref.modelName, parent: 'Road paint', child: ref.materialName, overrides: { Pattern: { kind: 'texture', texture: 'markings' } } }, openParent: noop },
    });
    expect(markup).toContain('Road paint');
    expect(markup).toContain('Reset Pattern');
    expect(markup).not.toContain('data-category="Look"');
    expect(markup).not.toContain('data-category="Advanced"');
  });
  it('keeps the studio label in the header and node back button while retaining the real name', () => {
    const selection = { graph: detailsGraph(), displayName: 'Lightmap (2)' };
    const markup = renderInspector(docWithLayer(), ref, true, [], selection);
    expect(markup).toContain('value="Lightmap (2)"');
    expect(markup).toContain('title="road"');
    expect(renderInspector(docWithLayer(), ref, true, [], { ...selection, selectedNodeIds: ['tex'] })).toContain('Lightmap (2)');
  });

  it('asks for a file before anything else', () => {
    const markup = renderInspector(null, null, false);
    expect(markup).toContain('No file open');
  });
  it('asks for a selection when a track is open but nothing is picked', () => {
    expect(renderInspector(null, null)).toContain('No material selected');
  });

  it('shows Look, Textures, Appearance and a closed Advanced for a selected material', () => {
    const markup = renderInspector(docWithLayer());
    for (const title of ['Look', 'Textures', 'Appearance', 'Advanced']) {
      expect(markup).toContain(`data-category="${title}"`);
    }
    expect(markup).not.toContain('data-category="Colours"');
  });
  it('leads with the simple choices, in words', () => {
    const markup = renderInspector(docWithLayer());
    for (const choice of ['Tint', 'Blend', 'Opaque', 'Cutout', 'See-through', 'Additive', 'Two-sided', 'Lit', 'Standard', 'Glow', 'Shiny']) {
      expect(markup).toContain(choice);
    }
    const texture = renderSelected('tex');
    for (const choice of ['Repeat', 'Mirror', 'Clamp', 'Smooth', 'Pixelated']) {
      expect(texture).toContain(choice);
    }
  });
  it('keeps the hardware controls behind closed disclosures', () => {
    const markup = renderInspector(docWithLayer());
    // The Advanced blocks are collapsed, so their contents are not even rendered...
    expect(markup).toContain('Advanced');
    expect(markup).toContain('aria-expanded="false"');
    for (const raw of ['Blend source factor', 'Depth comparison', 'Swap table', 'texgen', 'Indirect matrix']) {
      expect(markup).not.toContain(raw);
    }
  });

  it('keeps hardware colour names out of the simple view', () => {
    const tinted = docWithLayer();
    tinted.tevStages = [{ ...tinted.tevStages[0], colorInC: 14, konstColorSel: 0x0d }];
    const markup = renderInspector(tinted);
    for (const word of ['Colour 2', 'Colour 4', 'Start colour', 'No colours in the shader', 'Track lights']) {
      expect(markup).not.toContain(word);
    }
  });
  it('names the material and how much of the model it draws', () => {
    const markup = renderInspector(docWithLayer());
    expect(markup).toContain('road');
    // The model's own name is in the "On this ..." strip above, not repeated here.
    expect(markup).not.toContain('course');
    expect(markup).toContain('4 meshes');
  });

  it('binds the material fields to the document', () => {
    const doc = { ...docWithLayer(), cullMode: 0 as never, translucent: true, blend: { ...docWithLayer().blend, mode: 1 as never } };
    const markup = renderInspector(doc);
    // The name is the inspector's heading field, and the simple controls read the document.
    expect(markup).toContain('value="Road"');
    expect(markup).toContain('title="road"');
    expect(markup).toContain('Both sides');
    expect(markup).toContain('<option value="translucent" selected="">');
    // A blended material gets the Translucency category.
    expect(markup).toContain('Hides what is behind');
  });

  it('shows one card per texture, with Replace and Save PNG and a closed Mapping', () => {
    const markup = renderSelected();
    expect(markup).toContain('textureCard');
    expect(markup).toContain('asphalt');
    expect(markup).toContain('Replace');
    expect(markup).toContain('Save PNG');
    expect(markup).toContain('Mapping');
    expect(markup).toContain('Add texture layer');
    expect(markup).toContain('detailsCategoryBar');
    expect(markup).not.toContain('Click a node in the shader graph');
    expect(markup).not.toContain('Placement');
  });
  it('shows one texture in full when its node is selected', () => {
    const markup = renderSelected('tex');
    expect(markup).toContain('materialBackBar');
    expect(markup).toContain('Texture 1');
    // Where it sits is the graph's: a summary of its coordinate nodes, not fields that would fight them.
    expect(markup).toContain('Coordinates');
    expect(markup).toContain('UV set 1, as the mesh has it');
    expect(markup).not.toContain('Placement');
    expect(markup).toContain('Replace…');
    expect(markup).toContain('Save PNG');
    expect(markup).toContain('Drop an image to replace this texture');
    // The node's own fields follow the layer's.
    expect(markup).toContain('graphDetails');
    // The material sections are not shown for a node.
    expect(markup).not.toContain('Blend Mode');
    // The generator is the Texture coordinate node's business, not the layer's.
    expect(markup).not.toContain('Generated as');
  });

  it('offers to add the layer a texture node samples when the material has none there', () => {
    const markup = renderSelected('missing');
    expect(markup).toContain('samples texture 4');
    expect(markup).toContain('Add texture 2');
  });

  it('shows the colour a Colour node stands for', () => {
    const markup = renderSelected('konst');
    expect(markup).toContain('Colour 2');
    expect(markup).toContain('type="color"');
    expect(markup).not.toContain('Placement');
  });

  it('shows the lighting a vertex colour node reads', () => {
    expect(renderSelected('vtx')).toContain('Light from');
  });

  it('shows the material itself for the output node, as Unreal does', () => {
    const markup = renderSelected('out');
    expect(markup).toContain('data-category="Appearance"');
    expect(markup).not.toContain('materialBackBar');
  });
  it('counts a multi-selection and offers each node on its own', () => {
    const markup = renderSelected('tex', 'mul');
    expect(markup).toContain('2 nodes selected');
    expect(markup).toContain('detailsMultiItem');
    expect(markup).toContain('Multiply');
  });

  it('ignores selected ids the graph no longer has', () => {
    expect(renderSelected('gone')).toContain('data-category="Appearance"');
  });
  it('offers a texture layer when a material has none, and keeps lighting out of the way', () => {
    const markup = renderInspector({ ...createDefaultMaterialDoc('flat', 0), channels: [], samplers: [], tevStages: [] });
    expect(markup).not.toContain('textureCard');
    expect(markup).toContain('Add texture layer');
    expect(markup).not.toContain('Light from');
  });
  it('lists the defects the library reports under Advanced, without blocking the edit', () => {
    const markup = renderInspector(docWithLayer(), ref, true, [
      { code: 'stage.texmap', message: 'Stage 0 samples texture slot 3, which has no layer.' },
    ]);
    expect(markup).toContain('Stage 0 samples texture slot 3, which has no layer.');
    expect(markup).toContain('1 note');
    expect(renderInspector(docWithLayer())).not.toContain('1 note');
  });
  it('hides the palette slot unless the layer samples a paletted texture', () => {
    // No textures are handed in, so no layer can be paletted.
    expect(renderInspector(docWithLayer())).not.toContain('Palette slot');
  });

  it('never shows a raw GX enum identifier', () => {
    const markup = renderInspector(docWithLayer());
    for (const jargon of ['RASC', 'TEXC', 'KCSEL', 'LIN_MIP_LIN', 'INVSRCALPHA', 'CompareType', 'GX.']) {
      expect(markup).not.toContain(jargon);
    }
  });
});

/** A road that scrolls, with every coordinate and animation node wired in. */
function animatedGraph(): ShaderGraph {
  return {
    version: 2,
    nodes: [
      { id: 'out', type: 'output', x: 600, y: 0 },
      { id: 'uv', type: 'texCoord', x: -400, y: 0, source: { kind: 'uvSet', set: 0 }, tilingU: 2, tilingV: 2, offsetU: 0, offsetV: 0, rotation: 0 },
      { id: 'pan', type: 'panner', x: -200, y: 0, speedU: 0.1, speedV: 0 },
      { id: 'tex', type: 'texture', x: 0, y: 0, sampler: 0, texCoord: 0 },
      { id: 'spin', type: 'rotator', x: -200, y: 120, speed: 45 },
      {
        id: 'wobble',
        type: 'uvAnimation',
        x: -200,
        y: 240,
        duration: 120,
        loop: true,
        tracks: { offsetU: { kind: 'keys', keys: [{ frame: 0, value: 0, tangent: 0 }, { frame: 120, value: 1, tangent: 0 }] } },
      },
      { id: 'book', type: 'flipbook', x: 0, y: 240, sampler: 0, texCoord: 0, duration: 60, loop: true, frames: [{ frame: 0, texture: 'asphalt', palette: '' }, { frame: 30, texture: 'asphalt', palette: '' }] },
      {
        id: 'pulse',
        type: 'animatedColor',
        x: 0,
        y: 400,
        target: { kind: 'konst', slot: 1 },
        duration: 120,
        loop: true,
        keys: [{ frame: 0, color: { r: 1, g: 0, b: 0, a: 1 } }, { frame: 60, color: { r: 1, g: 1, b: 1, a: 1 } }],
        animateRgb: true,
        animateAlpha: false,
      },
    ],
    edges: [
      { id: 'e0', from: { node: 'uv', socket: 'uv' }, to: { node: 'pan', socket: 'uv' } },
      { id: 'e1', from: { node: 'pan', socket: 'uv' }, to: { node: 'tex', socket: 'uv' } },
      { id: 'e2', from: { node: 'tex', socket: 'rgb' }, to: { node: 'out', socket: 'color' } },
    ],
  };
}

function renderAnimated(...selectedNodeIds: string[]): string {
  return renderInspector(docWithLayer(), ref, true, [], { graph: animatedGraph(), selectedNodeIds });
}

describe('MaterialInspector: coordinates and animation', () => {
  it('summarises a texture\'s coordinate chain in words, source first', () => {
    const markup = renderAnimated('tex');
    expect(markup).toContain('UV set 1 · ×2 tiling');
    expect(markup).toContain('Scrolls 0.1 tiles/s →');
    expect(markup.indexOf('×2 tiling')).toBeLessThan(markup.indexOf('Scrolls'));
  });

  it('edits a texture coordinate in tiles and degrees, with the hardware behind Advanced', () => {
    const markup = renderAnimated('uv');
    for (const label of ['Comes from', 'Tiling', 'Offset', 'Rotation', 'Reflection (shiny)', 'Projected']) expect(markup).toContain(label);
    expect(markup).not.toContain('Generated as');
  });

  it('edits a panner in tiles per second and says what it plays', () => {
    const markup = renderAnimated('pan');
    expect(markup).toContain('tiles/s');
    expect(markup).toContain('Loop length');
    expect(markup).toContain('Automatic');
    // Without a compile there is nothing to report yet, and it says so plainly.
    expect(markup).toContain('Not drawn yet');
  });

  it('edits a rotator in degrees per second', () => {
    expect(renderAnimated('spin')).toContain('°/s');
  });

  it('lists what a UV animation moves and draws the keyed one as a curve', () => {
    const markup = renderAnimated('wobble');
    for (const label of ['Offset across', 'Offset down', 'Rotation', 'Tiling across', 'Tiling down', 'not moved', '2 keys']) expect(markup).toContain(label);
    expect(markup).toContain('animCurve');
    for (const preset of ['Linear', 'Smooth', 'Ease']) expect(markup).toContain(preset);
    expect(markup).toContain('Loops every 2 s');
  });

  it('lists a flipbook\'s images with their times and a rate', () => {
    const markup = renderAnimated('book');
    expect(markup).toContain('Images per second');
    expect(markup).toContain('Image 2 starts at');
    expect(markup).toContain('Add image');
    expect(markup).toContain('Loops every 1 s');
  });

  it('offers a texture of its own when another flipbook pages the same one differently', () => {
    expect(renderAnimated('book')).not.toContain('Use texture 2');
    const graph = animatedGraph();
    graph.nodes.push({ id: 'book2', type: 'flipbook', x: 0, y: 600, sampler: 0, texCoord: 0, duration: 30, loop: true, frames: [{ frame: 0, texture: 'asphalt', palette: '' }] });
    const markup = renderInspector(docWithLayer(), ref, true, [], { graph, selectedNodeIds: ['book'] });
    expect(markup).toContain('A texture can only flip one way');
    expect(markup).toContain('Use texture 2');
  });

  it('edits an animated colour as a gradient over time', () => {
    const markup = renderAnimated('pulse');
    expect(markup).toContain('Animated colour 2');
    expect(markup).toContain('animGradientStrip');
    expect(markup).toContain('linear-gradient');
    expect(markup).toContain('Stop 2 colour');
  });

  it('never names an animation file, a texgen or a texture matrix', () => {
    for (const id of ['tex', 'uv', 'pan', 'spin', 'wobble', 'book', 'pulse']) {
      const markup = renderAnimated(id);
      for (const jargon of ['SRT0', 'PAT0', 'CLR0', 'texgen', 'TEXMTX', 'Hermite', 'tangent']) expect(markup).not.toContain(jargon);
    }
  });
});

describe('StagesTable', () => {
  it('says so when there are no stages', () => {
    expect(renderToStaticMarkup(<StagesTable stages={[]} />)).toContain('No stages');
  });

  it('names every stage input in plain language', () => {
    const markup = renderToStaticMarkup(<StagesTable stages={[sampleStage()]} />);
    expect(markup).toContain('Texture (RGB)');
    expect(markup).toContain('Vertex colour (RGB)');
    expect(markup).toContain('Channel 1');
    expect(markup).toContain('K0');
    expect(markup).not.toContain('RASC');
    expect(markup).not.toContain('TEXC');
  });
});

function renderDock(
  tab: 'graph' | 'stages',
  open = true,
  doc: GxMaterialDoc | null = docWithLayer(),
  extra: { graph?: ShaderGraph; presets?: ShaderGraphPreset[]; convertible?: boolean; hideHistory?: boolean } = {},
): string {
  return renderToStaticMarkup(
    <ShaderGraphDock
      open={open}
      height={260}
      collapsedHeight={30}
      resizing={false}
      onBeginResize={noop}
      onResetSize={noop}
      onToggleOpen={noop}
      tab={tab}
      onChangeTab={noop}
      materialRef={doc ? ref : null}
      doc={doc}
      graph={extra.graph ?? { version: 2, nodes: [{ id: 'o', type: 'output', x: 0, y: 0 }], edges: [] }}
      compiled={null}
      graphDrivesMaterial={false}
      presets={extra.presets ?? []}
      historyState={{ undo: 0, redo: 0 }}
      hideHistory={extra.hideHistory}
      textures={[]}
      archivePath="course_model.brres"
      archiveBytes={null}
      onChangeGraph={noop}
      onUndo={noop}
      onRedo={noop}
      onResetFromStages={noop}
      onConvertRawStages={noop}
      rawStagesConvertible={extra.convertible ?? false}
      onApplyPreset={noop}
      onAutoLayout={noop}
      onChangeDoc={noop}
    />,
  );
}

describe('ShaderGraphDock', () => {
  it('has no view tabs: the compiled steps are a toggle inside the graph', () => {
    const markup = renderDock('graph');
    expect(markup).not.toContain('role="tablist"');
    expect(markup).toContain('Show the steps the graph compiles to');
  });
  it('shows the steps beside the graph when the toggle is on', () => {
    expect(renderDock('stages')).toContain('materialDockStages');
    expect(renderDock('graph')).not.toContain('materialDockStages');
  });
  it('keeps the graph surface on screen with the steps open', () => {
    expect(renderDock('graph')).toContain('graphSurface');
    expect(renderDock('stages')).toContain('materialStagesTable');
    expect(renderDock('stages')).toContain('graphSurface');
  });
  it('reports the stage and texture count from the material when nothing has compiled yet', () => {
    expect(renderDock('graph')).toContain('1 stage · 1 texture');
  });

  it('keeps the header but drops the body when collapsed', () => {
    const markup = renderDock('graph', false);
    expect(markup).toContain('Shader');
    expect(markup).not.toContain('graphSurface');
    expect(markup).toContain('contentBrowser collapsed');
  });

  it('asks for a selection when no material is picked', () => {
    expect(renderDock('graph', true, null)).toContain('No material selected');
  });

  it('takes the content browser\'s dock slot and its resize handle', () => {
    const markup = renderDock('graph');
    expect(markup).toContain('contentBrowserResizeHandle');
    expect(markup).toContain('height:260px');
  });

  it('offers the looks from one menu', () => {
    const presets: ShaderGraphPreset[] = [
      { id: 'unlit-texture', title: 'Texture x vertex colour', description: 'What most road materials do.', samplerCount: 1, graph: { version: 2, nodes: [], edges: [] } },
    ];
    const markup = renderDock('graph', true, docWithLayer(), { presets });
    expect(markup).toContain('Looks');
    expect(markup).toContain('aria-haspopup="menu"');
    expect(markup).not.toContain('materialPresetBar');
  });
  it('keeps the graph tools in one toolbar, and leaves undo to a host that owns it', () => {
    const markup = renderDock('graph');
    expect(markup).toContain('role="toolbar"');
    for (const name of ['Undo', 'Redo', 'Auto layout', 'Frame the whole graph', 'Reset: rebuild the graph', 'Fullscreen graph']) {
      expect(markup).toContain(name);
    }
    expect(markup).not.toContain('Controls and tips');
    const hosted = renderDock('graph', true, docWithLayer(), { hideHistory: true });
    expect(hosted).not.toContain('aria-label="Undo"');
    expect(hosted).not.toContain('aria-label="Redo"');
  });
  it('greets an empty graph with the add-node button and the looks, no prose', () => {
    const presets: ShaderGraphPreset[] = [
      { id: 'unlit-texture', title: 'Texture x vertex colour', description: 'What most road materials do.', samplerCount: 1, graph: { version: 2, nodes: [], edges: [] } },
    ];
    const markup = renderDock('graph', true, docWithLayer(), { presets });
    expect(markup).toContain('graphEmpty');
    expect(markup).toContain('Add a node');
    expect(markup).not.toContain('Right-click the grid');
    const graph: ShaderGraph = { version: 2, nodes: [{ id: 'tex', type: 'texture', sampler: 0, texCoord: 0, x: 0, y: 0 }, { id: 'o', type: 'output', x: 300, y: 0 }], edges: [] };
    expect(renderDock('graph', true, docWithLayer(), { graph })).not.toContain('graphEmpty');
  });
  it('has no help card and no hint strip', () => {
    const markup = renderDock('graph');
    expect(markup).not.toContain('graphHints');
    expect(markup).not.toContain('graphHelp');
  });
  it('types an unwired input value into the node itself, and hides it once wired', () => {
    const graph: ShaderGraph = {
      version: 2,
      nodes: [
        { id: 'tex', type: 'texture', sampler: 0, texCoord: 0, x: 0, y: 0 },
        { id: 'm', type: 'multiply', x: 200, y: 0, inputValues: { b: 0.5 } },
        { id: 'o', type: 'output', x: 400, y: 0 },
      ],
      edges: [{ id: 'e', from: { node: 'tex', socket: 'rgb' }, to: { node: 'm', socket: 'a' } }],
    };
    const markup = renderDock('graph', true, docWithLayer(), { graph });
    // B is unwired and holds ½; A is wired so has no switch. The Material node's inputs have none:
    // an unwired one means "this half computes nothing", not a constant.
    expect(markup).toContain('aria-label="B value"');
    expect(markup).not.toContain('aria-label="A value"');
    expect(markup).not.toContain('aria-label="Colour value"');
    expect(markup).not.toContain('aria-label="Alpha value"');
    expect(markup).toMatch(/title="B = 0.5"[^>]*>½/);
    expect(markup).toMatch(/aria-checked="true"[^>]*title="B = 0.5"/);
  });

  it('names the nodes after what they are, not after the hardware', () => {
    const graph: ShaderGraph = {
      version: 2,
      nodes: [
        { id: 'tex', type: 'texture', sampler: 0, texCoord: 0, x: 0, y: 0 },
        { id: 'vc', type: 'vertexColor', channel: 0, x: 0, y: 120 },
        { id: 'k', type: 'constant', slot: 2, x: 0, y: 240 },
        { id: 'o', type: 'output', x: 300, y: 0 },
      ],
      edges: [],
    };
    const markup = renderDock('graph', true, docWithLayer(), { graph });
    expect(markup).toContain('Texture 1');
    expect(markup).toContain('asphalt');
    // The vertex colour node says what its lighting channel hands over: this material is lit.
    expect(markup).toContain('Lighting');
    expect(markup).toContain('Colour 3');
    for (const jargon of ['TEXMAP', 'TEXCOORD', 'KCSEL', 'RASC']) expect(markup).not.toContain(jargon);
  });

  it("names the Material node's pins for the shading model and the blend mode", () => {
    const graph = (output: Record<string, unknown>) => ({ version: 2 as const, nodes: [{ id: 'o', type: 'output' as const, x: 0, y: 0, ...output }], edges: [] });
    const unlit = renderDock('graph', true, docWithLayer(), { graph: graph({}) });
    expect(unlit).toContain('Unlit · Opaque');
    expect(unlit).toContain('Emissive');
    // An opaque material ignores its alpha: the pin says so and is dimmed, but stays wireable.
    expect(unlit).toContain('Opacity (not used)');
    expect(unlit).toMatch(/graphSocket--alpha dimmed/);
    const lit = renderDock('graph', true, setBlendMode(docWithLayer(), 'masked'), { graph: graph({ shadingModel: 'lit', lightingScale: 2 }) });
    expect(lit).toContain('Lit · Masked');
    expect(lit).toContain('Base Color');
    expect(lit).toContain('Opacity Mask');
    expect(lit).toContain('Light ×2');
  });

  it('explains the read-only stage in the sentence the decompiler wrote', () => {
    const graph: ShaderGraph = {
      version: 2,
      nodes: [
        {
          id: 'raw',
          type: 'rawStage',
          stage: sampleStage(),
          reason: 'It reads a texture, but no texture is bound to this step.',
          x: 0,
          y: 0,
        },
        { id: 'o', type: 'output', x: 300, y: 0 },
      ],
      edges: [],
    };
    const markup = renderDock('graph', true, docWithLayer(), { graph });
    expect(markup).toContain('no texture is bound to this step');
    // And it points at the escape hatch rather than stopping there.
    expect(markup).toContain('Stages');
  });

  it('offers to redraw a Special step the editor has since learned', () => {
    const graph: ShaderGraph = {
      version: 2,
      nodes: [
        { id: 'raw', type: 'rawStage', stage: sampleStage(), x: 0, y: 0 },
        { id: 'o', type: 'output', x: 300, y: 0 },
      ],
      edges: [],
    };
    expect(renderDock('graph', true, docWithLayer(), { graph, convertible: true })).toContain('Convert to nodes');
    // Nothing to gain: the button is still there, but it only offers a plain rebuild.
    const plain = renderDock('graph', true, docWithLayer(), { graph, convertible: false });
    expect(plain).toContain('Rebuild from steps');
    expect(plain).not.toContain('Convert to nodes');
  });

  it('names the new nodes in words, and keeps their settings off the card', () => {
    const graph: ShaderGraph = {
      version: 2,
      nodes: [
        { id: 'sv', type: 'storedValue', slot: 'prev', x: 0, y: 0 },
        { id: 'aac', type: 'alphaAsColor', x: 160, y: 0 },
        { id: 'v', type: 'vertexColor', channel: 7, x: 0, y: 160 },
        { id: 'm', type: 'multiply', x: 320, y: 0 },
        { id: 'o', type: 'output', x: 480, y: 0 },
      ],
      edges: [],
    };
    const markup = renderDock('graph', true, docWithLayer(), { graph });
    expect(markup).toContain('Alpha as colour');
    expect(markup).toContain('Working slot');
    expect(markup).toContain('Nothing (black)');
    // "Store result in" and the other rarely used options live in the Details panel now.
    expect(markup).not.toContain('Store result in');
    expect(markup).not.toContain('Advanced');
    for (const jargon of ['APREV', 'CPREV', 'RASA', 'TEXA', 'COLOR_ZERO']) expect(markup).not.toContain(jargon);
  });

  it('draws the coordinate and animation nodes as small cards that show their motion', () => {
    const markup = renderDock('graph', true, docWithLayer(), { graph: animatedGraph() });
    expect(markup).toContain('UV set 1 · ×2 tiling');
    expect(markup).toContain('0.1 tiles/s');
    expect(markup).toContain('graphPannerArrow moving');
    expect(markup).toContain('graphRotatorGlyph');
    expect(markup).toContain('graphSparkline');
    expect(markup).toContain('graphGradientStrip');
    expect(markup).toContain('Flipbook 1');
    // Coordinates are their own wire type, with their own pin and wire colour.
    expect(markup).toContain('graphSocket--uv');
    expect(markup).toContain('graphWire--uv');
    expect(markup).toContain('data-node-type="texCoord"');
  });

  it('explains the read-only stage it cannot draw', () => {
    const graph: ShaderGraph = {
      version: 2,
      nodes: [
        { id: 'raw', type: 'rawStage', stage: sampleStage(), x: 0, y: 0 },
        { id: 'o', type: 'output', x: 300, y: 0 },
      ],
      edges: [],
    };
    const markup = renderDock('graph', true, docWithLayer(), { graph });
    expect(markup).toContain('Special step');
    expect(markup).toContain('cannot draw');
  });
});
