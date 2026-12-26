import { describe, expect, it } from 'vitest';
import { createDefaultMaterialDoc, createEmptyMaterialAnimDoc, type CompiledShader, type GxMaterialAnimDoc } from '../../lib/gxMaterial';
import { animDocEquals, compileMatches, compiledMaterialState, writeMaterialState } from './materialCommit';

const ref = { archivePath: 'course_model.brres', modelName: 'course', materialName: 'road' };

function scrolling(speed = 1): GxMaterialAnimDoc {
  const anim = createEmptyMaterialAnimDoc();
  anim.texSrt[0] = {
    duration: 600,
    loop: true,
    texMatrixMode: 'maya',
    scaleS: { kind: 'constant', value: 1 },
    scaleT: { kind: 'constant', value: 1 },
    rotation: { kind: 'constant', value: 0 },
    translateS: { kind: 'keys', keys: [{ frame: 0, value: 0, tangent: speed / 600 }, { frame: 600, value: speed, tangent: speed / 600 }] },
    translateT: { kind: 'constant', value: 0 },
  };
  return anim;
}

/** A library that records what it was asked to write, and in which order, on which bytes. */
function recordingLibrary() {
  const calls: string[] = [];
  return {
    calls,
    library: {
      applyMaterial: (bytes: Uint8Array, model: string, material: string) => {
        calls.push(`material ${model}/${material} on ${bytes[0]}`);
        return { brres: new Uint8Array([bytes[0] + 1]), warnings: ['material warning'], affectedMaterials: [material] };
      },
      applyMaterialAnimations: (bytes: Uint8Array, model: string, material: string, _anim: GxMaterialAnimDoc, options?: { archivePath?: string }) => {
        calls.push(`animations ${model}/${material} on ${bytes[0]} in ${options?.archivePath}`);
        return { brres: new Uint8Array([bytes[0] + 10]), warnings: ['animation warning'] };
      },
    },
  };
}

describe('writeMaterialState', () => {
  it('writes the material first, then its animations into the bytes that produced', () => {
    const { calls, library } = recordingLibrary();
    const doc = createDefaultMaterialDoc('road', 1);
    const written = writeMaterialState(library, new Uint8Array([1]), ref, doc, scrolling(), true);
    expect(calls).toEqual(['material course/road on 1', 'animations course/road on 2 in course_model.brres']);
    expect(Array.from(written.brres)).toEqual([12]);
    expect(written.animationsMoved).toBe(true);
    expect(written.warnings).toEqual(['material warning', 'animation warning']);
  });

  it('writes the animations under the material\'s new name when the edit renames it', () => {
    const { calls, library } = recordingLibrary();
    writeMaterialState(library, new Uint8Array([1]), ref, createDefaultMaterialDoc('road_wet', 1), scrolling(), true);
    expect(calls[1]).toBe('animations course/road_wet on 2 in course_model.brres');
    // Renamed with unchanged animations: nothing to write, but the entries moved with the name.
    expect(writeMaterialState(library, new Uint8Array([1]), ref, createDefaultMaterialDoc('road_wet', 1), scrolling(), false).animationsMoved).toBe(true);
  });

  it('leaves the animation files alone when they did not change, or could not be read', () => {
    const { calls, library } = recordingLibrary();
    const doc = createDefaultMaterialDoc('road', 1);
    expect(writeMaterialState(library, new Uint8Array([1]), ref, doc, scrolling(), false).animationsMoved).toBe(false);
    expect(writeMaterialState(library, new Uint8Array([1]), ref, doc, null, true).animationsMoved).toBe(false);
    expect(calls).toEqual(['material course/road on 1', 'material course/road on 1']);
  });
});

describe('compiledMaterialState', () => {
  const doc = createDefaultMaterialDoc('road', 1);
  const compile = (fields: Partial<CompiledShader>): CompiledShader => ({
    ok: true,
    tevStages: doc.tevStages,
    diagnostics: [],
    usage: { samplers: [], texCoords: [], channels: [], konstColors: [], registers: [], indTexStages: [] },
    ...fields,
  });

  it('is null when the compile reproduces the material and its animations', () => {
    const animations = scrolling();
    const same = compile({ materialPatch: { texGens: doc.texGens, texSrts: doc.texSrts, samplers: doc.samplers }, animations: scrolling() });
    expect(compiledMaterialState(doc, animations, same)).toBeNull();
    expect(compileMatches(doc, animations, same)).toBe(true);
  });

  it('changes only the half that differs, handing the other back as it was', () => {
    const animations = scrolling();
    const faster = compiledMaterialState(doc, animations, compile({ animations: scrolling(2) }));
    expect(faster?.doc).toBe(doc);
    expect(animDocEquals(faster!.animations, scrolling(2))).toBe(true);

    const tiled = compiledMaterialState(doc, animations, compile({
      materialPatch: { texGens: doc.texGens, texSrts: [{ ...doc.texSrts[0], scaleS: 2 }], samplers: doc.samplers },
      animations: scrolling(),
    }));
    expect(tiled?.animations).toBe(animations);
    expect(tiled?.doc.texSrts[0].scaleS).toBe(2);
  });

  it('writes nothing for a graph that does not compile', () => {
    expect(compiledMaterialState(doc, scrolling(), compile({ ok: false, tevStages: [] }))).toBeNull();
    expect(compiledMaterialState(doc, scrolling(), null)).toBeNull();
    expect(compileMatches(doc, scrolling(), null)).toBe(false);
  });

  it('keeps the animations when the compile was made without them', () => {
    const animations = scrolling();
    expect(compiledMaterialState(doc, animations, compile({}))).toBeNull();
  });
});
