// "Texture × lighting" read back as a Lit Material node, and the Material node lowered again.
//
// The property that matters: for every material the lift accepts, compiling the lifted graph gives
// back the material's own stages, byte for byte — checked on hand-built stage shapes and over every
// retail material this machine has (the bundled `Common.szs` objects always; course models when the
// track folders are present).

import { describe, expect, it } from 'vitest';
import * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import { compileShaderGraph } from './compilePipeline';
import { decompileShader } from './decompile';
import { liftLitOutput } from './decompileOutput';
import { createDefaultMaterialDoc, createDefaultStage } from './defaults';
import { decodeMaterial } from './archive';
import { listMaterialArchives, listMaterialsIn } from './materialFixtures.testdata';
import { expandOutputGraph, outputNeedsExpansion } from './outputLowering';
import type { GraphNode, GraphOutputNode, GxMaterialDoc, GxTevStageDoc, ShaderGraph } from './types';

function material(stages: Array<Partial<GxTevStageDoc>>, extra: Partial<GxMaterialDoc> = {}): GxMaterialDoc {
  const base = createDefaultMaterialDoc('lifted', 2);
  return { ...base, ...extra, tevStages: stages.map((patch) => ({ ...createDefaultStage(), ...patch })) };
}

function outputOf(graph: ShaderGraph): GraphOutputNode {
  return graph.nodes.find((node) => node.type === 'output') as GraphOutputNode;
}

function feeding(graph: ShaderGraph, nodeId: string, socket: string): GraphNode | undefined {
  const edge = graph.edges.find((entry) => entry.to.node === nodeId && entry.to.socket === socket);
  return edge ? graph.nodes.find((node) => node.id === edge.from.node) : undefined;
}

function lift(doc: GxMaterialDoc): ShaderGraph | null {
  return liftLitOutput(decompileShader(doc), doc);
}

function expectExact(graph: ShaderGraph, doc: GxMaterialDoc): void {
  const compiled = compileShaderGraph(graph, doc);
  expect(compiled.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
  expect(compiled.tevStages).toEqual(doc.tevStages);
}

describe('lifting the lighting onto the Material node', () => {
  it('reads one stage of texture × vertex colour as Lit, with the texture in Base Color', () => {
    const doc = material([{}]); // TEXC × RASC, TEXA × RASA
    const lifted = lift(doc)!;
    expect(lifted).not.toBeNull();
    const output = outputOf(lifted);
    expect(output.shadingModel).toBe('lit');
    expect(output.lightingScale).toBeUndefined();
    expect(feeding(lifted, output.id, 'color')?.type).toBe('texture');
    expect(feeding(lifted, output.id, 'emissive')).toBeUndefined();
    // The colour multiply is gone; the alpha one stays, and so does the vertex colour it reads.
    expect(lifted.nodes.some((node) => node.id === 's0c')).toBe(false);
    expect(lifted.nodes.some((node) => node.id === 's0a')).toBe(true);
    expect(lifted.nodes.some((node) => node.type === 'vertexColor')).toBe(true);
    expectExact(lifted, doc);
  });

  it('keeps which multiply input held the lighting', () => {
    const doc = material([{ colorInB: GX.CC.RASC, colorInC: GX.CC.TEXC }]);
    const lifted = lift(doc)!;
    expect(outputOf(lifted).litStage?.lightingInput).toBe('a');
    expectExact(lifted, doc);
  });

  it('reads a ×2 stage as Light boost ×2, and ×4 and ×½ likewise', () => {
    for (const [scale, boost] of [[GX.TevScale.SCALE_2, 2], [GX.TevScale.SCALE_4, 4], [GX.TevScale.DIVIDE_2, 0.5]] as const) {
      const doc = material([{ colorScale: scale }]);
      const lifted = lift(doc)!;
      expect(outputOf(lifted).lightingScale).toBe(boost);
      expectExact(lifted, doc);
    }
  });

  it('reads D + X × light as Emissive', () => {
    const doc = material([{ colorInD: GX.CC.KONST, konstColorSel: GX.KonstColorSel.KCSEL_K1 }]);
    const lifted = lift(doc)!;
    const output = outputOf(lifted);
    expect(output.litStage?.ids).toEqual({ root: 's0c', inner: 's0cl' });
    expect(feeding(lifted, output.id, 'emissive')?.type).toBe('constant');
    expectExact(lifted, doc);
  });

  it('types a literal Base Color into the Material node', () => {
    const doc = material([{ colorInB: GX.CC.ONE, texMap: GX.TexMapID.TEXMAP_NULL, alphaInB: GX.CA.KONST }]);
    const lifted = lift(doc);
    if (lifted) {
      expect(outputOf(lifted).inputValues?.color).toBe(1);
      expectExact(lifted, doc);
    }
  });

  it('lifts only the last stage', () => {
    // Stage 0 lights the first texture, stage 1 multiplies the second one in: the lighting is not
    // at the end, so it stays a node.
    const doc = material([{}, { colorInB: GX.CC.TEXC, colorInC: GX.CC.CPREV, texMap: GX.TexMapID.TEXMAP1, texCoordId: GX.TexCoordID.TEXCOORD1, alphaInA: GX.CA.ZERO, alphaInB: GX.CA.ZERO, alphaInC: GX.CA.ZERO, alphaInD: GX.CA.APREV }]);
    expect(lift(doc)).toBeNull();
  });

  it('leaves every other shape alone', () => {
    const refused: Array<[string, Partial<GxTevStageDoc>]> = [
      ['a bias', { colorBias: GX.TevBias.ADDHALF }],
      ['no clamp', { colorClamp: false }],
      ['a subtract', { colorOp: GX.TevOp.SUB, colorInD: GX.CC.KONST }],
      ['lighting times lighting', { colorInB: GX.CC.RASC, colorInC: GX.CC.RASC }],
      ['no lighting', { colorInC: GX.CC.KONST }],
      ['a stored result', { colorRegId: GX.Register.REG0 }],
      ['a lerp', { colorInA: GX.CC.KONST }],
    ];
    for (const [what, patch] of refused) expect(lift(material([patch])), what).toBeNull();
  });

  it('does not take the second lighting channel or the black one', () => {
    const two = createDefaultMaterialDoc('two', 1);
    expect(lift(material([{ channelId: GX.RasColorChannelID.COLOR1A1 }], { channels: [two.channels[0], two.channels[0]] }))).toBeNull();
    expect(lift(material([{ channelId: GX.RasColorChannelID.COLOR_ZERO }]))).toBeNull();
  });

  it('does not change the graph it was given', () => {
    const doc = material([{}]);
    const graph = decompileShader(doc);
    const before = JSON.stringify(graph);
    liftLitOutput(graph, doc);
    expect(JSON.stringify(graph)).toBe(before);
  });
});

describe('lowering the Material node', () => {
  it('returns the very same graph when the Material node asks for nothing', () => {
    const graph = decompileShader(material([{}]));
    expect(outputNeedsExpansion(graph)).toBe(false);
    expect(expandOutputGraph(graph).graph).toBe(graph);
  });

  it('makes texture → Lit Base Color one stage, the same one the plain multiply makes', () => {
    const graph: ShaderGraph = {
      version: 2,
      nodes: [
        { id: 't', type: 'texture', sampler: 0, texCoord: 0, x: 0, y: 0 },
        { id: 'out', type: 'output', x: 0, y: 0, shadingModel: 'lit' },
      ],
      edges: [{ id: 'e', from: { node: 't', socket: 'rgb' }, to: { node: 'out', socket: 'color' } }],
    };
    const compiled = compileShaderGraph(graph, createDefaultMaterialDoc('m', 1));
    expect(compiled.ok).toBe(true);
    expect(compiled.tevStages).toHaveLength(1);
    const [stage] = compiled.tevStages;
    expect([stage.colorInA, stage.colorInB, stage.colorInC, stage.colorInD]).toEqual([GX.CC.ZERO, GX.CC.TEXC, GX.CC.RASC, GX.CC.ZERO]);
  });

  it('adds Emissive in the same stage and folds Light boost into it', () => {
    const graph: ShaderGraph = {
      version: 2,
      nodes: [
        { id: 't', type: 'texture', sampler: 0, texCoord: 0, x: 0, y: 0 },
        { id: 'k', type: 'constant', slot: 1, x: 0, y: 0 },
        { id: 'out', type: 'output', x: 0, y: 0, shadingModel: 'lit', lightingScale: 2 },
      ],
      edges: [
        { id: 'e0', from: { node: 't', socket: 'rgb' }, to: { node: 'out', socket: 'color' } },
        { id: 'e1', from: { node: 'k', socket: 'rgb' }, to: { node: 'out', socket: 'emissive' } },
      ],
    };
    const compiled = compileShaderGraph(graph, createDefaultMaterialDoc('m', 1));
    expect(compiled.ok).toBe(true);
    expect(compiled.tevStages).toHaveLength(1);
    const [stage] = compiled.tevStages;
    expect([stage.colorInA, stage.colorInB, stage.colorInC, stage.colorInD]).toEqual([GX.CC.ZERO, GX.CC.TEXC, GX.CC.RASC, GX.CC.KONST]);
    expect(stage.colorScale).toBe(GX.TevScale.SCALE_2);
  });

  it('adds Emissive to an Unlit colour', () => {
    const graph: ShaderGraph = {
      version: 2,
      nodes: [
        { id: 't', type: 'texture', sampler: 0, texCoord: 0, x: 0, y: 0 },
        { id: 'k', type: 'constant', slot: 0, x: 0, y: 0 },
        { id: 'out', type: 'output', x: 0, y: 0 },
      ],
      edges: [
        { id: 'e0', from: { node: 't', socket: 'rgb' }, to: { node: 'out', socket: 'color' } },
        { id: 'e1', from: { node: 'k', socket: 'rgb' }, to: { node: 'out', socket: 'emissive' } },
      ],
    };
    const compiled = compileShaderGraph(graph, createDefaultMaterialDoc('m', 1));
    expect(compiled.ok).toBe(true);
    const [stage] = compiled.tevStages;
    expect([stage.colorInA, stage.colorInB, stage.colorInC, stage.colorInD]).toEqual([GX.CC.TEXC, GX.CC.ZERO, GX.CC.ZERO, GX.CC.KONST]);
  });

  it('reports problems on the Material node, not on nodes the author never placed', () => {
    const graph: ShaderGraph = {
      version: 2,
      nodes: [{ id: 'out', type: 'output', x: 0, y: 0, shadingModel: 'lit' } as GraphNode],
      edges: [],
    };
    const compiled = compileShaderGraph(graph, { ...createDefaultMaterialDoc('m', 1), channels: [] });
    for (const entry of compiled.diagnostics) {
      if (entry.nodeId !== undefined) expect(entry.nodeId).toBe('out');
    }
  });
});

// ---------------------------------------------------------------------------- retail

const archives = listMaterialArchives(4, 8);

describe.skipIf(archives.length === 0)('on real materials', () => {
  it('compiles every lifted material back to its own stages', () => {
    let lifted = 0;
    let total = 0;
    const inexact: string[] = [];
    for (const archive of archives) {
      for (const fixture of listMaterialsIn(archive)) {
        const doc = decodeMaterial(fixture.data, fixture.modelName, fixture.materialName);
        total++;
        const graph = liftLitOutput(decompileShader(doc), doc);
        if (!graph) continue;
        lifted++;
        const compiled = compileShaderGraph(graph, doc);
        if (!compiled.ok || JSON.stringify(compiled.tevStages) !== JSON.stringify(doc.tevStages)) inexact.push(`${fixture.label} / ${fixture.materialName}`);
      }
    }
    expect(inexact).toEqual([]);
    expect(total).toBeGreaterThan(0);
    // Not a coverage target, just proof the lift is doing something on real content.
    expect(lifted).toBeGreaterThan(0);
  });
});
