import { describe, expect, it } from 'vitest';
import * as GX from '../../../vendor/noclip.website/src/gx/gx_enum';
import {
  allocateConstants,
  classifyKonstScalar,
  createKonstAllocator,
  konstLaneAlphaSel,
  konstLaneColorSel,
  konstSelLanes,
  planKonst,
  quantiseU8,
  type KonstColorSelection,
  type KonstSelection,
} from './graphConstants';
import { createCompilePassContext } from './compilePass';
import { createDefaultMaterialDoc } from './defaults';
import type { GxColor, ShaderGraph } from './types';

const white = (): GxColor[] => [0, 1, 2, 3].map(() => ({ r: 1, g: 1, b: 1, a: 1 }));

describe('konst selects', () => {
  it('match the GX enum numbering', () => {
    expect(konstLaneColorSel(0, 'r')).toBe(GX.KonstColorSel.KCSEL_K0_R);
    expect(konstLaneColorSel(3, 'g')).toBe(GX.KonstColorSel.KCSEL_K3_G);
    expect(konstLaneColorSel(1, 'a')).toBe(GX.KonstColorSel.KCSEL_K1_A);
    expect(konstLaneAlphaSel(2, 'b')).toBe(GX.KonstAlphaSel.KASEL_K2_B);
    expect(konstSelLanes(GX.KonstColorSel.KCSEL_K2, 'rgb')).toEqual({ slot: 2, lanes: ['r', 'g', 'b'] });
    expect(konstSelLanes(GX.KonstAlphaSel.KASEL_K1_A, 'alpha')).toEqual({ slot: 1, lanes: ['a'] });
    expect(konstSelLanes(GX.KonstColorSel.KCSEL_3_8, 'rgb')).toBeNull();
  });

  it('quantise as the material encoder does, and find the fixed fractions by value', () => {
    expect(quantiseU8(0.5)).toBe(128);
    expect(quantiseU8(2)).toBe(255);
    expect(classifyKonstScalar(0)).toEqual({ kind: 'zero' });
    expect(classifyKonstScalar(0.001)).toEqual({ kind: 'zero' });
    expect(classifyKonstScalar(1)).toMatchObject({ kind: 'fraction', colorSel: GX.KonstColorSel.KCSEL_1 });
    expect(classifyKonstScalar(0.5)).toMatchObject({ kind: 'fraction', colorSel: GX.KonstColorSel.KCSEL_4_8, alphaSel: GX.KonstAlphaSel.KASEL_4_8 });
    expect(classifyKonstScalar(7 / 8)).toMatchObject({ kind: 'fraction', colorSel: GX.KonstColorSel.KCSEL_7_8 });
    expect(classifyKonstScalar(1 / 8)).toMatchObject({ kind: 'fraction', colorSel: GX.KonstColorSel.KCSEL_1_8 });
    expect(classifyKonstScalar(0.3)).toBeNull();
  });
});

describe('planKonst', () => {
  it('returns the material\'s colours by reference when there is nothing to place', () => {
    const konstColors = white();
    const plan = planKonst({ konstColors }, [], []);
    expect(plan.konstColors).toBe(konstColors);
    expect(plan.changed).toBe(false);
    expect(plan.owners).toEqual([]);
  });

  it('spends no lane on a fraction or a zero', () => {
    const konstColors = white();
    const plan = planKonst({ konstColors }, [], [
      { kind: 'scalar', ownerId: 'a', value: 0.25 },
      { kind: 'scalar', ownerId: 'b', value: 0 },
    ]);
    expect(plan.selections[0]).toMatchObject({ kind: 'fraction', colorSel: GX.KonstColorSel.KCSEL_2_8 });
    expect(plan.selections[1]).toEqual({ kind: 'zero' });
    expect(plan.konstColors).toBe(konstColors);
  });

  it('puts numbers in lanes from Colour 4 down, packs them, and shares equal values', () => {
    const plan = planKonst({ konstColors: white() }, [], [
      { kind: 'scalar', ownerId: 'a', value: 0.3 },
      { kind: 'scalar', ownerId: 'b', value: 0.6 },
      { kind: 'scalar', ownerId: 'c', value: 0.3 },
    ]);
    expect(plan.selections[0]).toMatchObject({ kind: 'lane', slot: 3, lane: 'r', colorSel: GX.KonstColorSel.KCSEL_K3_R, alphaSel: GX.KonstAlphaSel.KASEL_K3_R });
    expect(plan.selections[1]).toMatchObject({ kind: 'lane', slot: 3, lane: 'g' });
    expect(plan.selections[2]).toMatchObject({ kind: 'lane', slot: 3, lane: 'r' });
    expect(plan.konstColors[3]).toEqual({ r: quantiseU8(0.3) / 255, g: quantiseU8(0.6) / 255, b: 1, a: 1 });
    expect(plan.changed).toBe(true);
    expect(plan.owners).toEqual([{ slot: 3, lanes: ['r', 'g'], nodeIds: ['a', 'c', 'b'] }]);
  });

  it('places colours before numbers, puts a colour\'s alpha beside it, and reuses a colour lane for an equal number', () => {
    const plan = planKonst({ konstColors: white() }, [], [
      { kind: 'scalar', ownerId: 'n', value: 0.2 },
      { kind: 'color', ownerId: 'c', color: { r: 0.2, g: 0.4, b: 0.9, a: 0.3 } },
    ]);
    const color = plan.selections[1] as KonstColorSelection;
    expect(color.rgb).toMatchObject({ kind: 'rgb', slot: 3, colorSel: GX.KonstColorSel.KCSEL_K3 });
    expect(color.alpha).toMatchObject({ kind: 'lane', slot: 3, lane: 'a', alphaSel: GX.KonstAlphaSel.KASEL_K3_A });
    // 0.2 is already the colour's red lane.
    expect(plan.selections[0]).toMatchObject({ kind: 'lane', slot: 3, lane: 'r' });
  });

  it('reads a grey colour as one splatted number', () => {
    const plan = planKonst({ konstColors: white() }, [], [{ kind: 'color', ownerId: 'g', color: { r: 0.3, g: 0.3, b: 0.3 } }]);
    expect((plan.selections[0] as KonstColorSelection).rgb).toMatchObject({ kind: 'lane', slot: 3, lane: 'r' });
  });

  it('never takes a reserved lane', () => {
    const plan = planKonst(
      { konstColors: white(), reserved: [{ slot: 3, lanes: ['r', 'g', 'b', 'a'] }, { slot: 2, lanes: ['r'] }] },
      [],
      [
        { kind: 'color', ownerId: 'c', color: { r: 0.1, g: 0.2, b: 0.3 } },
        { kind: 'scalar', ownerId: 's', value: 0.7 },
      ],
    );
    expect((plan.selections[0] as KonstColorSelection).rgb).toMatchObject({ kind: 'rgb', slot: 1 });
    // Packed into the slot the colour opened, rather than into a fresh one.
    expect(plan.selections[1]).toMatchObject({ kind: 'lane', slot: 1, lane: 'a' });
  });

  it('says so when it runs out', () => {
    const scalars = Array.from({ length: 17 }, (_, index) => ({ kind: 'scalar' as const, ownerId: `n${index}`, value: 0.01 + index * 0.05 + 0.003 }));
    const plan = planKonst({ konstColors: white() }, [], scalars);
    const kinds = (plan.selections as KonstSelection[]).map((selection) => selection.kind);
    expect(kinds.filter((kind) => kind === 'lane')).toHaveLength(16);
    expect(kinds[16]).toBe('none');
    expect(plan.diagnostics).toEqual([{ ownerId: 'n16', message: expect.stringContaining('constant values') }]);
  });
});

describe('createKonstAllocator', () => {
  it('hands animated slots out first and keeps statics out of the lanes they drive', () => {
    const allocator = createKonstAllocator({ konstColors: white() });
    expect(allocator.requestAnimatedSlot('wave', 'rgba')).toBe(3);
    expect(allocator.requestAnimatedSlot('wave', 'rgba')).toBe(3);
    expect(allocator.requestAnimatedSlot('pulse', 'rgb')).toBe(2);
    const ticket = allocator.requestScalar('n', 0.3);
    const plan = allocator.finish();
    // Slot 2's alpha lane is still free and is the first lane next to the graph's other use.
    expect(plan.selections[ticket]).toMatchObject({ kind: 'lane', slot: 2, lane: 'a' });
    expect(plan.animated).toEqual([{ ownerId: 'wave', half: 'rgba', slot: 3 }, { ownerId: 'pulse', half: 'rgb', slot: 2 }]);
    expect(plan.owners).toEqual([
      { slot: 2, lanes: ['r', 'g', 'b', 'a'], nodeIds: ['pulse', 'n'] },
      { slot: 3, lanes: ['r', 'g', 'b', 'a'], nodeIds: ['wave'] },
    ]);
    // Animated lanes are the animation's to write; the allocator leaves their static value alone.
    expect(plan.konstColors[3]).toEqual({ r: 1, g: 1, b: 1, a: 1 });
  });

  it('gives each animation a slot of its own and reports when none is left', () => {
    const allocator = createKonstAllocator({ konstColors: white(), reserved: [{ slot: 0, lanes: ['r', 'g', 'b', 'a'] }] });
    expect(allocator.requestAnimatedSlot('a', 'alpha')).toBe(3);
    expect(allocator.requestAnimatedSlot('b', 'alpha')).toBe(2);
    expect(allocator.requestAnimatedSlot('c', 'rgba')).toBe(1);
    expect(allocator.requestAnimatedSlot('d', 'rgb')).toBeNull();
    expect(allocator.finish().diagnostics).toEqual([{ ownerId: 'd', message: expect.stringContaining('colour slots') }]);
  });
});

describe('allocateConstants (pipeline pass)', () => {
  it('returns the same graph object when there is nothing to do', () => {
    const graph: ShaderGraph = { version: 2, nodes: [{ id: 'out', type: 'output', x: 0, y: 0 }], edges: [] };
    expect(allocateConstants(graph, createCompilePassContext(createDefaultMaterialDoc('m')))).toBe(graph);
  });
});
