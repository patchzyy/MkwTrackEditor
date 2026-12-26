import { useCallback, useEffect, useMemo, useState } from 'react';
import type { GxMaterialAnimDoc, GxMaterialDoc, ShaderGraphPreset } from '../../lib/gxMaterial';
import { autoLayout, type EditorShaderGraph } from './graphModel';
import { applyLook, detectLook, detectLookFromStages, parameterEdit, type EditResult, type MaterialContext, type MaterialEdit } from './looks';
import type { ParameterValue } from './nodes';
import type { MaterialParameter } from './parameters';
import type { ImportedTexture, MaterialDocChange } from './MaterialInspector';
import type { GxMaterialLibrary } from './materialLibrary';
import { useMaterialLibrary } from './useMaterialLibrary';

export interface SimpleMaterialHost {
  doc: GxMaterialDoc | null;
  /** The host's shader graph; without one the material's steps are read back into a graph here. */
  graph?: EditorShaderGraph | null;
  animations?: GxMaterialAnimDoc | null;
  archivePath: string;
  archiveBytes: Uint8Array | null;
  textureNames: readonly string[];
  onEdit?: (edit: MaterialEdit) => boolean | void;
  onChange: MaterialDocChange;
  onChangeGraph?: (graph: EditorShaderGraph) => void;
  onImportTexture?: (texture: ImportedTexture) => boolean;
}

export interface SimpleMaterial {
  library: GxMaterialLibrary | null;
  ctx: MaterialContext | null;
  looks: readonly ShaderGraphPreset[];
  current: ShaderGraphPreset | null;
  /** Commits a finished edit, or shows why it could not be made. True when it was committed. */
  run: (result: EditResult) => boolean;
  commit: (edit: MaterialEdit) => boolean;
  /** The one-line reason the last simple control could not do its job (the hardware is full). */
  blocked: string | null;
  clearBlocked: () => void;
  /** A look applied to the material on screen, ready to `run`. */
  applyLook: (look: ShaderGraphPreset) => EditResult;
  /** A parameter written, ready to `run`. */
  writeParameter: (parameter: MaterialParameter, value: ParameterValue) => EditResult;
}

const NOT_READY: EditResult = { ok: false, reason: 'The material is still loading.' };

/** What the simple controls share: the library, the material's context, its look, and one way to commit. */
export function useSimpleMaterial(host: SimpleMaterialHost): SimpleMaterial {
  const library = useMaterialLibrary();
  const { doc, archiveBytes, archivePath, animations = null, textureNames } = host;
  const timebase = useMemo(() => {
    if (!library || !archiveBytes) return undefined;
    try {
      return library.describeAnimationTimebase(archiveBytes, archivePath);
    } catch {
      return undefined;
    }
  }, [archiveBytes, archivePath, library]);
  const readBack = useMemo(() => {
    if (host.graph || !library || !doc) return null;
    try {
      return autoLayout(library.decompileShader(doc, animations ?? undefined));
    } catch {
      return null;
    }
  }, [animations, doc, host.graph, library]);
  const graph = host.graph ?? readBack;
  const textures = useMemo(() => textureNames.map((name) => ({ name })), [textureNames]);
  const ctx = useMemo<MaterialContext | null>(
    () => (doc ? { doc, graph, animations, ...(timebase ? { timebase } : {}), textures } : null),
    [animations, doc, graph, textures, timebase],
  );
  const looks = library?.SHADER_GRAPH_PRESETS ?? [];
  const current = useMemo(() => {
    if (!ctx || !library) return null;
    return detectLook(ctx.graph, ctx.doc, looks) ?? detectLookFromStages(library, ctx, looks);
  }, [ctx, library, looks]);

  const [blocked, setBlocked] = useState<string | null>(null);
  const materialName = doc?.name;
  useEffect(() => setBlocked(null), [materialName]);

  const { onEdit, onChange, onChangeGraph, onImportTexture } = host;
  const commit = useCallback(
    (edit: MaterialEdit) => {
      if (onEdit) return onEdit(edit) !== false;
      for (const texture of edit.newTextures ?? []) if (!onImportTexture?.(texture)) return false;
      if (edit.graph) onChangeGraph?.(edit.graph);
      onChange(edit.doc, { status: edit.status });
      return true;
    },
    [onChange, onChangeGraph, onEdit, onImportTexture],
  );
  const run = useCallback(
    (result: EditResult) => {
      if (!result.ok) {
        setBlocked(result.reason);
        return false;
      }
      setBlocked(null);
      return commit(result.edit);
    },
    [commit],
  );
  return {
    library,
    ctx,
    looks,
    current,
    run,
    commit,
    blocked,
    clearBlocked: () => setBlocked(null),
    applyLook: (look) => (library && ctx ? applyLook(library, ctx, look) : NOT_READY),
    writeParameter: (parameter, value) => (library && ctx ? parameterEdit(library, ctx, parameter, value) : NOT_READY),
  };
}
