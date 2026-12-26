// "Preview this node in the viewport": the material as it would be if the chosen node were wired
// straight into the Material node, written into a throwaway copy of the archive bytes for the
// renderer only. Nothing reaches the track or the undo history; the host puts the real bytes back
// when the preview stops.

import type { GraphCompileContext, GxMaterialDoc, GxMaterialRef, ShaderGraph } from '../../lib/gxMaterial';
import type { GxMaterialLibrary } from './materialLibrary';

export type PreviewBytesResult = { ok: true; bytes: Uint8Array } | { ok: false; reason: string };

export function previewMaterialBytes(
  library: GxMaterialLibrary,
  graph: ShaderGraph,
  doc: GxMaterialDoc,
  context: GraphCompileContext | undefined,
  nodeId: string,
  ref: GxMaterialRef,
  archiveBytes: Uint8Array,
): PreviewBytesResult {
  for (const into of ['color', 'alpha'] as const) {
    const preview = library.previewGraph(graph, nodeId, undefined, into);
    if (!preview) return { ok: false, reason: 'This node has nothing the viewport can show (a coordinate or a note).' };
    const compiled = library.compileShaderGraph(preview, doc, context);
    if (!compiled.ok) continue;
    try {
      const written = library.applyMaterial(archiveBytes, ref.modelName, ref.materialName, library.withCompiledShader(doc, compiled));
      return { ok: true, bytes: written.brres };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }
  return { ok: false, reason: 'This node does not compile on its own, so it cannot be shown by itself.' };
}
