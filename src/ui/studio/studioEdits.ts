import type { GxMaterialAnimDoc, GxMaterialDoc, GxMaterialRef, ShaderGraph } from '../../lib/gxMaterial';
import type { ImportedTexture } from '../material/MaterialInspector';
import type { GxMaterialLibrary } from '../material/materialLibrary';
import { animDocEquals, writeMaterialState } from '../material/materialCommit';

/** Positions and labels are editor data. Moving a node must never rewrite a retail material. */
export function shaderChanged(before: ShaderGraph | undefined, after: ShaderGraph): boolean {
  const inputs = (graph: ShaderGraph) => JSON.stringify([
    graph.nodes.map(({ x, y, label, parameter, extraParameters, ...node }) => node),
    graph.edges,
  ]);
  return !before || inputs(before) !== inputs(after);
}

/** Build the whole edit before publishing any part of it to history, the track or the renderer. */
export function prepareStudioEdit(
  library: Pick<GxMaterialLibrary, 'addTexture' | 'applyMaterial' | 'applyMaterialAnimations' | 'listArchiveMaterials'>,
  bytes: Uint8Array,
  ref: GxMaterialRef,
  before: GxMaterialDoc | undefined,
  beforeAnimations: GxMaterialAnimDoc | null,
  doc: GxMaterialDoc,
  animations: GxMaterialAnimDoc | null,
  textures: readonly ImportedTexture[] = [],
) {
  let archive = bytes;
  for (const texture of textures) archive = library.addTexture(archive, texture);
  const written = writeMaterialState(library, archive, ref, doc, animations, !animDocEquals(animations, beforeAnimations));
  const relist = textures.length > 0 || doc.name !== ref.materialName || before?.translucent !== doc.translucent || before?.tevStages.length !== doc.tevStages.length ||
    JSON.stringify(before?.samplers.map((sampler) => sampler.texture)) !== JSON.stringify(doc.samplers.map((sampler) => sampler.texture));
  return { ...written, listing: relist ? library.listArchiveMaterials(ref.archivePath, written.brres) : null };
}

export function animationWarning(message: string): string | null {
  if (message.includes('Objects only play the animation files their code asks for'))
    return 'This motion previews here but may not play in game. The model had no matching animation file.';
  if (message.includes('only plays the animation files it already has'))
    return 'This motion was fitted to an existing animation. Its speed or looping may change in game.';
  return null;
}
