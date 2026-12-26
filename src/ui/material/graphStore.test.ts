import { describe, expect, it } from 'vitest';
import { createDefaultMaterialDoc, createEmptyMaterialAnimDoc, type GxMaterialAnimDoc, type GxTevStageDoc } from '../../lib/gxMaterial';
import { graphStorageKey, hashCoordinateState, hashTevStages, isCurrentStoredGraph, sessionGraphKey } from './graphStore';

function stage(overrides: Partial<GxTevStageDoc> = {}): GxTevStageDoc {
  return {
    colorInA: 15 as never, colorInB: 15 as never, colorInC: 15 as never, colorInD: 8 as never,
    colorOp: 0 as never, colorBias: 0 as never, colorScale: 0 as never, colorClamp: true, colorRegId: 0 as never,
    alphaInA: 7 as never, alphaInB: 7 as never, alphaInC: 7 as never, alphaInD: 4 as never,
    alphaOp: 0 as never, alphaBias: 0 as never, alphaScale: 0 as never, alphaClamp: true, alphaRegId: 0 as never,
    texCoordId: 0 as never, texMap: 0 as never, channelId: 7 as never,
    konstColorSel: 0 as never, konstAlphaSel: 0 as never,
    rasSwapTable: 0, texSwapTable: 0,
    indTexStage: 0 as never, indTexFormat: 0 as never, indTexBiasSel: 0 as never, indTexAlphaSel: 0 as never,
    indTexMatrix: 0 as never, indTexWrapS: 0 as never, indTexWrapT: 0 as never,
    indTexAddPrev: false, indTexUseOrigLOD: false,
    ...overrides,
  };
}

const ref = { archivePath: './course_model.brres', modelName: 'course', materialName: 'road' };

describe('hashTevStages', () => {
  it('is stable for the same stages', () => {
    expect(hashTevStages([stage(), stage()])).toBe(hashTevStages([stage(), stage()]));
  });

  it('is eight hex digits', () => {
    expect(hashTevStages([stage()])).toMatch(/^[0-9a-f]{8}$/);
    expect(hashTevStages([])).toMatch(/^[0-9a-f]{8}$/);
  });

  it('changes when any stage field changes', () => {
    const base = hashTevStages([stage()]);
    expect(hashTevStages([stage({ colorInA: 8 as never })])).not.toBe(base);
    expect(hashTevStages([stage({ colorClamp: false })])).not.toBe(base);
    expect(hashTevStages([stage({ texMap: 1 as never })])).not.toBe(base);
    expect(hashTevStages([stage({ indTexAddPrev: true })])).not.toBe(base);
    expect(hashTevStages([stage({ rasSwapTable: 2 })])).not.toBe(base);
  });

  it('changes when the stage count changes', () => {
    expect(hashTevStages([stage()])).not.toBe(hashTevStages([stage(), stage()]));
  });

  it('distinguishes the order of two different stages', () => {
    const a = stage();
    const b = stage({ texMap: 3 as never });
    expect(hashTevStages([a, b])).not.toBe(hashTevStages([b, a]));
  });
});

describe('graphStorageKey', () => {
  const material = (stages: GxTevStageDoc[] = [stage()]) => ({ ...createDefaultMaterialDoc('road', 1), tevStages: stages });
  const none = createEmptyMaterialAnimDoc();

  it('drops the ./ prefix and includes the stage hash and the coordinate hash', () => {
    const key = graphStorageKey(ref, material(), none);
    expect(key.startsWith('graph:course_model.brres:course:road:')).toBe(true);
    expect(key.endsWith(`${hashTevStages([stage()])}-${hashCoordinateState(material(), none)}`)).toBe(true);
  });

  it('gives a different key once the stages change, so a stale graph is never reused', () => {
    expect(graphStorageKey(ref, material(), none)).not.toBe(graphStorageKey(ref, material([stage({ texMap: 2 as never })]), none));
  });

  it('gives a different key per material', () => {
    expect(graphStorageKey(ref, material(), none)).not.toBe(graphStorageKey({ ...ref, materialName: 'grass' }, material(), none));
    expect(graphStorageKey(ref, material(), none)).not.toBe(graphStorageKey({ ...ref, modelName: 'vrcorn' }, material(), none));
  });

  it('is what an empty material hashes to as well', () => {
    expect(() => graphStorageKey(ref, createDefaultMaterialDoc(), null)).not.toThrow();
  });
});

describe('hashCoordinateState', () => {
  // The graph owns the coordinates and the animations now, so a stored graph has to stop matching
  // the moment any of them changes underneath it, exactly as it does for the stages.
  const base = createDefaultMaterialDoc('road', 1);
  const none = createEmptyMaterialAnimDoc();
  const scrolling = (): GxMaterialAnimDoc => {
    const anim = createEmptyMaterialAnimDoc();
    anim.texSrt[0] = {
      duration: 600,
      loop: true,
      texMatrixMode: 'maya',
      scaleS: { kind: 'constant', value: 1 },
      scaleT: { kind: 'constant', value: 1 },
      rotation: { kind: 'constant', value: 0 },
      translateS: { kind: 'keys', keys: [{ frame: 0, value: 0, tangent: 1 / 600 }, { frame: 600, value: 1, tangent: 1 / 600 }] },
      translateT: { kind: 'constant', value: 0 },
    };
    return anim;
  };

  it('is stable for the same state and eight hex digits', () => {
    expect(hashCoordinateState(base, none)).toBe(hashCoordinateState(createDefaultMaterialDoc('road', 1), createEmptyMaterialAnimDoc()));
    expect(hashCoordinateState(base, none)).toMatch(/^[0-9a-f]{8}$/);
  });

  it('changes with the texture placement, the generators and the layers', () => {
    const at = hashCoordinateState(base, none);
    expect(hashCoordinateState({ ...base, texSrts: [{ ...base.texSrts[0], scaleS: 2 }] }, none)).not.toBe(at);
    expect(hashCoordinateState({ ...base, texGens: [{ ...base.texGens[0], normalize: !base.texGens[0].normalize }] }, none)).not.toBe(at);
    expect(hashCoordinateState({ ...base, samplers: [{ ...base.samplers[0], texture: 'other' }] }, none)).not.toBe(at);
  });

  it('changes with the animations, down to one key', () => {
    const scroll = scrolling();
    expect(hashCoordinateState(base, scroll)).not.toBe(hashCoordinateState(base, none));
    const faster = scrolling();
    const track = faster.texSrt[0]!.translateS;
    if (track.kind === 'keys') track.keys[1].value = 2;
    expect(hashCoordinateState(base, faster)).not.toBe(hashCoordinateState(base, scroll));
  });

  it('tells "no animations" from "could not read them"', () => {
    expect(hashCoordinateState(base, null)).not.toBe(hashCoordinateState(base, none));
  });
});

describe('isCurrentStoredGraph', () => {
  it('only accepts a record and a graph of the current versions', () => {
    const graph = { version: 2, nodes: [], edges: [] };
    expect(isCurrentStoredGraph({ version: 2, graph })).toBe(true);
    expect(isCurrentStoredGraph({ version: 2, graph: { ...graph, version: 1 } })).toBe(false);
    expect(isCurrentStoredGraph({ version: 1, graph })).toBe(false);
    expect(isCurrentStoredGraph(undefined)).toBe(false);
  });
});

describe('sessionGraphKey', () => {
  it('ignores the ./ prefix and the archive path\'s case', () => {
    expect(sessionGraphKey(ref)).toBe(sessionGraphKey({ ...ref, archivePath: 'Course_Model.brres' }));
  });

  it('does not include the stage hash, so a graph survives its own edits in one session', () => {
    expect(sessionGraphKey(ref)).toBe('course_model.brres|course|road');
  });
});
