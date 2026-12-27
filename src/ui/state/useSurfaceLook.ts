import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { listModelSlots } from '../../lib/materialSlots';
import type { SurfaceHighlight, SurfacePick, SurfaceRendererScene } from '../../lib/surfacePick';
import type { CommonResourceArchive } from '../../lib/objflow';
import {
  ensureTrackLocalArchive,
  findTrackArchiveEntry,
  replaceArchiveFile,
  resolveArchiveBytes,
  type TrackDocument,
} from '../../lib/track';
import type { AnimationGroup } from '../visual/EnvironmentPanel';
import { applyTextureReplacement, buildTextureReplacement, exportTextureAsPng, readImageFile, type BuildReplacementOptions } from '../visual/textureReplace';
import type { VisualTextureInfo } from '../visual/visualArchive';
import type { SlotView } from '../visual/VisualDetails';
import {
  applyVisualRenderSettings,
  defaultVisualRenderSettings,
  type VisualRendererScene,
  type VisualRenderSettings,
  type VisualSceneAnimation,
  type VisualSceneModel,
} from '../visual/visualScene';
import { useEnvironment } from '../visual/useEnvironment';
import { useVisualArchive } from '../visual/useVisualArchive';
import { usePostEffectActions } from './usePostEffectActions';
import type { useEditorHistory } from './useEditorHistory';
import type { EditorSelection } from './useSelection';

/** The archive the renderer draws as the skybox; the "Show sky" switch maps onto its visibility. */
const SKYBOX_SCENE_PATH = './vrcorn_model.brres';

const stripDot = (path: string) => path.replace(/^\.\//, '');

export type LookScene = VisualRendererScene & SurfaceRendererScene & {
  getEditorMotionFrame?: () => number;
  previewEditorAttack?: (index: number) => boolean;
  setEditorAttackBounds?: (index: number | null) => void;
};

export interface SurfaceLookContext {
  track: TrackDocument | null;
  trackRef: MutableRefObject<TrackDocument | null>;
  history: ReturnType<typeof useEditorHistory>;
  selection: EditorSelection;
  setStatus: Dispatch<SetStateAction<string>>;
  commonArchive: CommonResourceArchive | null;
  refreshScene: () => void;
  /** The live renderer, shared with the material editing; `sceneVersion` bumps on every (re)load. */
  sceneRef: MutableRefObject<LookScene | null>;
  sceneVersion: number;
  bumpSceneVersion: () => void;
}

/**
 * How the track looks, always on: the World settings (lighting, fog, glow, looks, render toggles,
 * per-model visibility, animations), and the surface the user clicked with its material slots,
 * slot reassignment and texture replacement. The material editing itself is `useMaterialEditing`.
 */
export function useSurfaceLook(ctx: SurfaceLookContext) {
  const { track, trackRef, history, selection, setStatus, commonArchive, refreshScene, sceneRef, sceneVersion, bumpSceneVersion } = ctx;

  const [settings, setSettings] = useState<VisualRenderSettings>(defaultVisualRenderSettings);
  const [hiddenModels, setHiddenModels] = useState<Record<string, boolean>>({});
  const [animationsPlaying, setAnimationsPlaying] = useState(true);
  const [animationFrame, setAnimationFrame] = useState<number | null>(null);
  const [textureRevision, setTextureRevision] = useState(0);
  /** A texture opened from the Content Browser: its archive and name. */
  const [texture, setTexture] = useState<{ archivePath: string; name: string } | null>(null);

  const [surface, setSurface] = useState<SurfacePick | null>(null);
  const [activeDrawOp, setActiveDrawOp] = useState<number | null>(null);
  const [hoverDrawOp, setHoverDrawOp] = useState<number | null>(null);

  const env = useEnvironment({ track, trackRef, history, selection, setStatus });
  const postEffectActions = usePostEffectActions({ track, postEffectResources: env.resources, selection, history, setStatus });

  // --- which archive Details is looking at ------------------------------------------------------

  const surfaceBrowsable = surface !== null && surface.kind !== 'placed';
  const scopePath = surfaceBrowsable ? stripDot(surface.archivePath) : texture ? stripDot(texture.archivePath) : null;
  const scopeBytes = useMemo(() => {
    if (!track || !scopePath) return null;
    return resolveArchiveBytes(track, commonArchive, scopePath)?.bytes ?? findTrackArchiveEntry(track, scopePath)?.data ?? null;
  }, [track, commonArchive, scopePath]);
  const { archive, loading } = useVisualArchive(scopePath, scopeBytes);

  // --- renderer state ----------------------------------------------------------------------------

  /** What the renderer has already been given, so a scene load is not undone by a redundant re-apply. */
  const appliedPostEffectsRef = useRef(new Map<string, Uint8Array>());
  const postEffectFilesRef = useRef(env.effectiveFiles);
  postEffectFilesRef.current = env.effectiveFiles;

  /** Called by the shell when the renderer (re)loads. */
  const onSceneLoaded = useCallback(() => {
    appliedPostEffectsRef.current = new Map(postEffectFilesRef.current.map((file) => [file.path, file.data]));
  }, []);

  // keep a newly loaded scene on the selected preview frame
  useEffect(() => {
    if (animationsPlaying) return;
    sceneRef.current?.setEditorAnimationsPlaying?.(false);
    if (animationFrame !== null) sceneRef.current?.setEditorSceneTimeFrames?.(animationFrame);
  }, [sceneRef, sceneVersion, animationsPlaying, animationFrame]);

  const sceneModels = useMemo<VisualSceneModel[]>(
    () => sceneRef.current?.listEditorSceneModels?.() ?? [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sceneVersion],
  );
  // The switches follow this hook's own state, so a click shows at once.
  const displayModels = useMemo<VisualSceneModel[]>(
    () =>
      sceneModels.map((model) => ({
        ...model,
        visible: model.archivePath === SKYBOX_SCENE_PATH ? settings.skybox : hiddenModels[model.archivePath] !== true,
      })),
    [sceneModels, settings.skybox, hiddenModels],
  );
  const animationGroups = useMemo<AnimationGroup[]>(() => {
    const scene = sceneRef.current;
    return displayModels
      .filter((model) => model.kind !== 'imported')
      .map((model) => ({ archivePath: model.archivePath, label: stripDot(model.archivePath), rows: scene?.listEditorAnimations?.(model.archivePath) ?? [] }))
      .filter((group) => group.rows.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayModels, sceneVersion]);
  const animationLength = useMemo(
    () => animationGroups.reduce((longest, group) => Math.max(longest, ...group.rows.map((row) => row.duration)), 0),
    [animationGroups],
  );

  // Render toggles; re-applied after a scene (re)load so a fresh scene looks the way it was left.
  useEffect(() => {
    applyVisualRenderSettings(sceneRef.current, settings, SKYBOX_SCENE_PATH);
  }, [sceneRef, settings, sceneVersion]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    for (const model of scene.listEditorSceneModels?.() ?? []) {
      if (model.archivePath === SKYBOX_SCENE_PATH || model.kind === 'imported') continue;
      const shouldBeVisible = hiddenModels[model.archivePath] !== true;
      if (model.visible !== shouldBeVisible) scene.setEditorSceneModelVisible?.(model.archivePath, shouldBeVisible);
    }
  }, [sceneRef, hiddenModels, sceneVersion]);

  // Live preview of the World panel: edited and drafted `posteffect/*` files go straight in.
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene?.applyEditorPostEffectFile) return;
    let changed = false;
    for (const file of env.effectiveFiles) {
      if (appliedPostEffectsRef.current.get(file.path) === file.data) continue;
      appliedPostEffectsRef.current.set(file.path, file.data);
      if (scene.applyEditorPostEffectFile(file.path, file.data)) changed = true;
    }
    if (changed) bumpSceneVersion();
  }, [sceneRef, bumpSceneVersion, env.effectiveFiles, sceneVersion]);

  // A different track starts with a clean selection.
  const trackKey = track ? `${track.sourceId ?? ''}|${track.fileName}` : '';
  useEffect(() => {
    setSurface(null);
    setActiveDrawOp(null);
    setTexture(null);
    setHiddenModels({});
  }, [trackKey, track?.archiveLayout]);

  // --- render toggles, visibility, animations ---------------------------------------------------

  const changeSettings = useCallback((patch: Partial<VisualRenderSettings>) => setSettings((current) => ({ ...current, ...patch })), []);

  const setModelVisible = useCallback(
    (sceneArchivePath: string, visible: boolean) => {
      if (sceneArchivePath === SKYBOX_SCENE_PATH) {
        changeSettings({ skybox: visible });
        return;
      }
      setHiddenModels((current) => ({ ...current, [sceneArchivePath]: !visible }));
    },
    [changeSettings],
  );

  const setAnimationEnabled = useCallback(
    (sceneArchivePath: string, row: VisualSceneAnimation, enabled: boolean) => {
      if (sceneRef.current?.setEditorAnimationEnabled?.(sceneArchivePath, row.kind, row.name, enabled)) {
        bumpSceneVersion();
        setStatus(`${enabled ? 'Playing' : 'Stopped'} ${row.name}.`);
      }
    },
    [bumpSceneVersion, sceneRef, setStatus],
  );

  const setPlaying = useCallback(
    (playing: boolean) => {
      const scene = sceneRef.current;
      setAnimationsPlaying(playing);
      if (playing) {
        // Resuming also releases the scrubber, otherwise the clock stays pinned to one frame.
        scene?.setEditorSceneTimeFrames?.(null);
        setAnimationFrame(null);
        scene?.setEditorAnimationsPlaying?.(true);
        return;
      }
      scene?.setEditorAnimationsPlaying?.(false);
      const frame = scene?.getEditorSceneTimeFrames?.();
      setAnimationFrame(Number.isFinite(frame) ? Math.round(frame as number) : 0);
    },
    [sceneRef],
  );

  const scrubAnimations = useCallback(
    (frame: number | null) => {
      const scene = sceneRef.current;
      if (frame === null) {
        scene?.setEditorSceneTimeFrames?.(null);
        scene?.setEditorAnimationsPlaying?.(true);
        setAnimationsPlaying(true);
        setAnimationFrame(null);
        return;
      }
      scene?.setEditorAnimationsPlaying?.(false);
      scene?.setEditorSceneTimeFrames?.(frame);
      setAnimationsPlaying(false);
      setAnimationFrame(frame);
    },
    [sceneRef],
  );

  // --- textures ----------------------------------------------------------------------------------

  const replaceTexture = useCallback(
    async (info: VisualTextureInfo, file: File, options: BuildReplacementOptions): Promise<string[]> => {
      const opened = trackRef.current;
      if (!opened || !scopePath) throw new Error('Load a track before replacing a texture.');
      const image = await readImageFile(file);
      const current = trackRef.current;
      if (!current || current.sourceId !== opened.sourceId || current.archiveLayout !== opened.archiveLayout) throw new Error('The track changed while reading the image.');
      const local = ensureTrackLocalArchive(current, commonArchive, scopePath);
      const bytes = findTrackArchiveEntry(local.track, local.path)?.data;
      if (!bytes) throw new Error(`${scopePath} is not in this track any more.`);
      const replacement = buildTextureReplacement(image, info, options);
      const nextBytes = applyTextureReplacement(bytes, info.name, replacement);
      history.applyArchiveChange(replaceArchiveFile(local.track, local.path, nextBytes), refreshScene);
      const notes = [...replacement.notes];
      const live = sceneRef.current?.reloadEditorTexture?.(info.name, {
        format: replacement.format,
        width: replacement.width,
        height: replacement.height,
        mipCount: replacement.mipCount,
        data: replacement.pixelData,
      });
      if (live !== true) refreshScene();
      setTextureRevision((revision) => revision + 1);
      setStatus(`Replaced ${info.name} with ${file.name}.`);
      return notes;
    },
    [trackRef, scopePath, commonArchive, history, refreshScene, sceneRef, setStatus],
  );

  const exportTexture = useCallback(
    async (info: VisualTextureInfo) => {
      if (!scopeBytes) throw new Error('This file is not loaded.');
      await exportTextureAsPng(scopeBytes, info);
      setStatus(`Saved ${info.name}.png.`);
    },
    [scopeBytes, setStatus],
  );

  // --- the clicked surface and its slots ---------------------------------------------------------

  const allSlots = useMemo(() => {
    if (!surfaceBrowsable || !scopeBytes) return [];
    try {
      return listModelSlots(scopeBytes, surface.modelName);
    } catch {
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [surfaceBrowsable, scopeBytes, surface?.modelName]);

  /** A track model has hundreds of meshes, so a click shows that mesh; an object shows every slot. */
  const visibleSlots = useMemo(
    () => (surfaceBrowsable && surface.kind === 'course' ? allSlots.filter((slot) => slot.shapeIndex === surface.shapeIndex) : allSlots),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allSlots, surfaceBrowsable, surface?.kind, surface?.shapeIndex],
  );
  const activeSlot = visibleSlots.find((slot) => slot.drawOpIndex === activeDrawOp) ?? visibleSlots.find((slot) => slot.drawOpIndex === surface?.drawOpIndex) ?? visibleSlots[0] ?? null;

  const slotViews = useMemo<SlotView[]>(() => {
    const model = archive?.models.find((candidate) => candidate.name === surface?.modelName);
    return visibleSlots.map((slot) => ({
      drawOpIndex: slot.drawOpIndex,
      shapeName: slot.shapeName,
      materialIndex: slot.materialIndex,
      materialName: slot.materialName,
      info:
        model?.materials.find((material) => material.index === slot.materialIndex && material.name === slot.materialName) ??
        model?.materials.find((material) => material.name === slot.materialName) ??
        null,
    }));
  }, [archive, surface?.modelName, visibleSlots]);

  const pickSurface = useCallback((pick: SurfacePick | null) => {
    setSurface(pick);
    setActiveDrawOp(pick ? pick.drawOpIndex : null);
    setHoverDrawOp(null);
    if (pick) setTexture(null);
  }, []);

  /** The selected surface, outlined; the slot under the pointer in Details, lightly. */
  const highlight = useMemo<SurfaceHighlight[]>(() => {
    const out: SurfaceHighlight[] = [];
    if (!surfaceBrowsable || !surface) return out;
    if (activeSlot) out.push({ kind: 'surface', archivePath: surface.archivePath, modelName: surface.modelName, objectEntityId: surface.objectEntityId, drawOpIndex: activeSlot.drawOpIndex, style: 'selected' });
    if (hoverDrawOp !== null && hoverDrawOp !== activeSlot?.drawOpIndex) {
      out.push({ kind: 'surface', archivePath: surface.archivePath, modelName: surface.modelName, objectEntityId: surface.objectEntityId, drawOpIndex: hoverDrawOp, style: 'hover' });
    }
    return out;
  }, [surfaceBrowsable, surface, activeSlot, hoverDrawOp]);

  /** The active slot as a surface pick, for "Edit material" and the material editing. */
  const activePick = useMemo<SurfacePick | null>(() => {
    if (!surface) return null;
    if (!activeSlot) return surface;
    return {
      ...surface,
      drawOpIndex: activeSlot.drawOpIndex,
      shapeIndex: activeSlot.shapeIndex,
      shapeName: activeSlot.shapeName,
      materialIndex: activeSlot.materialIndex,
      materialName: activeSlot.materialName,
    };
  }, [activeSlot, surface]);

  const textureInfo = texture ? (archive?.textures.find((candidate) => candidate.name === texture.name) ?? null) : null;

  return {
    env,
    postEffectActions,
    settings,
    changeSettings,
    displayModels,
    setModelVisible,
    animationGroups,
    animationsPlaying,
    animationFrame,
    animationLength,
    setAnimationsPlaying: setPlaying,
    scrubAnimations,
    setAnimationEnabled,
    onSceneLoaded,
    surface,
    activePick,
    materialUses: activeSlot ? allSlots.filter((slot) => slot.materialIndex === activeSlot.materialIndex).length : 0,
    pickSurface,
    clearSurface: () => pickSurface(null),
    slotViews,
    activeDrawOp: activeSlot?.drawOpIndex ?? null,
    setActiveDrawOp,
    setHoverDrawOp,
    highlight,
    archive,
    archiveLoading: loading,
    scopeBytes,
    textureRevision,
    texture: textureInfo,
    /** Shows a texture in Details (from the Content Browser). */
    openTexture: (archivePath: string, name: string) => {
      setSurface(null);
      setTexture({ archivePath, name });
    },
    closeTexture: () => setTexture(null),
    textureProps: { onReplace: replaceTexture, onExport: exportTexture, onClose: () => setTexture(null) },
    readOnlyReason: surface?.kind === 'placed' ? 'This is a model you placed. Its materials come with the file it was placed from.' : null,
  };
}

export type SurfaceLook = ReturnType<typeof useSurfaceLook>;
