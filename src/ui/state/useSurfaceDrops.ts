import { useCallback, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { CommonResourceArchive } from '../../lib/objflow';
import type { SurfacePick } from '../../lib/surfacePick';
import { resolveArchiveBytes, type TrackDocument } from '../../lib/track';
import { listBrresTextures } from '../../lib/tex0Brres';
import type { MaterialDragPayload, TextureDragPayload } from '../contentBrowser/browserEntries';
import { loadMaterialLibrary } from '../material/materialLibrary';
import { toSceneArchivePath } from '../visual/visualArchive';
import type { useEditorHistory } from './useEditorHistory';

interface DropScene {
  reloadEditorMaterial?: (archivePath: string, modelName: string, materialName: string, brres: Uint8Array) => boolean;
  setEditorDrawOpMaterial?: (archivePath: string, modelName: string, drawOpIndex: number, materialIndex: number) => boolean;
}

/**
 * Content Browser materials and textures dropped on a track surface. Each drop is one undo step;
 * the viewport is updated in place when it can be and rebuilt when not (a texture was copied in,
 * or undo/redo moved a dropped-on archive behind its back).
 */
export function useSurfaceDrops(ctx: {
  trackRef: MutableRefObject<TrackDocument | null>;
  commonArchive: CommonResourceArchive | null;
  history: ReturnType<typeof useEditorHistory>;
  sceneRef: MutableRefObject<unknown>;
  refreshScene: () => void;
  setStatus: Dispatch<SetStateAction<string>>;
  /** Called with the surface afterwards, so Details can show it. */
  onDropped?: (pick: SurfacePick) => void;
}) {
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  return useCallback(async (drop: { kind: 'material' | 'texture'; payload: string; pick: SurfacePick }) => {
    const { trackRef, commonArchive, history, sceneRef, refreshScene, setStatus, onDropped } = ctxRef.current;
    const { pick } = drop;
    const current = trackRef.current;
    if (!current) return;
    if (pick.kind === 'skybox' || pick.kind === 'placed') {
      setStatus(pick.kind === 'placed' ? 'Placed models use the materials in their source file.' : 'Drop onto a track surface or object model.');
      return;
    }
    let result;
    let before: Uint8Array | undefined;
    try {
      const payload = JSON.parse(drop.payload);
      const valid = payload && typeof payload.archivePath === 'string' && (drop.kind === 'material'
        ? typeof payload.modelName === 'string' && typeof payload.materialName === 'string' && Number.isInteger(payload.materialIndex) && payload.materialIndex >= 0
        : typeof payload.textureName === 'string');
      if (!valid) throw new Error('Drag a material or texture from the Content Browser.');
      const [lib, drops, instances] = await Promise.all([loadMaterialLibrary(), import('../../lib/surfaceDrop'), import('../material/instances')]);
      const original = resolveArchiveBytes(current, commonArchive, pick.archivePath)?.bytes;
      if (original) await instances.restoreInstances(original);
      const latest = trackRef.current;
      if (!latest || latest.archiveLayout !== current.archiveLayout || latest.sourceId !== current.sourceId) return;
      const surface = { archivePath: pick.archivePath, modelName: pick.modelName, drawOpIndex: pick.drawOpIndex, materialName: pick.materialName };
      before = resolveArchiveBytes(latest, commonArchive, pick.archivePath)?.bytes;
      result =
        drop.kind === 'material'
          ? drops.dropMaterialOnSurface(lib, latest, commonArchive, surface, payload as MaterialDragPayload, 'surface')
          : drops.dropTextureOnSurface(lib, latest, commonArchive, surface, payload as TextureDragPayload, 'surface');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
      return;
    }
    history.applyArchiveChange(result.track, refreshScene);

    const scene = sceneRef.current as DropScene | null;
    const sceneKey = toSceneArchivePath(result.path);
    const texturesAdded = !before || listBrresTextures(before).length !== listBrresTextures(result.bytes).length;
    const live =
      !texturesAdded && !result.reloadTextures &&
      (result.assignedInPlace && result.materialIndex !== undefined
        ? result.drawOpIndex === pick.drawOpIndex && scene?.setEditorDrawOpMaterial?.(sceneKey, pick.modelName, pick.drawOpIndex, result.materialIndex) === true
        : scene?.reloadEditorMaterial?.(sceneKey, pick.modelName, result.materialName, result.bytes) === true);
    if (!live) refreshScene();
    setStatus(result.message);
    onDropped?.({ ...pick, archivePath: result.path, drawOpIndex: result.drawOpIndex, materialName: result.materialName, materialIndex: result.materialIndex ?? pick.materialIndex, source: 'track' });
  }, []);
}
