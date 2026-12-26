// What a shader costs, against what the hardware has: Unreal's Stats panel, in plain words. Read
// off the compile (`nodeStages`, `konstOwners`, `usage`) and the material. Pure; tested in
// `graphStats.test.ts`.

import type { CompiledShader, GraphDiagnostic, GxMaterialDoc } from '../../lib/gxMaterial/types';

export type StatTone = 'ok' | 'warn' | 'over';

export interface StatBudget {
  id: 'steps' | 'textures' | 'colours' | 'storedSlots' | 'warps' | 'coordinates';
  /** "Steps". */
  label: string;
  used: number;
  limit: number;
  tone: StatTone;
  /** One sentence for the tooltip. */
  help: string;
}

/** Budgets the hardware fixes. */
export const STAT_LIMITS = { steps: 16, textures: 8, colours: 4, storedSlots: 3, warps: 4, coordinates: 8 } as const;

function tone(used: number, limit: number): StatTone {
  if (used > limit) return 'over';
  return used >= Math.ceil(limit * 0.75) ? 'warn' : 'ok';
}

/**
 * The six budgets. `drives` says whether the graph's compile is what the material draws with
 * (an edited graph) or the material's own stages are (a graph only being looked at).
 */
export function shaderStats(compiled: CompiledShader | null, doc: GxMaterialDoc, drives = true): StatBudget[] {
  const ok = compiled?.ok === true;
  const usage = compiled?.usage;
  const steps = drives && ok ? compiled!.tevStages.length : doc.tevStages.length;
  const konstSlots = new Set<number>(usage?.konstColors ?? []);
  for (const owner of compiled?.konstOwners ?? []) konstSlots.add(owner.slot);
  const coordinates = (ok ? compiled!.materialPatch?.texGens.length : undefined) ?? doc.texGens.length;
  const entry = (id: StatBudget['id'], label: string, used: number, help: string): StatBudget => {
    const limit = STAT_LIMITS[id];
    return { id, label, used, limit, tone: tone(used, limit), help };
  };
  return [
    entry('steps', 'Steps', steps, 'How many of the 16 hardware steps this shader takes. Each maths node is usually one.'),
    entry('textures', 'Textures', Math.max(usage?.samplers.length ?? 0, 0), `Textures the shader reads, of 8. The material has ${doc.samplers.length} layer${doc.samplers.length === 1 ? '' : 's'}.`),
    entry('colours', 'Colours', konstSlots.size, 'Constant colours in use, of 4. One colour slot can also hold up to four single numbers.'),
    entry('storedSlots', 'Stored slots', usage?.registers.length ?? 0, 'Scratch slots a value is kept in between steps, of 3.'),
    entry('warps', 'Warps', usage?.indTexStages.length ?? 0, 'Distortion setups in use, of 4.'),
    entry('coordinates', 'Coordinates', coordinates, 'Texture coordinate sets (tiling, scrolls, reflections), of 8.'),
  ];
}

/** Errors first, then warnings; within each, in the order the compiler reported them. */
export function sortedDiagnostics(diagnostics: readonly GraphDiagnostic[]): GraphDiagnostic[] {
  return [...diagnostics.filter((entry) => entry.severity === 'error'), ...diagnostics.filter((entry) => entry.severity !== 'error')];
}

/** "1 step", "2 steps", "free": a node's cost for its card chip. */
export function costLabel(stages: readonly number[] | undefined): string | null {
  if (!stages || stages.length === 0) return null;
  return `${stages.length} step${stages.length === 1 ? '' : 's'}`;
}

/** The stages a set of nodes put work on, for highlighting rows of the Stages tab. */
export function stagesOfNodes(compiled: CompiledShader | null, nodeIds: readonly string[]): Set<number> {
  const out = new Set<number>();
  for (const id of nodeIds) for (const stage of compiled?.nodeStages?.[id] ?? []) out.add(stage);
  return out;
}

/** The nodes that put work on one stage: what clicking a row of the Stages tab selects. */
export function nodesOfStage(compiled: CompiledShader | null, stage: number): string[] {
  return Object.entries(compiled?.nodeStages ?? {})
    .filter(([, stages]) => stages.includes(stage))
    .map(([id]) => id);
}
