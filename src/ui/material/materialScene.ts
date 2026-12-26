// The slice of the noclip Mario Kart Wii renderer that Material mode drives, declared
// structurally (like `VisualRendererScene` in `../visual/visualScene.ts`) so `src/ui` never
// imports vendored types. Every member is optional, so an older scene simply does nothing and
// the editor falls back to "the viewport keeps the old look until the track is reloaded".
import type { EditorMeshTarget } from '../../lib/brresEditor';
import type { VisualRendererScene } from '../visual/visualScene';

/** One model instance the viewport can pick, as `collectEditorSurfaceInstances` reports it. */
export interface SceneSurfaceInstance {
  archivePath: string;
  kind: 'course' | 'skybox' | 'object' | 'placed';
  objectId: number | null;
  objectName: string | null;
}

export interface MaterialRendererScene extends VisualRendererScene {
  /** Every model the viewport can pick: the course, the sky and each object preview. */
  collectEditorSurfaceInstances?: () => SceneSurfaceInstance[];
  /**
   * Re-parses one material out of edited BRRES bytes and swaps it into every live model instance
   * of that model, without rebuilding the scene. False when the scene has not loaded that
   * archive, model or material.
   */
  reloadEditorMaterial?: (archivePath: string, modelName: string, materialName: string, brres: Uint8Array) => boolean;
  /**
   * Re-reads every material animation (scrolls, flipbooks, colour animations) out of edited BRRES
   * bytes and rebinds them to the live model instances, without rebuilding the scene. False when
   * the scene has not loaded that archive or the bytes do not parse.
   */
  reloadEditorAnimations?: (archivePath: string, brres: Uint8Array) => boolean;
  /** Uploads a texture the archive did not have before. Falls back to a same-size pixel swap. */
  addEditorTexture?: (
    name: string,
    texture: { format: number; width: number; height: number; mipCount: number; data: Uint8Array },
  ) => boolean;
}

/** One draw call in the scene, as `listEditorMeshes` reports it. */
export interface SceneMeshEntry extends EditorMeshTarget {
  shapeName: string;
  materialName: string;
  nodeName: string;
  triangleCount: number;
}

/**
 * The renderer keys its archives by the U8 path with the `./` prefix the noclip reader uses; the
 * track document stores them without it. Compared case-insensitively, like everywhere else.
 */
export function normalizeArchivePath(path: string): string {
  return path.replace(/^\.\//, '').toLowerCase();
}

export function toSceneArchivePath(path: string): string {
  return path.startsWith('./') ? path : `./${path}`;
}
