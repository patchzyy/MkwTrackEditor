import {
  AlertTriangle,
  Box,
  Boxes,
  CircleDot,
  Clapperboard,
  Copy,
  Crosshair,
  EyeOff,
  FileUp,
  Flag,
  FolderOpen,
  Gauge,
  LayoutGrid,
  Magnet,
  MapPin,
  MousePointer2,
  Palette,
  PenLine,
  Play,
  Route as RouteIcon,
  Shapes,
  Spline,
  Square,
  Target,
  Trash2,
  Video,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactElement } from 'react';
import { checkpointLinkWarnings } from '../lib/checkpoint3d';
import { getKmpCameraHeader, type KmpDocument, type KmpEntity, type Vec3 } from '../lib/kmp';
import { gravityRecordsFromEntities, sampleGravity } from '../lib/gravityField';
import { getPathInfo, getReferenceCounts } from '../lib/kmpEdit';
import { COURSE_MODEL_PATH, describeEntity, drawOpRemapper, ensureTrackLocalArchive, hasRrConditionFile, remapDrawOpIndices, replaceArchiveFile, resolveArchiveBytes, setRrConditionFile, validateTrack } from '../lib/track';
import { findMeshEdit, meshTargetKey, upsertMeshEdit, type EditorMeshTarget } from '../lib/brresEditor';
import type { SurfacePick, SurfacePickingOptions } from '../lib/surfacePick';
import { copyTrackMaterial, type MaterialCopySource } from '../lib/materialCopy';
import objectNamesById from '../generated/mkwObjectNames.json';
import { getAreaInspectorResources } from './areas/areaInspectorConfig';
import { CameraInspector } from './camera/CameraInspector';
import { CameraTimeline } from './camera/CameraTimeline';
import { ContentBrowser, type ContentBrowserActions } from './contentBrowser/ContentBrowser';
import { downloadBytes } from './downloadFile';
import { libraryAssetSourcePath } from '../lib/assetLibrary';
import { extractModelBrres } from '../lib/brres/extractModel';
import { buildFillBetweenPositions, getFillBetweenSelection } from './fillBetween';
import { FillBetweenPanel } from './inspector/FillBetweenPanel';
import { SelectedEntityInspector } from './inspector/SelectedEntityInspector';
import { IssuesList } from './inspector/TrackProblems';
import { raycastDown } from '../lib/kcl';
import { nearestSurface } from '../lib/racingLine';
import { ObjectMotion } from './kmp/ObjectMotion';
import { KmpInspector } from './kmp/KmpInspector';
import { KMP_VISIBILITY_KEYS, type KmpVisibilityKey, type KmpVisibilityState } from './kmp/kmpSections';
import { MaterialQuickPanel } from './material/MaterialQuickPanel';
import { MaterialInspector } from './material/MaterialInspector';
import { DetailsEmpty } from './inspector/PropertySheet';
import type { MaterialRendererScene } from './material/materialScene';
import { ModelInspector } from './model/ModelInspector';
import { collectPlaceableModels, PlaceObjectPanel } from './model/PlaceObjectPanel';
import { useModelEditing } from './model/useModelEditing';
import './model/model.css';
import './camera/camera.css';
import './visual/visual.css';
import './material/material.css';
import { Noclip3DViewport, type LitMode, type SceneReloadEvent, type TransformTool, type ViewMode, type ViewportContextHit } from './Noclip3DViewport';
import { browserObjectTitle, isBrowsableObjectChoice, type ObjectOption } from './objects/objectCatalog';
import { TrackToolsDialog, type TrackTool } from './TrackToolsDialog';
import { getObjectInspectorProfile, getObjectVariantOptions } from './objects/objectProfiles';
import { WorldOutliner } from './outliner/WorldOutliner';
import { buildOutliner, buildOutlinerLabels } from './outliner/outlinerModel';
import {
  OUTLINER_CATEGORIES,
  OUTLINER_CATEGORY_LAYERS,
  meshKey,
  parseOutlinerKey,
  placedKey,
  type OutlinerCategory,
  type OutlinerKey,
  type OutlinerVisibilityChange,
} from './outliner/types';
import { PlaytestHud } from './playtest/PlaytestHud';
import { PLAYTEST_STATUS_MESSAGE, usePlaytestSession } from './playtest/usePlaytestSession';
import './playtest/playtest.css';
import { BottomDrawer, type DrawerTabSpec } from './shell/BottomDrawer';
import { CameraActions } from './shell/CameraActions';
import { IntroShotsPanel } from './shell/IntroShotsPanel';
import { MainToolbar, TOOL_INFO, type EditorTool } from './shell/MainToolbar';
import { MenuBar, type ShellMenu } from './shell/MenuBar';
import { PlayButton } from './shell/PlayButton';
import { RightColumn } from './shell/RightColumn';
import { DockTargets } from './shell/DockTargets';
import { CommandPalette } from './shell/CommandPalette';
import { RecoveryDialog } from './shell/ShellDialog';
import { useTrackRecovery } from './state/useTrackRecovery';
import { SHOW_CATEGORIES, allCategoriesVisible, categoryForEntityId, setCategoryVisible, toggleAllCategories } from './shell/showCategories';
import { useShellLayout } from './shell/useShellLayout';
import './shell/shell.css';
import { useAssetLibrary } from './state/useAssetLibrary';
import { useCameraEditor } from './state/useCameraEditor';
import { useClipboard } from './state/useClipboard';
import { useEditorHistory } from './state/useEditorHistory';
import { useEditorShortcuts } from './state/useEditorShortcuts';
import { useKmpEditActions } from './state/useKmpEditActions';
import { useMaterialEditing } from './state/useMaterialEditing';
import { useSelection } from './state/useSelection';
import { describeSelection, entityKindOf as selectionKindOf, isMixedSelection, isSelectionEmpty } from './state/selectionModel';
import { readHiddenKeys, setKeysHidden, writeHiddenKeys } from './state/hiddenItems';
import { MixedSelectionDetails } from './inspector/MixedSelectionDetails';
import { revealDetailsCategory } from './inspector/PropertySheet';
import { useSmokeHarness } from './state/useSmokeHarness';
import { useSurfaceDrops } from './state/useSurfaceDrops';
import { useSurfaceLook, type LookScene } from './state/useSurfaceLook';
import { useTrackDataTools } from './state/useTrackDataTools';
import { useTrackDocument } from './state/useTrackDocument';
import { hasTrackChanges, useTrackExport } from './state/useTrackExport';
import { ModelStudio } from './studio/ModelStudio';
import { ModelPortDialog } from './model/ModelPortDialog';
import { applyCoursePort, isPortFile, modelFiles, type PortRequest, type ModelPort } from './model/modelPort';
import type { StudioLaunchRequest } from './studio/studioLaunch';
import type { StudioTrackBridge } from './studio/useStudioSession';
import { clearRecentTracks, readRecentTracks, rememberRecentTrack, type RecentTrack } from './topbar/recentFiles';
import { EnvironmentPanel } from './visual/EnvironmentPanel';
import { VisualDetails } from './visual/VisualDetails';
import { findArchiveBytes, readVisualArchive } from './visual/visualArchive';
import { ContextMenu, type MenuItem, type MenuSection } from './components/Menu';
import { Button, IconButton } from './components/Button';
import { ShortcutOverlay } from './components/ShortcutOverlay';
import { WelcomeOverlay } from './components/WelcomeOverlay';
import { StatusBar, useFrameRate, type StatusBarStat } from './components/StatusBar';
import { shouldToastStatus, classifyStatusMessage, splitStatusMessage } from './components/statusMessage';
import { ToastProvider, ToastViewport, useToastStore } from './components/Toast';
import { RrFeaturesContext, useRrPreference } from './rrFeatures';
import { lapPreview, previewRanges } from '../lib/rrConditions';
import { ArrowLeft, PanelRightOpen } from 'lucide-react';

/**
 * The checkpoints `entity` links to where the game can lose drivers, named as the inspector
 * names them ("checkpoint #2"), with their group when it isn't the selected checkpoint's.
 */
function checkpointLinkWarningNames(kmp: KmpDocument, entity: KmpEntity): string[] {
  const groupIndex = getPathInfo(kmp, entity)?.groupIndex;
  return checkpointLinkWarnings(kmp, entity).map((index) => {
    const target = kmp.entities.find((candidate) => candidate.section === 'CKPT' && candidate.index === index);
    if (!target) return `checkpoint #${index + 1}`;
    const targetGroup = getPathInfo(kmp, target)?.groupIndex;
    return targetGroup !== undefined && targetGroup !== groupIndex ? `${describeEntity(target)} (group ${targetGroup + 1})` : describeEntity(target);
  });
}

/** A course surface pick as the mesh-piece selection it stands for. */
function meshTargetForPick(pick: SurfacePick, nodeId: number): EditorMeshTarget {
  return {
    archivePath: COURSE_MODEL_PATH,
    modelName: pick.modelName,
    shapeIndex: pick.shapeIndex,
    drawOpIndex: pick.drawOpIndex,
    componentIndex: null,
    nodeId,
    granularity: 'shape',
  };
}

type PendingAction = { kind: 'duplicate' | 'delete'; token: number };

/**
 * The level editor. One world: track data, cameras, the track's own meshes and their materials
 * are all editable at once, and whatever is selected drives Details. The state lives in the
 * `state/` hooks and the panels are their own components; this file wires them into the shell.
 */
export function App() {
  const [rrFeatures, setRrFeatures] = useRrPreference();
  const shell = useShellLayout();
  const selection = useSelection();
  const [status, setStatus] = useState('No track loaded');
  const [transformTool, setTransformTool] = useState<TransformTool>('translate');
  const [tool, setTool] = useState<EditorTool>('select');
  const [viewMode, setViewMode] = useState<ViewMode>('normal');
  const [litMode, setLitMode] = useState<LitMode>('lit');
  const [collisionVisible, setCollisionVisible] = useState(false);
  const [gameView, setGameView] = useState(false);
  const [previewLap, setPreviewLap] = useState(0);
  const [previewPercent, setPreviewPercent] = useState(0);
  const [previewRegion, setPreviewRegion] = useState<number>();
  const [showState, setShowState] = useState<KmpVisibilityState>(allCategoriesVisible);
  const [hiddenKeys, setHiddenKeys] = useState<ReadonlySet<OutlinerKey>>(() => new Set());
  const [batchOffset] = useState<Vec3>({ x: 0, y: 0, z: 0 });
  const [fillBetweenCount, setFillBetweenCount] = useState(3);
  const [fillBetweenPanelOpen, setFillBetweenPanelOpen] = useState(false);
  const [placePanelOpen, setPlacePanelOpen] = useState(false);
  const [trackTool, setTrackTool] = useState<TrackTool | null>(null);
  const [startSmooth, setStartSmooth] = useState(false);
  const [alignObjects, setAlignObjects] = useState(false);
  const [surfaceSnap, setSurfaceSnap] = useState(true);
  const [placementObject, setPlacementObject] = useState<number | null>(null);
  const placeModelAt = useRef<Vec3 | null>(null);
  const placeObjectAt = useRef<Vec3 | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [commandsOpen, setCommandsOpen] = useState(false);
  const [dragTarget, setDragTarget] = useState(false);
  const [browserFolderRequest, setBrowserFolderRequest] = useState<{ folderId: string; token: number } | null>(null);
  const [recentTracks, setRecentTracks] = useState<RecentTrack[]>(readRecentTracks);
  /** Bumped by "Refresh track"; the viewport rebuilds its scene whenever this changes. */
  const [sceneRevision, setSceneRevision] = useState(0);
  const [refreshingTrack, setRefreshingTrack] = useState(false);
  /**
   * The Model Studio. It is a workspace over the editor, so the track editor stays mounted
   * underneath and comes back exactly as it was; `studio` is only what it opened with, plus the
   * archive it writes back into when it was opened from the track.
   */
  const [studio, setStudio] = useState<{ open: boolean; initial: { fileName: string; bytes: Uint8Array } | null; archivePath: string | null; material?: StudioLaunchRequest['material'] }>({
    open: false,
    initial: null,
    archivePath: null,
  });
  const studioTouchedTrackRef = useRef(false);
  const refreshingTrackRef = useRef(false);
  const refreshQueuedRef = useRef(false);
  const toasts = useToastStore();

  const trackDocument = useTrackDocument({ setStatus });
  const history = useEditorHistory({ selection, trackDocument, setStatus });
  trackDocument.bindHistory(history);

  const { track, trackRef, projectState, commonArchive, commonArchiveUrl, commonBrresSummaries, commonLoadStatus, courseAssetDb, objFlow } = trackDocument;
  const { selectedId, selectedIds } = selection;

  // Viewport drags keep the in-progress document out of React state, so analysis panels read the
  // pre-drag document instead of the transient preview.
  const analysisTrack = history.transientViewportEditRef.current ? history.editSessionRef.current?.track ?? track : track;
  const selected = useMemo(() => track?.kmp?.entities.find((entity) => entity.id === selectedId) ?? null, [track, selectedId]);
  const selectedEntities = useMemo(() => {
    if (!track?.kmp || selectedIds.length === 0) return [];
    const selectedSet = new Set(selectedIds);
    return track.kmp.entities.filter((entity) => selectedSet.has(entity.id));
  }, [track, selectedIds]);
  const selectedPathInfo = useMemo(() => (selected && track?.kmp ? getPathInfo(track.kmp, selected) : null), [track, selected]);
  const canBatchReplaceObjects = useMemo(
    () => selectedEntities.length > 1 && selectedEntities.every((entity) => entity.section === 'GOBJ' && entity.objectId !== undefined),
    [selectedEntities],
  );
  const fillBetweenSelection = useMemo(() => getFillBetweenSelection(selectedEntities), [selectedEntities]);
  const fillBetweenPreviewPositions = useMemo(
    () =>
      fillBetweenPanelOpen && fillBetweenSelection
        ? buildFillBetweenPositions(fillBetweenSelection.endpoints[0].position, fillBetweenSelection.endpoints[1].position, fillBetweenCount)
        : [],
    [fillBetweenCount, fillBetweenPanelOpen, fillBetweenSelection],
  );
  const cameraHeader = useMemo(() => (analysisTrack?.kmp ? getKmpCameraHeader(analysisTrack.kmp) : null), [analysisTrack]);
  const referenceCounts = useMemo(() => getReferenceCounts(analysisTrack?.kmp ?? null), [analysisTrack?.kmp]);
  const gravityRecords = useMemo(() => (track?.kmp ? gravityRecordsFromEntities(track.kmp.entities) : []), [track?.kmp]);
  const validation = useMemo(() => (analysisTrack ? validateTrack(analysisTrack, { common: commonArchive }) : []), [analysisTrack, commonArchive]);
  const areaInspectorResources = useMemo(() => getAreaInspectorResources(analysisTrack), [analysisTrack]);
  const selectedObjectProfile = useMemo(() => (selected?.section === 'GOBJ' ? getObjectInspectorProfile(selected, objFlow) : null), [objFlow, selected]);
  const validationCounts = useMemo(() => {
    const errorCount = validation.filter((item) => item.level === 'error').length;
    const warningCount = validation.filter((item) => item.level === 'warning').length + (track?.warnings.length ?? 0);
    return { errorCount, warningCount };
  }, [track?.warnings.length, validation]);
  const objectOptions = useMemo<ObjectOption[]>(() => {
    const selectedObjectId = selected?.section === 'GOBJ' ? selected.objectId ?? null : null;
    const ids = new Set<number>();
    for (const key of Object.keys(objectNamesById as Record<string, string>)) {
      const parsed = Number(key);
      if (Number.isFinite(parsed)) ids.add(parsed);
    }
    for (const entry of objFlow?.entries ?? []) ids.add(entry.objectId);
    return [...ids]
      .map((id) => {
        const flow = objFlow?.byId.get(id);
        return {
          id,
          label: browserObjectTitle({ objectId: id, name: flow?.name ?? '', resources: flow?.resources ?? '' }),
          detail: flow?.resources || flow?.name || 'Unknown object',
        };
      })
      .filter((option) => option.id === selectedObjectId || isBrowsableObjectChoice(option.id, option.label, option.detail))
      .sort((a, b) => a.label.localeCompare(b.label) || a.id - b.id);
  }, [objFlow, selected]);
  const selectedObjectVariantOptions = useMemo(
    () => (selected?.section === 'GOBJ' && selectedObjectProfile ? getObjectVariantOptions(selectedObjectProfile, objectOptions) : []),
    [objectOptions, selected, selectedObjectProfile],
  );
  const trackSummary = useMemo(() => {
    if (!track?.kmp) return null;
    return {
      entityCount: track.kmp.entities.length,
      routeCount: track.kmp.routes.length,
    };
  }, [track?.kmp]);

  const labels = useMemo(() => buildOutlinerLabels(buildOutliner({ file: track?.kmpFile ?? null, meshes: null })), [track?.kmpFile]);
  const entityLabel = useCallback((entity: KmpEntity) => labels.get(entity.id) ?? describeEntity(entity), [labels]);

  const library = useAssetLibrary({ setStatus, showToast: toasts.showToast });

  /** Bytes of one of the loaded track's archives, as loaded (mesh edits are baked on export). */
  const findTrackArchive = useCallback(
    (path: string): Uint8Array | null => {
      const entries = trackRef.current?.archiveEntries ?? [];
      const exact = entries.find((entry) => entry.type === 'file' && entry.path === path && entry.data);
      const loose = exact ?? entries.find((entry) => entry.type === 'file' && entry.path.toLowerCase().endsWith(path.replace(/^\.?\/*/, '').toLowerCase()) && entry.data);
      return loose?.data ?? null;
    },
    [trackRef],
  );

  /** A track archive, or one model out of it as a standalone `.brres`. */
  const trackAssetBytes = useCallback(
    (path: string, modelName: string | null): { fileName: string; bytes: Uint8Array } | null => {
      const archive = findTrackArchive(path);
      if (!archive) {
        toasts.showToast({ tone: 'warning', title: 'Archive not found', detail: `${path} is not in the loaded track.` });
        return null;
      }
      const fileName = path.split('/').pop() ?? path;
      if (modelName === null) return { fileName, bytes: archive };
      try {
        return { fileName: `${modelName}.brres`, bytes: extractModelBrres(archive, modelName).data };
      } catch (error) {
        toasts.showToast({ tone: 'error', title: `Could not export ${modelName}`, detail: error instanceof Error ? error.message : String(error) });
        return null;
      }
    },
    [findTrackArchive, toasts],
  );

  const editActions = useKmpEditActions({
    track,
    trackRef,
    projectState,
    objFlow,
    selection,
    history,
    setStatus,
    selected,
    selectedEntities,
    selectedPathInfo,
    canBatchReplaceObjects,
    batchOffset,
    fillBetweenSelection,
    fillBetweenCount,
    entityLabel,
  });
  const clipboard = useClipboard({ track, selected, selectedEntities, selection, history, setStatus, entityLabel });
  const { downloadExport, downloadKmp } = useTrackExport({ track, commonArchive, setStatus });

  // ------------------------------------------------------- refresh and the live scene

  /** The welcome card's "Open a track" button, File > Open and `Ctrl+O` all go through this picker. */
  const openTrackInputRef = useRef<HTMLInputElement | null>(null);
  const openTrackPicker = useCallback(() => openTrackInputRef.current?.click(), []);
  const commonInputRef = useRef<HTMLInputElement | null>(null);
  const meshInputRef = useRef<HTMLInputElement | null>(null);
  const [portRequest, setPortRequest] = useState<PortRequest | null>(null);
  const studioInputRef = useRef<HTMLInputElement | null>(null);

  /**
   * "Refresh track": rebuild the 3D viewport from the track document as it is now. Most edits reach
   * the viewport live, but some cannot (a material on a model the scene never loaded, a replaced
   * texture of a different size, a swapped archive). The camera and the selection survive it.
   */
  const refreshTrack = useCallback(() => {
    if (!trackRef.current) {
      setStatus('Open a track before refreshing the viewport.');
      return;
    }
    if (refreshingTrackRef.current) {
      refreshQueuedRef.current = true;
      return;
    }
    refreshingTrackRef.current = true;
    setRefreshingTrack(true);
    setStatus('Rebuilding the track with your edits...');
    setSceneRevision((value) => value + 1);
  }, [trackRef]);

  const onSceneReload = useCallback((event: SceneReloadEvent) => {
    if (event.phase === 'start') {
      setStatus(event.message);
      return;
    }
    refreshingTrackRef.current = false;
    if (refreshQueuedRef.current) {
      refreshQueuedRef.current = false;
      refreshTrack();
      return;
    }
    setRefreshingTrack(false);
    setStatus(event.message);
  }, [refreshTrack]);

  /** The live renderer, shared by the look and material editing. */
  const sceneRef = useRef<LookScene | null>(null);
  const [sceneVersion, setSceneVersion] = useState(0);
  const bumpSceneVersion = useCallback(() => setSceneVersion((value) => value + 1), []);

  // ------------------------------------------------------- the editors, all active at once

  const editing = useModelEditing({ track, trackRef, history, selection, setStatus });
  const cam = useCameraEditor({ track, selection, history, editActions, setStatus, validation, labels });
  const data = useTrackDataTools({
    stopPreview: cam.stopPreview,
    track,
    trackRef,
    history,
    selection,
    setStatus,
    objFlow,
    commonArchive,
    editActions,
    clipboard,
    validation,
    entityLabel,
  });
  const look = useSurfaceLook({
    track,
    trackRef,
    history,
    selection,
    setStatus,
    commonArchive,
    refreshScene: refreshTrack,
    sceneRef,
    sceneVersion,
    bumpSceneVersion,
  });
  const material = useMaterialEditing({
    track,
    trackRef,
    history,
    selection,
    setStatus,
    commonArchive,
    refreshScene: refreshTrack,
    sceneRefreshing: refreshingTrack,
    sceneRef: sceneRef as unknown as MutableRefObject<MaterialRendererScene | null>,
    pick: look.activePick,
    onMoveDrawOp: look.setActiveDrawOp,
  });
  const { onSceneLoaded } = look;
  const onVisualSceneChange = useCallback(
    (scene: unknown) => {
      sceneRef.current = (scene as LookScene | null) ?? null;
      onSceneLoaded();
      bumpSceneVersion();
    },
    [bumpSceneVersion, onSceneLoaded],
  );

  const dropOnSurface = useSurfaceDrops({
    trackRef,
    commonArchive,
    history,
    sceneRef,
    refreshScene: refreshTrack,
    setStatus,
    onDropped: (pick) => {
      if (pick.kind === 'course') editing.selectMeshes([meshTargetForPick(pick, editing.meshByDrawOp.get(pick.drawOpIndex)?.nodeId ?? 0)]);
      if (pick.kind === 'object' && pick.objectEntityId) selection.selectOnly(pick.objectEntityId);
      look.pickSurface(pick);
      shell.setSideTab('details');
    },
  });

  // ------------------------------------------------------- one selection

  // Track data, cameras, meshes and placed models are one selection: a plain click replaces it,
  // Ctrl/Shift add any kind to it. `look.surface` is the clicked surface whose material Details
  // shows; it follows the selection.
  const selectionState = selection.state;
  const { pickSurface } = look;
  const meshSelectionCount = selectionState.meshes.length + selectionState.placedIds.length;
  const hasEntitySelection = selectedIds.length > 0 || selectedId !== null;

  const meshPick = useCallback(
    (target: EditorMeshTarget): SurfacePick | null => {
      const mesh = editing.meshByDrawOp.get(target.drawOpIndex);
      if (!mesh) return null;
      return {
        source: 'track',
        archivePath: target.archivePath,
        kind: 'course',
        modelName: mesh.modelName,
        drawOpIndex: mesh.drawOpIndex,
        shapeIndex: mesh.shapeIndex,
        shapeName: mesh.shapeName,
        materialIndex: -1,
        materialName: mesh.materialName,
        hitPoint: { x: 0, y: 0, z: 0 },
        approximate: true,
      };
    },
    [editing.meshByDrawOp],
  );

  useEffect(() => {
    const surface = look.surface;
    const active = selectionState.meshes.at(-1);
    if (active) {
      if (surface?.kind !== 'course' || surface.drawOpIndex !== active.drawOpIndex) pickSurface(meshPick(active));
      return;
    }
    if (!surface || (surface.kind === 'skybox' && isSelectionEmpty(selectionState))) return;
    if (surface.kind === 'object' && surface.objectEntityId === selectionState.primary) return;
    if (surface.kind === 'placed' && surface.placedMeshId && selectionState.placedIds.includes(surface.placedMeshId)) return;
    pickSurface(null);
  }, [look.surface, meshPick, pickSurface, selectionState]);

  /** Selects meshes (from the Outliner or a right-click) and shows the last one's material. */
  const selectMeshTargets = useCallback(
    (targets: EditorMeshTarget[], additive = false) => {
      editing.selectMeshes(targets, additive);
      const last = targets[targets.length - 1];
      if (last && (look.surface?.kind !== 'course' || look.surface.drawOpIndex !== last.drawOpIndex)) pickSurface(meshPick(last));
    },
    [editing, look.surface, meshPick, pickSurface],
  );

  const clearAllSelection = useCallback(() => {
    selection.clear();
    pickSurface(null);
    look.closeTexture();
  }, [look, pickSurface, selection]);

  const onSurfacePick = useCallback<SurfacePickingOptions['onPick']>(
    (pick, options) => {
      const additive = options?.additive ?? false;
      if (!pick) {
        if (!additive && !options?.meshHandled) pickSurface(null);
        return;
      }
      if (pick.kind === 'course') {
        const meshes = selection.stateRef.current.meshes;
        if (options?.meshHandled) {
          if (meshes.at(-1)?.drawOpIndex !== pick.drawOpIndex) return;
        } else {
          const target = meshTargetForPick(pick, editing.meshByDrawOp.get(pick.drawOpIndex)?.nodeId ?? 0);
          const rest = meshes.filter((mesh) => mesh.drawOpIndex !== pick.drawOpIndex);
          editing.selectMeshes(!additive ? [target] : rest.length < meshes.length ? rest : [...meshes, target], additive);
        }
      } else if (pick.kind === 'placed' && pick.placedMeshId) {
        editing.selectPlaced(pick.placedMeshId, additive);
      } else if (pick.kind === 'skybox') {
        if (additive) return;
        selection.clear();
      }
      pickSurface(pick);
    },
    [editing, pickSurface, selection],
  );

  const selectedCamera = selected?.section === 'CAME' && selectedIds.length === 1 && meshSelectionCount === 0 ? selected : null;
  const hasMeshSelection = meshSelectionCount > 0;
  const hasAnySelection = !isSelectionEmpty(selectionState) || look.surface !== null;
  const mixedSelection = isMixedSelection(selectionState);

  // Selecting something brings Details forward when World is in front, so the click shows something.
  const { setSideTab } = shell;
  const sideTab = shell.layout.sideTab;
  useEffect(() => {
    if (!isSelectionEmpty(selectionState) && sideTab === 'world') setSideTab('details');
    // Only a new selection does this, not switching to World with something selected.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionState]);

  // Selecting a camera brings its timeline forward.
  const { showDrawerTab } = shell;
  useEffect(() => {
    if (!shell.drawerOpen || shell.layout.drawerTab !== 'content') placeObjectAt.current = null;
  }, [shell.drawerOpen, shell.layout.drawerTab]);
  useEffect(() => {
    if (selectedCamera) showDrawerTab('timeline');
    // Only when a different camera is picked, not on every edit of the same one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCamera?.id]);

  useEffect(() => {
    if (!fillBetweenSelection) setFillBetweenPanelOpen(false);
  }, [fillBetweenSelection]);

  // A new track starts in the Select tool, with what was hidden in it earlier this session.
  useEffect(() => {
    if (selected?.section === 'GOBJ') setPlacementObject(selected.objectId ?? null);
  }, [selectedId, selected?.objectId]);
  const sessionTrackKey = track?.sourceId ?? track?.fileName ?? null;
  useEffect(() => {
    setTool('select');
    setGameView(false);
    setPlacementObject(null);
    setPreviewLap(0);
    setPreviewPercent(0);
    setPreviewRegion(undefined);
    setShowState(allCategoriesVisible());
    setPlacePanelOpen(false);
    setTrackTool(null);
    setStartSmooth(false);
    placeObjectAt.current = null;
    placeModelAt.current = null;
    setFillBetweenPanelOpen(false);
    setHiddenKeys(readHiddenKeys(sessionTrackKey));
    data.setLinkSection(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.archiveLayout, track?.sourceId, track?.fileName]);
  useEffect(() => writeHiddenKeys(sessionTrackKey, hiddenKeys), [hiddenKeys, sessionTrackKey]);

  // ------------------------------------------------------- selection-wide actions

  /** Delete, Duplicate and Move act on the whole selection, whatever it holds, as one undo step. */
  const asOneStep = useCallback(
    (run: () => void) => {
      history.beginEditSession();
      try {
        run();
      } finally {
        history.endEditSession();
      }
    },
    [history],
  );

  const deleteSelection = useCallback((): boolean => {
    const entities = hasEntitySelection;
    const meshes = hasMeshSelection;
    if (!entities && !meshes) return false;
    if (entities && !meshes && selectedCamera && selectedIds.length <= 1) {
      editActions.deleteCameraEntry(selectedCamera.index);
      return true;
    }
    if (entities && !meshes) {
      editActions.deleteSelectedEntity();
      return true;
    }
    if (meshes && !entities) {
      editing.deleteSelection();
      return true;
    }
    // Track data first: its edit reads the render's document, the mesh edit the newest one.
    asOneStep(() => {
      editActions.deleteSelectedEntity();
      editing.deleteSelection();
    });
    setStatus(`Deleted ${describeSelection(selectionState, selectionKindOf)}.`);
    return true;
  }, [asOneStep, editActions, editing, hasEntitySelection, hasMeshSelection, selectedCamera, selectedIds.length, selectionState]);

  const duplicateSelection = useCallback((): boolean => {
    const entities = hasEntitySelection;
    const meshes = hasMeshSelection;
    if (!entities && !meshes) return false;
    if (entities && !meshes && selectedCamera && selectedIds.length <= 1) {
      editActions.duplicateCameraEntry(selectedCamera.index);
      return true;
    }
    if (entities && !meshes) {
      clipboard.duplicateSelectedEntity();
      return true;
    }
    if (meshes && !entities) {
      editing.duplicateSelection();
      return true;
    }
    asOneStep(() => {
      clipboard.duplicateSelectedEntity();
      editing.duplicateSelection();
    });
    setStatus(`Duplicated ${describeSelection(selectionState, selectionKindOf)}.`);
    return true;
  }, [asOneStep, clipboard, editActions, editing, hasEntitySelection, hasMeshSelection, selectedCamera, selectedIds.length, selectionState]);

  const selectAll = useCallback(() => {
    const ids = (track?.kmp?.entities ?? []).filter((entity) => entity.section !== 'STGI').map((entity) => entity.id);
    const meshes = (editing.meshList?.meshes ?? []).flatMap((mesh) => editing.targetForDrawOp(mesh.drawOpIndex) ?? []);
    const placedIds = editing.placedObjects.map((mesh) => mesh.id);
    selection.setSelection({ ids, primary: ids.at(-1) ?? null, meshes, placedIds });
    setStatus(`Selected ${ids.length + meshes.length + placedIds.length} items.`);
  }, [editing, selection, track?.kmp]);

  /** Focus (F): frames everything selected, from Details, the Outliner, menus or the keyboard. */
  const { frame } = data;
  const focusSelection = useCallback(() => {
    const state = selection.stateRef.current;
    if (isSelectionEmpty(state)) {
      setStatus('Select something to focus on it.');
      return;
    }
    frame({ entityIds: state.ids, meshes: state.meshes, placedIds: state.placedIds });
  }, [frame, selection.stateRef]);

  const openTrackSettings = useCallback(() => {
    shell.setSideTab('world');
    // The World tab mounts first, then the category opens and scrolls into view.
    window.setTimeout(() => revealDetailsCategory('Track settings'), 0);
  }, [shell]);

  // Outliner menu actions act on the rows they were opened on: select those first, act once that
  // selection has rendered.
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  useEffect(() => {
    if (!pendingAction) return;
    setPendingAction(null);
    if (pendingAction.kind === 'delete') deleteSelection();
    else duplicateSelection();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAction?.token]);

  // ------------------------------------------------------- tools

  const changeTool = useCallback(
    (next: EditorTool) => {
      setTool(next);
      setStartSmooth(false);
      data.setLinkSection(null);
      if (next !== 'select') setGameView(false);
      if (next === 'path') setStatus(data.drawPathTarget);
      else if (next === 'checkpoint') setStatus(TOOL_INFO.checkpoint.hint);
    },
    [data.drawPathTarget, data.setLinkSection],
  );

  function chooseTransform(next: TransformTool) {
    changeTool('select');
    setGameView(false);
    setTransformTool(next);
  }

  function toggleGameView() {
    changeTool('select');
    setGameView((value) => !value);
  }

  // ------------------------------------------------------- show categories and hiding

  const trackModelHidden = look.displayModels.some((model) => model.kind === 'course') && look.displayModels.filter((model) => model.kind === 'course').every((model) => !model.visible);
  const hiddenCategories = useMemo(() => {
    const hidden = new Set<OutlinerCategory>();
    for (const category of OUTLINER_CATEGORIES) {
      const layers = OUTLINER_CATEGORY_LAYERS[category];
      if (layers.length > 0 && layers.every((layer) => !showState[layer])) hidden.add(category);
    }
    if (trackModelHidden) hidden.add('trackModel');
    return hidden;
  }, [showState, trackModelHidden]);

  const setLayerVisible = useCallback((key: KmpVisibilityKey, visible: boolean) => setShowState((current) => setCategoryVisible(current, key, visible)), []);

  const setTrackModelVisible = useCallback(
    (visible: boolean) => {
      for (const model of look.displayModels) if (model.kind === 'course') look.setModelVisible(model.archivePath, visible);
    },
    [look],
  );

  /**
   * The Outliner eye and H hide things in the viewport only, as in Unreal: nothing about the track
   * changes and export is unaffected. Hidden things cannot be picked. Remembered for the session.
   */
  const changeVisibility = useCallback(
    (change: OutlinerVisibilityChange) => {
      for (const category of change.categories) {
        if (category === 'trackModel') setTrackModelVisible(change.visible);
        for (const layer of OUTLINER_CATEGORY_LAYERS[category]) setLayerVisible(layer, change.visible);
      }
      if (change.keys.length > 0) setHiddenKeys((current) => setKeysHidden(current, change.keys, !change.visible));
    },
    [setLayerVisible, setTrackModelVisible],
  );

  /** Every Outliner key in the selection. */
  const selectionKeys = useCallback((): OutlinerKey[] => {
    const state = selection.stateRef.current;
    return [...state.ids, ...state.meshes.map((target) => meshKey(target.drawOpIndex)), ...state.placedIds.map((id) => placedKey(id))];
  }, [selection.stateRef]);

  /** H: hides everything selected. */
  const hideSelection = useCallback((): boolean => {
    const keys = selectionKeys().filter((key) => !key.startsWith('STGI'));
    if (keys.length === 0) return false;
    setHiddenKeys((current) => setKeysHidden(current, keys, true));
    setStatus(`Hid ${describeSelection(selection.stateRef.current, selectionKindOf)}. Alt+H shows everything again.`);
    return true;
  }, [selection.stateRef, selectionKeys]);

  /** Alt+H: shows every hidden thing and every category again. */
  const unhideAll = useCallback((): boolean => {
    setHiddenKeys(new Set());
    setShowState(allCategoriesVisible());
    setTrackModelVisible(true);
    setStatus('Showing everything again.');
    return true;
  }, [setTrackModelVisible]);

  const previewRules = useMemo(() => {
    if (!rrFeatures || !track?.kmp) return null;
    const rules = { objects: hasRrConditionFile(track, 'enable.cobj'), routes: hasRrConditionFile(track, 'enable.rgrp') };
    return rules.objects || rules.routes ? { ...rules, ...previewRanges(track.kmp, rules) } : null;
  }, [rrFeatures, track]);
  const region = previewRegion !== undefined && previewRules?.regions.includes(previewRegion) ? previewRegion : previewRules?.initial;
  const preview = useMemo(() => track?.kmp && previewRules
    ? lapPreview(track.kmp, previewLap, previewRules, previewPercent, region) : null,
  [track?.kmp, previewRules, previewLap, previewPercent, region]);
  const currentLap = preview?.lap ?? 0;
  useEffect(() => {
    if (previewLap !== currentLap) setPreviewLap(currentLap);
    if (!currentLap) {
      setPreviewPercent(0);
      setPreviewRegion(undefined);
    }
  }, [previewLap, currentLap]);
  const hiddenEntityIds = useMemo(() => new Set([...hiddenKeys].filter((key) => parseOutlinerKey(key).kind === 'entity')), [hiddenKeys]);
  const previewHiddenIds = useMemo(() => preview?.hidden.size
    ? new Set([...hiddenEntityIds, ...preview.hidden]) : hiddenEntityIds, [hiddenEntityIds, preview]);
  /** The document's mesh edits plus the view-only hides, which is what the viewport draws. */
  const viewportMeshEdits = useMemo(() => {
    let edits = track?.meshEdits ?? [];
    for (const key of hiddenKeys) {
      const ref = parseOutlinerKey(key);
      if (ref.kind !== 'mesh') continue;
      const target = editing.targetForDrawOp(ref.drawOpIndex);
      if (target) edits = upsertMeshEdit(edits, target, { visible: false });
    }
    return edits;
  }, [editing, hiddenKeys, track?.meshEdits]);
  const viewportPlacedMeshes = useMemo(
    () => editing.placedObjects.map((mesh) => ((trackModelHidden || hiddenKeys.has(placedKey(mesh.id))) && mesh.visible ? { ...mesh, visible: false } : mesh)),
    [editing.placedObjects, hiddenKeys, trackModelHidden],
  );
  const visibleMeshSelection = useMemo(() => trackModelHidden ? [] : editing.selection.filter((target) => {
    const edit = findMeshEdit(viewportMeshEdits, target);
    return !hiddenKeys.has(meshKey(target.drawOpIndex)) && !edit?.deleted && edit?.visible !== false;
  }), [editing.selection, hiddenKeys, trackModelHidden, viewportMeshEdits]);
  const placedTransform = useMemo(() => {
    const mesh = editing.activePlaced;
    if (!mesh?.visible || mixedSelection || trackModelHidden || hiddenKeys.has(placedKey(mesh.id))) return null;
    const baseCenter = (mesh.sourceShape && sceneRef.current?.getEditorMeshComponentBounds?.(mesh.sourceShape, false)?.center) ?? { x: 0, y: 0, z: 0 };
    const { translation, rotation, scale } = mesh.transform;
    return {
      id: mesh.id,
      label: mesh.label ?? mesh.sourcePath,
      position: { x: baseCenter.x + translation.x, y: baseCenter.y + translation.y, z: baseCenter.z + translation.z },
      rotation, scale,
      rendererTarget: { kind: 'placed' as const, id: mesh.id, baseCenter },
    };
  }, [editing.activePlaced, sceneVersion, hiddenKeys, mixedSelection, trackModelHidden]);

  // ------------------------------------------------------- unsaved changes and export

  const { savedTrack, setSavedTrack } = trackDocument;
  const recovery = useTrackRecovery(track, savedTrack, trackDocument.smokeMode, toasts.showToast);
  const unsavedChanges = hasTrackChanges(track, savedTrack) || material.pending || look.env.hasDraft;
  useEffect(() => {
    if (!unsavedChanges) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsavedChanges]);

  function openTrackFiles(files: FileList | null) {
    const file = files?.[0];
    if (!file || studio.open || playtest.active) return;
    if (files && Array.from(files).some(isPortFile)) {
      setPortRequest({ files: Array.from(files), mode: track ? 'place' : 'library' });
      return;
    }
    if (!/\.szs$/i.test(file.name)) {
      setStatus('Open an .szs track here. Drop models into the Content Browser or images onto a texture.');
      return;
    }
    if (unsavedChanges && !window.confirm(`Open ${file.name} and discard the changes you haven't exported?`)) return;
    material.flush();
    void trackDocument.openFiles(files);
  }

  const exportTrackDocument = useCallback(() => {
    history.endEditSession();
    material.flush();
    look.env.commit('Applied world settings.');
    const exported = downloadExport(trackRef.current);
    if (exported) setSavedTrack(trackRef.current);
    return exported;
  }, [downloadExport, history, look.env, material, setSavedTrack, trackRef]);

  const playtestLayout = useMemo(() => ({ setDocksHidden: shell.setDocksHidden }), [shell.setDocksHidden]);
  const playtest = usePlaytestSession({
    track,
    retroRewind: rrFeatures,
    commonArchive,
    commonArchiveUrl,
    layout: playtestLayout,
    showToast: toasts.showToast,
  });

  function startPlaytest(point?: Vec3) {
    if (playtest.disabledReason) {
      setStatus(playtest.disabledReason);
      return;
    }
    const camera = point && cam.viewportApiRef.current?.getFreeCameraPose();
    const yaw = camera ? Math.atan2(camera.target.x - camera.position.x, camera.target.z - camera.position.z) * 180 / Math.PI : 0;
    cam.stopPreview();
    material.flush();
    const up = point && rrFeatures ? sampleGravity(gravityRecords, point)?.up : undefined;
    playtest.start(point ? {
      x: point.x + 45 * (up?.x ?? 0), y: point.y + 45 * (up?.y ?? 1), z: point.z + 45 * (up?.z ?? 0), yaw,
    } : undefined);
  }

  // ------------------------------------------------------------------ Model Studio

  /**
   * Opens the Model Studio. With no argument it opens on the demo character; with a track archive
   * path it opens that archive and wires its edits back into this track document, so they land in
   * the same undo history and are in the bytes Export writes.
   */
  const openModelStudio = useCallback(
    (request?: StudioLaunchRequest) => {
      if (request?.file) {
        setStudio({ open: true, initial: request.file, archivePath: null });
        return;
      }
      const path = request?.trackArchivePath;
      if (!path) {
        setStudio({ open: true, initial: null, archivePath: null });
        return;
      }
      // The renderer names archives with noclip's `./` prefix and the track document stores them
      // without it, so the studio is given the document's own spelling.
      const entry = trackRef.current && resolveArchiveBytes(trackRef.current, commonArchive, path);
      if (!entry) {
        setStatus(`${path} is not in the loaded track, so it cannot be opened in the Model Studio.`);
        return;
      }
      studioTouchedTrackRef.current = false;
      setStudio({
        open: true,
        initial: { fileName: entry.path.split('/').pop() ?? entry.path, bytes: entry.bytes },
        archivePath: entry.path,
        material: request?.material,
      });
    },
    [commonArchive, trackRef],
  );

  const openModelInStudioFromFiles = useCallback((files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    void file.arrayBuffer().then((buffer) => {
      setStudio({ open: true, initial: { fileName: file.name, bytes: new Uint8Array(buffer) }, archivePath: null });
    });
  }, []);

  const editPick = look.activePick && look.readOnlyReason === null ? look.activePick : null;
  const [materialFocus, setMaterialFocus] = useState<string | null>(null);
  const surfaceKey = editPick && !mixedSelection && !look.texture
    ? JSON.stringify([track?.fileName, editPick.archivePath, editPick.objectEntityId, editPick.modelName, editPick.shapeIndex])
    : null;
  const editingMaterial = materialFocus !== null && materialFocus === surfaceKey;
  useEffect(() => {
    if (!editingMaterial) setMaterialFocus(null);
  }, [editingMaterial]);
  const duplicateMaterial = useCallback((source: MaterialCopySource) => {
    if (source === editPick) source = material.flushSurface() ?? source;
    else material.flush();
    const current = trackRef.current;
    if (!current) return null;
    try {
      const { track: next, ...copy } = copyTrackMaterial(current, commonArchive, source);
      history.applyArchiveChange(next, refreshTrack);
      if (copy.drawOpIndex !== undefined) {
        refreshTrack();
        setStatus('This surface now has its own material. Texture files are still shared.');
      } else {
        setStatus('Material duplicated. Drag the selected copy onto a surface or double-click to edit it.');
      }
      return copy;
    } catch (error) {
      toasts.showToast({ tone: 'error', title: 'Could not duplicate this material', detail: error instanceof Error ? error.message : String(error) });
      return null;
    }
  }, [editPick, material, trackRef, commonArchive, history, refreshTrack, toasts]);
  const openMaterialEditor = useCallback(() => {
    if (!surfaceKey) {
      setStatus('Click a surface of the track first, then open its material.');
      return;
    }
    setSideTab('details');
    setMaterialFocus(surfaceKey);
  }, [surfaceKey, setSideTab]);
  const openMaterialStudio = useCallback(() => {
    if (!editPick) return;
    const { archivePath, modelName, materialName, drawOpIndex } = material.flushSurface() ?? editPick;
    openModelStudio({ trackArchivePath: archivePath, material: { modelName, materialName, drawOpIndex } });
  }, [editPick, material, openModelStudio]);

  const studioTrackBridge = useMemo<StudioTrackBridge | null>(() => {
    if (!studio.open || studio.archivePath === null || !track || !studio.initial) return null;
    return {
      origin: { kind: 'track', archivePath: studio.archivePath, trackName: track.fileName },
      bytes: studio.initial.bytes,
      commit: (bytes, message, remap) => {
        const current = trackRef.current;
        if (!current || studio.archivePath === null) return;
        studioTouchedTrackRef.current = true;
        const local = ensureTrackLocalArchive(current, commonArchive, studio.archivePath);
        let updated = replaceArchiveFile(local.track, local.path, bytes);
        let meshes = selection.stateRef.current.meshes;
        if (remap) for (const change of [remap, ...(remap.additional ?? [])]) {
          updated = remapDrawOpIndices(updated, local.path, change.modelName, change.indexMap, change.shapeChanges);
          meshes = meshes.map(drawOpRemapper(local.path, change.modelName, change.indexMap, change.shapeChanges));
        }
        history.applyArchiveChange(updated, refreshTrack, meshes);
        setStatus(message);
      },
    };
  }, [commonArchive, history, refreshTrack, selection.stateRef, studio.archivePath, studio.initial, studio.open, track, trackRef]);

  const closeModelStudio = useCallback(() => {
    setStudio({ open: false, initial: null, archivePath: null });
    if (!studioTouchedTrackRef.current) return;
    studioTouchedTrackRef.current = false;
    // The viewport still shows the archive as it was before the studio rewrote it.
    refreshTrack();
  }, [refreshTrack]);

  // ------------------------------------------------------------------ Add

  /** Where a new thing goes: the track surface under the middle of the view. */
  const placementPoint = useCallback((): Vec3 | null => {
    const point = cam.viewportApiRef.current?.pickCenterPoint() ?? null;
    if (!point) setStatus('The viewport is not ready yet.');
    return point;
  }, [cam.viewportApiRef]);

  const addAtViewCentre = useCallback(
    (add: (position: Vec3) => void) => {
      const point = placementPoint();
      if (point) add(point);
    },
    [placementPoint],
  );

  const browserActions = useMemo<ContentBrowserActions>(
    () => ({
      importLibraryFiles: (files) => {
        if (files.some(isPortFile)) {
          setPortRequest({ files, mode: 'library' });
          return;
        }
        void library.importFiles(files).then((added) => {
          if (added.length > 0) setStatus(`Added ${added.length === 1 ? added[0].name : `${added.length} models`} to My Assets.`);
        });
      },
      removeLibraryAsset: (id) => void library.remove(id),
      renameLibraryAsset: (id, name) => void library.rename(id, name),
      exportLibraryAsset: (id) => {
        const asset = library.get(id);
        if (asset) downloadBytes(asset.fileName, asset.bytes);
      },
      exportTrackAsset: (path, modelName) => {
        const result = trackAssetBytes(path, modelName);
        if (!result) return;
        downloadBytes(result.fileName, result.bytes);
        setStatus(`Exported ${result.fileName} (${result.bytes.length.toLocaleString()} bytes).`);
      },
      saveTrackAssetToLibrary: (path, modelName) => {
        const result = trackAssetBytes(path, modelName);
        if (!result) return;
        void library.importBytes(result.fileName, result.bytes).then((record) => {
          if (record) setStatus(`Saved ${record.name} to My Assets.`);
        });
      },
      chooseObject: (objectId) => {
        if (selection.selectedIdRef.current && !selection.selectedIdRef.current.startsWith('GOBJ-')) clearAllSelection();
        setTool('select');
        setPlacementObject(objectId);
        setStatus('Alt-click the track to place this object. Alt-drag an object to copy it.');
      },
      placeObject: (objectId) => {
        setPlacementObject(objectId);
        const point = placeObjectAt.current;
        placeObjectAt.current = null;
        if (point) editActions.addObject(objectId, point, alignObjects);
        else addAtViewCentre((center) => editActions.addObject(objectId, center, alignObjects));
      },
      placeMarker: (section) => addAtViewCentre((point) => editActions.addKmpPoint(section, point)),
      placeLibraryAsset: (assetId) => {
        const asset = library.get(assetId);
        if (!asset) return;
        addAtViewCentre((point) => editing.placeObject({ sourcePath: libraryAssetSourcePath(asset), label: asset.name, data: asset.bytes }, point));
      },
      selectPlacedObjects: (objectIds) => {
        const wanted = new Set(objectIds);
        const ids = (trackRef.current?.kmp?.entities ?? [])
          .filter((entity) => entity.section === 'GOBJ' && entity.objectId !== undefined && wanted.has(entity.objectId))
          .map((entity) => entity.id);
        selection.applySelection(ids, ids.at(-1) ?? null);
        setStatus(ids.length > 0 ? `Selected ${ids.length} placed ${ids.length === 1 ? 'object' : 'objects'}.` : 'None of these are placed on the track.');
      },
      duplicateMaterial,
      openMaterial: ({ archivePath, modelName, materialIndex }) => {
        material.flush();
        const bytes = findArchiveBytes(trackRef.current, archivePath);
        if (!bytes) {
          openModelStudio({ trackArchivePath: archivePath });
          return;
        }
        void readVisualArchive(archivePath, bytes).then(
          (info) => {
            const materialName = info.models.find((model) => model.name === modelName)?.materials.find((entry) => entry.index === materialIndex)?.name;
            openModelStudio({ trackArchivePath: archivePath, material: materialName ? { modelName, materialName } : undefined });
          },
          () => openModelStudio({ trackArchivePath: archivePath }),
        );
      },
      openModel: ({ archivePath }) => {
        material.flush();
        openModelStudio({ trackArchivePath: archivePath });
      },
    }),
    [addAtViewCentre, alignObjects, clearAllSelection, duplicateMaterial, editActions, editing, library, material, openModelStudio, selection, trackAssetBytes, trackRef],
  );

  const placeableAssets = useMemo(() => (placePanelOpen ? collectPlaceableModels(commonArchive) : []), [commonArchive, placePanelOpen]);

  const importMeshFiles = useCallback(
    (files: FileList | null) => {
      const file = files?.[0];
      if (!file) return;
      if (files && Array.from(files).some(isPortFile)) {
        setPortRequest({ files: Array.from(files), mode: trackRef.current ? 'place' : 'library' });
        return;
      }
      void file.arrayBuffer().then(async (buffer) => {
        const record = await library.importBytes(file.name, new Uint8Array(buffer));
        if (!record) return;
        const point = cam.viewportApiRef.current?.pickCenterPoint() ?? undefined;
        editing.placeObject({ sourcePath: libraryAssetSourcePath(record), label: record.name, data: record.bytes }, point);
      });
    },
    [cam.viewportApiRef, editing, library, trackRef],
  );

  async function applyModelPort(port: ModelPort) {
    material.flush();
    if (port.mode === 'place' || port.mode === 'library') {
      const record = await library.importBytes(port.name, port.bytes);
      if (!record) throw new Error('Could not save this model in My Assets.');
      if (port.mode === 'place') {
        editing.placeObject({ sourcePath: libraryAssetSourcePath(record), label: record.name, data: record.bytes },
          cam.viewportApiRef.current?.pickCenterPoint() ?? undefined);
      } else {
        shell.showDrawerTab('content');
        setBrowserFolderRequest(current => ({ folderId: 'library', token: (current?.token ?? 0) + 1 }));
      }
      setStatus('Added ' + record.name + ' to My Assets.');
      return;
    }
    const current = trackRef.current;
    if (!current) throw new Error('Open the destination track first.');
    const next = await applyCoursePort(current, port);
    if (trackRef.current !== current) throw new Error('Track changed during conversion. Check the destination and try again.');
    history.applyArchiveChange(next, refreshTrack, []);
    clearAllSelection();
    refreshTrack();
    setStatus((port.mode === 'merge' ? 'Merged ' : 'Replaced track model with ') + port.name +
      (port.collision ? ' and updated collision.' : '. Collision is unchanged.'));
  }

  const canEditTrack = track?.kmp != null;
  const addItem = (id: string, label: string, icon: ReactElement, run: () => void, disabledReason?: string): MenuItem => ({
    id,
    label,
    icon,
    disabled: !canEditTrack || disabledReason !== undefined,
    disabledReason: !canEditTrack ? 'Open a track first' : disabledReason,
    onSelect: run,
  });
  /** The Add list; `at` places things there (a right-click) instead of at the view centre. */
  function chooseObjectAt(at: Vec3 | null) {
    placeObjectAt.current = at;
    shell.showDrawerTab('content');
    setBrowserFolderRequest((current) => ({ folderId: 'objects', token: (current?.token ?? 0) + 1 }));
    setStatus(at ? 'Double-click an object to place it at the chosen point.' : 'Drag an object onto the track or pick one and Alt-click to place it.');
  }

  const buildAddSections = (at: Vec3 | null): MenuSection[] => {
    const place = (add: (position: Vec3) => void) => (at ? add(at) : addAtViewCentre(add));
    return [
      {
        id: 'objects',
        items: [
          addItem('object', 'Object…', <Shapes size={14} />, () => chooseObjectAt(at)),
        ],
      },
      {
        id: 'race',
        title: 'Race',
        items: [
          addItem('start', 'Start position', <Flag size={14} />, () => place((point) => editActions.addKmpPoint('KTPT', point))),
          addItem('checkpoint', 'Checkpoint', <Square size={14} />, () => place((point) => editActions.addKmpPoint('CKPT', point))),
          addItem('respawn', 'Respawn point', <MapPin size={14} />, () => place((point) => editActions.addKmpPoint('JGPT', point))),
          addItem('battle', 'Battle finish point', <Flag size={14} />, () => place((point) => editActions.addKmpPoint('MSPT', point))),
          addItem('driver', 'Driver route', <RouteIcon size={14} />, () => place((point) => data.graph.startPathGroup('ENPT', point))),
          addItem('item', 'Item route', <Spline size={14} />, () => place((point) => data.graph.startPathGroup('ITPT', point))),
          addItem('object-route', 'Object route', <Spline size={14} />, () => place((point) => editActions.addKmpPoint('POTI', point))),
        ],
      },
      {
        id: 'world',
        title: 'World',
        items: [
          addItem('area', 'Area', <LayoutGrid size={14} />, () => place((point) => editActions.addKmpPoint('AREA', point))),
          ...(rrFeatures ? [addItem('gravity', 'Gravity field', <Magnet size={14} />, () => place((point) => editActions.addGravityField(point)))] : []),
          addItem('cannon', 'Cannon target', <Target size={14} />, () => place((point) => editActions.addKmpPoint('CNPT', point))),
          addItem('camera', 'Camera from this view', <Video size={14} />, () => cam.addCameraHere()),
        ],
      },
      {
        id: 'models',
        title: 'Track model',
        items: [
          addItem('game-model', 'Model from the game…', <Box size={14} />, () => {
            placeModelAt.current = at;
            setPlacePanelOpen(true);
          }, commonArchive ? undefined : 'The game files are still loading'),
          addItem('import-mesh', 'Import a model file…', <FileUp size={14} />, () => meshInputRef.current?.click()),
        ],
      },
    ];
  };
  const addSections = buildAddSections(null);

  const openTrackTool = (next: TrackTool) => {
    material.flush();
    setTrackTool(next);
  };
  const routeTools = [
    { id: 'racing-line', label: 'Generate race paths…', disabled: !track?.kmpFile?.routes.length, disabledReason: 'Draw a looping route first', onSelect: () => openTrackTool('line') },
    { id: 'scatter', label: 'Distribute objects along a route…', disabled: !track?.kmpFile?.routes.length, disabledReason: 'Draw a route first', onSelect: () => openTrackTool('scatter') },
  ];
  const snapObjects = {
    id: 'align-selection', label: 'Snap and align selected objects', disabled: !track?.kcl || !selectedEntities.some(e => e.section === 'GOBJ'),
    disabledReason: 'Select objects on a track with collision', onSelect: editActions.snapAndAlign,
  };
  const replaceObjects = { id: 'replace-objects', label: 'Replace objects…', disabled: !track?.kmpFile?.objects.length, onSelect: () => openTrackTool('objects') };
  const toolSections: MenuSection[] = [
    {
      id: 'tools',
      items: (['select', 'path', 'checkpoint'] as const).map((value) => ({
        id: value,
        label: TOOL_INFO[value].label,
        icon: TOOL_INFO[value].icon,
        shortcut: TOOL_INFO[value].shortcut,
        checked: tool === value && !(value === 'path' && startSmooth),
        disabled: value !== 'select' && !canEditTrack,
        disabledReason: 'Open a track first',
        onSelect: () => changeTool(value),
      })),
    },
    {
      id: 'route-tools',
      title: 'Routes and objects',
      items: [
        {
          id: 'smooth-route', label: 'Draw a new smooth route', checked: tool === 'path' && startSmooth, disabled: !canEditTrack,
          onSelect: () => {
            changeTool('path');
            setStartSmooth(true);
            setLayerVisible('POTI_OBJECT', true);
            setStatus('Click to start a smooth route. Add more points, then select a point to adjust its handles.');
          },
        },
        ...routeTools,
        { id: 'align-new', label: 'Align objects to the surface when placing or dragging', checked: alignObjects, disabled: !track?.kcl, onSelect: () => setAlignObjects(value => !value) },
        snapObjects,
      ],
    },
    {
      id: 'connect',
      title: 'Connect groups',
      items: (
        [
          ['ENPT', 'Driver routes'],
          ['ITPT', 'Item routes'],
          ['CKPT', 'Checkpoints'],
        ] as const
      ).map(([section, label]) => ({
        id: `link-${section}`,
        label: `Connect ${label.toLowerCase()}`,
        icon: <CircleDot size={14} />,
        checked: data.linkSection === section,
        disabled: !canEditTrack,
        disabledReason: 'Open a track first',
        onSelect: () => {
          setTool('select');
          setGameView(false);
          setLayerVisible(section, true);
          data.setLinkSection(data.linkSection === section ? null : section);
        },
      })),
    },
    {
      id: 'helpers',
      title: 'Show',
      items: [
        { id: 'group-colours', label: 'Colour routes by group', checked: data.pathGroupColors, onSelect: () => data.setPathGroupColors(!data.pathGroupColors) },
        { id: 'corridor', label: 'Checkpoint corridor', checked: data.checkpointCorridor, onSelect: () => data.setCheckpointCorridor(!data.checkpointCorridor) },
      ],
    },
  ];

  // ------------------------------------------------------------------ context menu

  const [contextMenu, setContextMenu] = useState<{ hit: ViewportContextHit; x: number; y: number } | null>(null);

  /** Right-click selects what it lands on, as in Unreal, so the menu acts on that. */
  const openContextMenu = useCallback(
    (hit: ViewportContextHit, x: number, y: number) => {
      const state = selection.stateRef.current;
      if (hit.kind === 'entity') {
        if (!state.ids.includes(hit.id)) selection.selectOnly(hit.id);
      } else if (hit.kind === 'placed') {
        if (!state.placedIds.includes(hit.id)) editing.selectPlaced(hit.id);
      } else if (hit.kind === 'mesh') {
        const key = meshTargetKey(hit.target);
        if (!state.meshes.some((target) => meshTargetKey(target) === key)) selectMeshTargets([hit.target]);
        pickSurface(meshPick(hit.target));
      } else if (hit.kind === 'surface') {
        if (hit.pick.kind === 'object' && hit.pick.objectEntityId) {
          if (!state.ids.includes(hit.pick.objectEntityId)) selection.selectOnly(hit.pick.objectEntityId);
          pickSurface(hit.pick);
        } else if (hit.pick.kind === 'placed' && hit.pick.placedMeshId) {
          if (!state.placedIds.includes(hit.pick.placedMeshId)) editing.selectPlaced(hit.pick.placedMeshId);
          pickSurface(hit.pick);
        } else {
          onSurfacePick(hit.pick);
        }
      }
      setContextMenu({ hit, x, y });
    },
    [editing, meshPick, onSurfacePick, pickSurface, selectMeshTargets, selection],
  );

  /** Focus, Duplicate, Delete and Hide: the same four for anything, acting on the whole selection. */
  const commonContextSection = (options: { canCopy?: boolean } = {}): MenuSection => ({
    id: 'edit',
    items: [
      { id: 'focus', label: 'Focus', shortcut: 'F', icon: <Crosshair size={14} />, onSelect: focusSelection },
      { id: 'duplicate', label: 'Duplicate', shortcut: 'Ctrl+D', icon: <Copy size={14} />, disabled: options.canCopy === false, onSelect: () => void duplicateSelection() },
      { id: 'delete', label: 'Delete', shortcut: 'Delete', icon: <Trash2 size={14} />, danger: true, disabled: options.canCopy === false, onSelect: () => void deleteSelection() },
      { id: 'hide', label: 'Hide', shortcut: 'H', icon: <EyeOff size={14} />, onSelect: () => void hideSelection() },
    ],
  });

  const entityContextSections = (id: string): MenuSection[] => {
    const entity = track?.kmp?.entities.find((candidate) => candidate.id === id) ?? null;
    if (!entity) return [];
    if (mixedSelection || selectedIds.length > 1) return [commonContextSection()];
    const category = categoryForEntityId(id);
    const categoryLabel = SHOW_CATEGORIES.find((candidate) => candidate.key === category)?.label;
    const sections: MenuSection[] = [commonContextSection({ canCopy: entity.section !== 'STGI' })];
    if (category && categoryLabel) {
      sections.push({ id: 'hide-category', items: [{ id: 'hide-category', label: `Hide all ${categoryLabel.toLowerCase()}`, onSelect: () => setLayerVisible(category, false) }] });
    }
    const specific: MenuItem[] = [];
    if (entity.section === 'GOBJ') {
      if (editPick?.objectEntityId === id) specific.push({ id: 'edit-material', label: 'Edit material', icon: <Palette size={14} />, onSelect: openMaterialEditor });
      specific.push({ id: 'matching', label: 'Select every object of this type', onSelect: editActions.selectMatchingObjects });
      if (entity.routeIndex !== undefined && entity.routeIndex !== 0xffff) specific.push({ id: 'route', label: 'Select its route', onSelect: () => editActions.selectObjectRoute(entity) });
    }
    if (entity.section === 'CAME') {
      specific.push(
        { id: 'preview', label: 'Play this shot', icon: <Play size={14} />, onSelect: () => cam.previewCamera(entity.index) },
        { id: 'look', label: 'Look through this camera', icon: <Video size={14} />, onSelect: cam.inspectorProps.onLookFromCamera },
        { id: 'opening', label: 'Start the intro with this camera', onSelect: () => cam.useForOpening(entity.index) },
        { id: 'selection', label: 'Use for the selection screen', onSelect: () => cam.useForSelectionScreen(entity.index) },
        { id: 'timeline', label: 'Show in the Camera Timeline', icon: <Clapperboard size={14} />, onSelect: () => shell.showDrawerTab('timeline') },
      );
    }
    if (data.context.path) {
      specific.push(
        { id: 'insert-after', label: 'Add a point after this one', onSelect: data.inspectorProps.onInsertPointAfter },
        { id: 'split', label: 'Split the group here', onSelect: data.inspectorProps.onSplitGroup },
        { id: 'draw-path', label: entity.section === 'CKPT' ? 'Continue drawing checkpoints' : 'Continue drawing this route', icon: <PenLine size={14} />, onSelect: () => changeTool(entity.section === 'CKPT' ? 'checkpoint' : 'path') },
      );
    }
    if (data.context.route) specific.push({ id: 'draw-route', label: 'Continue drawing this route', icon: <PenLine size={14} />, onSelect: () => changeTool('path') });
    if (entity.routePoint) specific.push(...routeTools);
    if (entity.section === 'GOBJ') specific.push(snapObjects, replaceObjects);
    if (data.context.checkpoint) specific.push({ id: 'respawn-here', label: 'Create a respawn point here', onSelect: data.inspectorProps.onCreateRespawnHere });
    if (entity.section !== 'STGI' && entity.section !== 'CAME' && track?.kcl) {
      specific.push({ id: 'snap', label: 'Drop onto the track surface', shortcut: 'Y', onSelect: data.inspectorProps.onSnapToCollision });
    }
    if (specific.length > 0) sections.push({ id: 'specific', items: specific });
    return sections;
  };

  const meshContextSections = (): MenuSection[] => {
    const sections: MenuSection[] = [commonContextSection()];
    if (mixedSelection || editing.selection.length !== 1) return sections;
    sections.push({
      id: 'material',
      items: [
        { id: 'edit-material', label: 'Edit material', icon: <Palette size={14} />, disabled: !editPick, disabledReason: look.readOnlyReason ?? 'No material here', onSelect: openMaterialEditor },
        { id: 'new-material', label: 'Use a new copy of this material', icon: <Copy size={14} />, disabled: !editPick, onSelect: () => { if (editPick) duplicateMaterial(editPick); } },
        { id: 'restore', label: 'Restore to how it was', onSelect: editing.resetSelection },
        { id: 'studio', label: 'Open the track model in Model Studio', icon: <Boxes size={14} />, onSelect: () => openModelStudio({ trackArchivePath: COURSE_MODEL_PATH }) },
      ],
    });
    return sections;
  };

  const contextSections = (hit: ViewportContextHit): MenuSection[] => {
    const sections = selectionContextSections(hit);
    const point = hit.kind === 'mesh' || hit.kind === 'none' || hit.kind === 'placed' ? hit.position
      : hit.kind === 'surface' ? hit.pick.hitPoint
      : hit.kind === 'entity' ? track?.kmp?.entities.find(entity => entity.id === hit.id)?.position : undefined;
    if (point && playtest.canPlaytest) {
      sections.unshift({ id: 'play-here', items: [{ id: 'play-here', label: 'Play from here', icon: <Play size={14} />, onSelect: () => startPlaytest(point) }] });
    }
    return sections;
  };
  const selectionContextSections = (hit: ViewportContextHit): MenuSection[] => {
    if (hit.kind === 'entity') return entityContextSections(hit.id);
    if (hit.kind === 'placed') return [commonContextSection()];
    if (hit.kind === 'mesh') {
      const sections = meshContextSections();
      if (hit.position && canEditTrack) sections.push({
        id: 'add',
        items: [{ id: 'add-here', label: 'Add here…', onSelect: () => setContextMenu((current) =>
          current ? { ...current, hit: { kind: 'none', position: hit.position } } : null,
        ) }],
      });
      return sections;
    }
    if (hit.kind === 'surface') {
      if (hit.pick.kind === 'placed') return [commonContextSection()];
      if (hit.pick.kind === 'object' && hit.pick.objectEntityId) return entityContextSections(hit.pick.objectEntityId);
      return [
        {
          id: 'material',
          items: [{ id: 'edit-material', label: 'Edit material', icon: <Palette size={14} />, disabled: !editPick, disabledReason: look.readOnlyReason ?? 'No material here', onSelect: openMaterialEditor }],
        },
      ];
    }
    const add = buildAddSections(hit.position ?? null)
      .flatMap((section) => section.items)
      .filter((item) => !['import-mesh'].includes(item.id));
    return [
      { id: 'add', title: 'Add here', items: add },
      {
        id: 'view',
        items: [
          { id: 'paste', label: 'Paste', shortcut: 'Ctrl+V', disabled: !clipboard.hasClipboardEntity, onSelect: clipboard.pasteClipboardEntity },
          { id: 'deselect', label: 'Deselect', shortcut: 'Esc', disabled: !hasAnySelection, onSelect: clearAllSelection },
          { id: 'unhide', label: 'Show everything', shortcut: 'Alt+H', onSelect: () => void unhideAll() },
          { id: 'game-view', label: 'Game view', shortcut: 'G', checked: gameView, onSelect: toggleGameView },
        ],
      },
    ];
  };

  // ------------------------------------------------------------------ menus

  const openRecent = useCallback((entry: RecentTrack) => {
    if (!entry.url) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('smokeTrack');
    url.searchParams.set('track', entry.url);
    window.location.href = url.toString();
  }, []);

  const recentItems: MenuItem[] = recentTracks.slice(0, 6).map((entry, index) => ({
    id: `recent-${index}`,
    label: entry.name,
    disabled: !entry.url,
    disabledReason: 'Opened from your disk. Pick it again with Open.',
    onSelect: () => openRecent(entry),
  }));

  const drawerTabChecked = (tab: 'content' | 'timeline' | 'issues') => shell.drawerOpen && shell.layout.drawerTab === tab;
  const menus: ShellMenu[] = [
    {
      id: 'file',
      label: 'File',
      sections: [
        {
          id: 'open',
          items: [
            { id: 'open', label: 'Open track…', icon: <FolderOpen size={14} />, shortcut: 'Ctrl+O', onSelect: openTrackPicker },
            { id: 'import-model', label: 'Import model…', icon: <FileUp size={14} />, onSelect: () => meshInputRef.current?.click() },
            { id: 'recover', label: 'Recover autosaved edits…', disabled: playtest.active || !!trackDocument.loadProgress, onSelect: recovery.show },
            { id: 'common', label: 'Use my own Common.szs…', onSelect: () => commonInputRef.current?.click() },
          ],
        },
        ...(recentItems.length > 0
          ? [
              {
                id: 'recent',
                title: 'Recent',
                items: [...recentItems, { id: 'clear-recent', label: 'Clear recent tracks', onSelect: () => setRecentTracks(clearRecentTracks()) }],
              },
            ]
          : []),
        {
          id: 'export',
          items: [
            { id: 'export', label: 'Export…', shortcut: 'Ctrl+S', disabled: track === null, disabledReason: 'Open a track first', onSelect: () => void exportTrackDocument() },
            {
              id: 'export-kmp', label: 'Export course.kmp', disabled: !track?.kmp,
              disabledReason: track ? 'This track has no course.kmp' : 'Open a track first',
              onSelect: () => {
                history.endEditSession();
                downloadKmp(trackRef.current);
              },
            },
            { id: 'refresh', label: refreshingTrack ? 'Refreshing…' : 'Refresh the viewport', shortcut: 'Ctrl+Alt+R', disabled: track === null || refreshingTrack, onSelect: refreshTrack },
          ],
        },
      ],
    },
    {
      id: 'edit',
      label: 'Edit',
      sections: [
        {
          id: 'history',
          items: [
            { id: 'undo', label: 'Undo', shortcut: 'Ctrl+Z', disabled: history.historyState.undo === 0, onSelect: history.undoEdit },
            { id: 'redo', label: 'Redo', shortcut: 'Ctrl+Y', disabled: history.historyState.redo === 0, onSelect: history.redoEdit },
          ],
        },
        {
          id: 'clipboard',
          items: [
            { id: 'copy', label: 'Copy', shortcut: 'Ctrl+C', disabled: !clipboard.canCopySelection() || hasMeshSelection, disabledReason: 'Select track records to copy. Use Duplicate for meshes.', onSelect: clipboard.copySelectedEntity },
            { id: 'paste', label: 'Paste', shortcut: 'Ctrl+V', disabled: !clipboard.hasClipboardEntity, onSelect: clipboard.pasteClipboardEntity },
            { id: 'duplicate', label: 'Duplicate', shortcut: 'Ctrl+D', disabled: !hasEntitySelection && !hasMeshSelection, onSelect: () => void duplicateSelection() },
            { id: 'delete', label: 'Delete', shortcut: 'Delete', danger: true, disabled: !hasEntitySelection && !hasMeshSelection, onSelect: () => void deleteSelection() },
          ],
        },
        {
          id: 'select',
          items: [
            { id: 'select-all', label: 'Select all', shortcut: 'Ctrl+A', disabled: !canEditTrack, onSelect: selectAll },
            { id: 'deselect', label: 'Deselect', shortcut: 'Esc', disabled: !hasAnySelection, onSelect: clearAllSelection },
          ],
        },
        {
          id: 'track',
          items: [
            replaceObjects,
            { id: 'replace-materials', label: 'Replace materials…', disabled: !track?.brresFiles.length, onSelect: () => openTrackTool('materials') },
            {
              id: 'fill',
              label: 'Fill between two objects…',
              shortcut: 'Ctrl+L',
              disabled: !fillBetweenSelection,
              disabledReason: 'Select two objects of the same kind',
              onSelect: () => setFillBetweenPanelOpen(true),
            },
            {
              id: 'respawns',
              label: 'Create respawn points from the driver route',
              disabled: !data.canCreateRespawns,
              disabledReason: 'Needs checkpoints and a driver route',
              onSelect: data.createRespawnsFromDriverRoute,
            },
          ],
        },
      ],
    },
    {
      id: 'view',
      label: 'View',
      sections: [
        {
          id: 'view',
          items: [
            { id: 'game-view', label: 'Game view', shortcut: 'G', checked: gameView, onSelect: toggleGameView },
            { id: 'focus', label: 'Focus the selection', shortcut: 'F', icon: <Crosshair size={14} />, disabled: isSelectionEmpty(selectionState), onSelect: focusSelection },
            { id: 'collision', label: 'Collision', checked: collisionVisible, onSelect: () => setCollisionVisible((value) => !value) },
          ],
        },
        {
          id: 'hide',
          items: [
            { id: 'hide-selection', label: 'Hide the selection', shortcut: 'H', icon: <EyeOff size={14} />, disabled: isSelectionEmpty(selectionState), disabledReason: 'Select something first', onSelect: () => void hideSelection() },
            { id: 'unhide-all', label: 'Show everything hidden', shortcut: 'Alt+H', disabled: hiddenKeys.size === 0 && hiddenCategories.size === 0, disabledReason: 'Nothing is hidden', onSelect: () => void unhideAll() },
          ],
        },
        {
          id: 'show',
          title: 'Show',
          items: [
            ...SHOW_CATEGORIES.map((category) => ({
              id: `show-${category.key}`,
              label: category.label,
              checked: showState[category.key],
              onSelect: () => setLayerVisible(category.key, !showState[category.key]),
            })),
            { id: 'show-all', label: KMP_VISIBILITY_KEYS.some((key) => !showState[key]) ? 'Show everything' : 'Hide everything', onSelect: () => setShowState(toggleAllCategories) },
          ],
        },
      ],
    },
    {
      id: 'window',
      label: 'Window',
      sections: [
        {
          id: 'panels',
          items: [
            { id: 'outliner', label: 'Outliner', checked: shell.sideOpen && shell.layout.outlinerOpen, onSelect: () => shell.setOutlinerOpen(!(shell.sideOpen && shell.layout.outlinerOpen)) },
            { id: 'details', label: 'Details', checked: shell.sideOpen && shell.layout.sideTab === 'details', onSelect: () => (shell.sideOpen && shell.layout.sideTab === 'details' ? shell.setSideOpen(false) : shell.setSideTab('details')) },
            { id: 'world', label: 'World', checked: shell.sideOpen && shell.layout.sideTab === 'world', onSelect: () => (shell.sideOpen && shell.layout.sideTab === 'world' ? shell.setSideOpen(false) : shell.setSideTab('world')) },
            { id: 'content', label: 'Content Browser', checked: drawerTabChecked('content'), onSelect: () => shell.clickDrawerTab('content') },
            { id: 'timeline', label: 'Camera Timeline', checked: drawerTabChecked('timeline'), onSelect: () => shell.clickDrawerTab('timeline') },
            { id: 'issues', label: 'Issues', checked: drawerTabChecked('issues'), onSelect: () => shell.clickDrawerTab('issues') },
            { id: 'track-settings', label: 'Track settings', disabled: !look.env.stageEntity, disabledReason: track ? 'This track has no race settings' : 'Open a track first', onSelect: openTrackSettings },
          ],
        },
        {
          id: 'editors',
          items: [
            { id: 'studio', label: 'Model Studio', onSelect: () => openModelStudio() },
            { id: 'studio-file', label: 'Open a model in Model Studio…', onSelect: () => studioInputRef.current?.click() },
            { id: 'material-editor', label: 'Material Editor', disabled: !editPick, disabledReason: 'Click a surface of the track first', onSelect: openMaterialEditor },
          ],
        },
        {
          id: 'layout',
          title: 'Layout',
          items: [
            { id: 'dock-left', label: 'Dock panels left', checked: shell.layout.inspectorDock === 'left' && shell.layout.outlinerDock === 'left', onSelect: () => shell.dock({ inspectorDock: 'left', outlinerDock: 'left', sideOpen: true }) },
            { id: 'dock-right', label: 'Dock panels right', checked: shell.layout.inspectorDock === 'right' && shell.layout.outlinerDock === 'right', onSelect: () => shell.dock({ inspectorDock: 'right', outlinerDock: 'right', sideOpen: true }) },
            { id: 'dock-split', label: 'Outliner opposite Details', checked: shell.layout.outlinerDock !== shell.layout.inspectorDock, disabled: !shell.layout.canSplit, disabledReason: 'Widen the window to separate these panels', onSelect: () => shell.dock({ outlinerDock: shell.layout.outlinerDock === 'left' ? 'right' : 'left', sideOpen: true, outlinerOpen: true }) },
            { id: 'drawer-edge', label: 'Dock drawer at top', checked: shell.layout.drawerDock === 'top', onSelect: () => shell.dock({ drawerDock: shell.layout.drawerDock === 'top' ? 'bottom' : 'top' }) },
            { id: 'reset-layout', label: 'Reset the layout', onSelect: shell.resetLayout },
          ],
        },
      ],
    },
    {
      id: 'help',
      label: 'Help',
      sections: [{ id: 'help', items: [
        { id: 'commands', label: 'Find a command…', shortcut: 'Ctrl+K', disabled: playtest.active, onSelect: () => setCommandsOpen(true) },
        { id: 'shortcuts', label: 'Keyboard shortcuts', shortcut: '?', onSelect: () => setShortcutsOpen(true) },
      ] }],
    },
  ];

  // ------------------------------------------------------------------ keyboard

  useEditorShortcuts({
    undo: history.undoEdit,
    redo: history.redoEdit,
    copy: () => (!hasMeshSelection && clipboard.canCopySelection() ? clipboard.copySelectedEntity() : false),
    paste: clipboard.pasteClipboardEntity,
    duplicate: duplicateSelection,
    dropToSurface: () => {
      if (!track?.kcl) return false;
      if (placedTransform && editing.activePlaced && !editing.activePlaced.sourceShape) {
        const p = placedTransform.position;
        const translation = raycastDown(track.kcl, p.x, p.z, p.y + 0.1) ?? nearestSurface(track.kcl, p)?.position;
        if (translation) editing.updatePlaced(placedTransform.id, { transform: { ...editing.activePlaced.transform, translation } });
        else setStatus('No collision under this model.');
        return;
      }
      if (!hasEntitySelection) return false;
      data.inspectorProps.onSnapToCollision();
    },
    fillBetween: () => {
      if (!fillBetweenSelection) {
        setStatus('Fill between needs two objects of the same kind selected.');
        return;
      }
      setFillBetweenPanelOpen(true);
    },
    open: openTrackPicker,
    export: () => void exportTrackDocument(),
    refresh: refreshTrack,
    selectAll,
    escape: () => {
      // The shortcut sheet and the camera preview close on Esc themselves.
      if (cam.previewing || shortcutsOpen) return false;
      if (placePanelOpen) return setPlacePanelOpen(false);
      if (fillBetweenPanelOpen) return setFillBetweenPanelOpen(false);
      if (cam.intro.open) return cam.intro.close();
      if (editingMaterial && sideTab === 'details') return setMaterialFocus(null);
      if (tool !== 'select') {
        setTool('select');
        return;
      }
      if (data.linkSection) {
        data.setLinkSection(null);
        return;
      }
      if (!hasAnySelection) return false;
      clearAllSelection();
    },
    delete: deleteSelection,
    translate: () => chooseTransform('translate'),
    rotate: () => chooseTransform('rotate'),
    scale: () => chooseTransform('scale'),
    selectTool: () => changeTool('select'),
    pathTool: () => (canEditTrack ? changeTool(tool === 'path' ? 'select' : 'path') : false),
    checkpointTool: () => (canEditTrack ? changeTool(tool === 'checkpoint' ? 'select' : 'checkpoint') : false),
    gameView: toggleGameView,
    play: () => startPlaytest(),
    toggleDrawer: shell.toggleDrawer,
    commands: () => setCommandsOpen(true),
    shortcuts: () => setShortcutsOpen((value) => !value),
    focus: () => (isSelectionEmpty(selection.stateRef.current) ? false : focusSelection()),
    hideSelection,
    unhideAll,
    narrowMesh: () => (hasMeshSelection ? editing.narrow() : false),
    widenMesh: () => (hasMeshSelection ? editing.widen() : false),
  }, !studio.open && !portRequest && !playtest.active && !shortcutsOpen && !commandsOpen && !recovery.open);

  useSmokeHarness({
    smokeMode: trackDocument.smokeMode,
    smokeCallbackUrl: trackDocument.smokeCallbackUrl,
    status,
    commonLoadStatus,
    track,
    trackRef,
    selected,
    commonArchive,
    commonBrresSummaries,
    courseAssetDb,
    copySelectedEntity: clipboard.copySelectedEntity,
    duplicateSelectedEntity: clipboard.duplicateSelectedEntity,
    undoEdit: history.undoEdit,
    redoEdit: history.redoEdit,
  });

  // ---------------------------------------------------------------- status

  const trackName = track?.fileName ?? null;
  const { trackUrl, smokeTrackUrl } = trackDocument;

  // A track can only be re-opened later if it came from a URL; file-picked tracks are
  // remembered by name only (browsers never hand a page back a path).
  useEffect(() => {
    if (!trackName) return;
    const startupUrl = trackUrl ?? smokeTrackUrl;
    const url = startupUrl && decodeURIComponent(startupUrl).endsWith(trackName) ? startupUrl : undefined;
    setRecentTracks(rememberRecentTrack({ name: trackName, url }));
  }, [smokeTrackUrl, trackName, trackUrl]);

  // Failures and finished long jobs also get a toast so they survive the next status update.
  const lastToastedStatus = useRef('');
  const { showToast } = toasts;
  useEffect(() => {
    if (status === lastToastedStatus.current || !shouldToastStatus(status)) return;
    lastToastedStatus.current = status;
    const { summary, detail } = splitStatusMessage(status);
    showToast({ tone: classifyStatusMessage(status), title: summary, detail: detail || undefined });
  }, [showToast, status]);

  /** The selection in words, as the status bar and the Details header say it: "Goomba #3", "3 objects, 2 meshes". */
  const selectionSummary = useMemo(() => {
    const total = selectionState.ids.length + selectionState.meshes.length + selectionState.placedIds.length;
    if (total !== 1) return describeSelection(selectionState, selectionKindOf);
    if (selected) return entityLabel(selected);
    if (selectionState.meshes.length === 1) return editing.describeTarget(selectionState.meshes[0]);
    const placed = editing.placedObjects.find((mesh) => mesh.id === selectionState.placedIds[0]);
    return placed?.label ?? placed?.sourcePath ?? '1 placed model';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityLabel, editing, selected, selectionState]);

  const issueCount = validationCounts.errorCount + validationCounts.warningCount;
  const issueTone = validationCounts.errorCount > 0 ? 'error' : validationCounts.warningCount > 0 ? 'warning' : 'default';
  const fps = useFrameRate(track !== null);
  const statusStats = useMemo<StatusBarStat[]>(() => {
    const stats: StatusBarStat[] = [];
    if (trackSummary) {
      stats.push({ id: 'entities', label: 'Track records', value: String(trackSummary.entityCount), title: 'Objects, checkpoints, path points and other track data' });
    }
    const selectedCount = selectedIds.length + selectionState.meshes.length + selectionState.placedIds.length;
    if (selectedCount > 0) {
      stats.push({ id: 'selection', label: 'Selected', value: selectionSummary, title: 'Press F to focus on it, H to hide it, Esc to deselect' });
    }
    if (track) {
      stats.push({
        id: 'issues',
        label: 'Issues',
        value: String(issueCount),
        tone: issueTone,
        title: `${validationCounts.errorCount} errors, ${validationCounts.warningCount} warnings. Click to see them.`,
        onClick: () => shell.showDrawerTab('issues'),
      });
    }
    if (unsavedChanges) {
      const state = material.pending || look.env.hasDraft ? 'pending' : recovery.status;
      stats.push({
        id: 'unsaved', label: 'Edits', tone: 'warning',
        value: state === 'error' ? 'Autosave failed' : state === 'saved' ? 'Autosaved locally' : 'Not exported',
        title: 'Changes have not been exported. Browser autosaves are available in File → Recover autosaved edits.',
      });
    }
    if (fps !== null) stats.push({ id: 'fps', label: 'FPS', value: String(fps), title: 'Viewport frames per second' });
    return stats;
  }, [fps, issueCount, issueTone, selectedIds.length, selectionState, selectionSummary, shell, track, trackSummary, unsavedChanges, validationCounts, recovery.status, material.pending, look.env.hasDraft]);

  // ---------------------------------------------------------------- panels

  const selectedInspector = selected ? (
    <SelectedEntityInspector
      entity={selected}
      pathInfo={selectedPathInfo}
      cameraHeader={cameraHeader}
      referenceCounts={referenceCounts}
      areaInspectorResources={areaInspectorResources}
      objectProfile={selectedObjectProfile}
      objectOptions={objectOptions}
      objectVariantOptions={selectedObjectVariantOptions}
      gravityRecords={gravityRecords}
      hasCollision={!!track?.kcl}
      checkpointBadLinks={selected.checkpoint && track?.kmp?.checkpoints3D ? checkpointLinkWarningNames(track.kmp, selected) : undefined}
      actions={editActions}
    />
  ) : null;

  const replaceMaterialTexture = (name: string, file: File) => {
    const info = look.archive?.textures.find((texture) => texture.name === name);
    if (!info) return false;
    material.flush();
    return look.textureProps.onReplace(info, file, {}).then(() => true);
  };
  const materialQuick = material.inspectorProps?.doc ? (
    <MaterialQuickPanel
      {...material.inspectorProps}
      textureRevision={look.textureRevision}
      onReplaceTexture={replaceMaterialTexture}
    />
  ) : undefined;

  const surfaceDetails = (
    <VisualDetails
      embedded={hasEntitySelection || hasMeshSelection}
      onBrowseMaterials={() => {
        shell.showDrawerTab('content');
        setBrowserFolderRequest((current) => ({ folderId: 'track/materials', token: (current?.token ?? 0) + 1 }));
        setStatus('Drag a material onto the surface you want to change.');
      }}
      surface={look.surface}
      slots={look.slotViews}
      activeDrawOp={look.activeDrawOp}
      onActivateSlot={look.setActiveDrawOp}
      onHoverSlot={look.setHoverDrawOp}
      onClearSurface={look.clearSurface}
      onOpenMaterialEditor={editPick ? openMaterialEditor : undefined}
      onMakeUnique={editPick ? () => duplicateMaterial(editPick) : undefined}
      materialUses={look.materialUses}
      materialQuickEdit={materialQuick}
      archive={look.archive}
      archiveBytes={look.scopeBytes}
      textureRevision={look.textureRevision}
      texture={look.texture}
      textureProps={look.textureProps}
      readOnlyReason={look.readOnlyReason}
    />
  );

  const kmpInspector = (
    <KmpInspector
      entity={selected}
      entities={selectedEntities}
      selectedInspector={
        <>
          {selected?.section === 'GOBJ' && selectedIds.length === 1 && (
            <ObjectMotion key={selected.id} scene={sceneRef.current} index={selected.index} plant={selected.objectId === 0x194}
              playing={look.animationsPlaying} frame={look.animationFrame} scrub={look.scrubAnimations} setStatus={setStatus} />
          )}
          {selectedInspector}
          {selectedIds.length === 1 && look.surface?.kind === 'object' && look.surface.objectEntityId === selectedId ? surfaceDetails : null}
        </>
      }
      objectOptions={objectOptions}
      canBatchReplaceObjects={canBatchReplaceObjects}
      commonArchive={commonArchive}
      commonBrresSummaries={commonBrresSummaries}
      {...data.inspectorProps}
      onFocusSelection={focusSelection}
    />
  );

  // The middle of a mixed selection, in game units, and moving all of it by one offset.
  const mixedCenter = useMemo((): Vec3 | null => {
    if (!mixedSelection) return null;
    const points: Vec3[] = [];
    for (const entity of selectedEntities) if (entity.section !== 'STGI' && entity.position) points.push(entity.position);
    for (const target of selectionState.meshes) {
      const base = sceneRef.current?.getEditorMeshComponentBounds?.(target, false)?.center;
      if (!base) continue;
      const offset = findMeshEdit(track?.meshEdits ?? [], target)?.transform.translation;
      points.push(offset ? { x: base.x + offset.x, y: base.y + offset.y, z: base.z + offset.z } : base);
    }
    for (const placed of editing.selectedPlaced) {
      const base = placed.sourceShape && sceneRef.current?.getEditorMeshComponentBounds?.(placed.sourceShape, false)?.center;
      const offset = placed.transform.translation;
      points.push(base ? { x: base.x + offset.x, y: base.y + offset.y, z: base.z + offset.z } : offset);
    }
    if (points.length === 0) return null;
    const sum = points.reduce((acc, point) => ({ x: acc.x + point.x, y: acc.y + point.y, z: acc.z + point.z }), { x: 0, y: 0, z: 0 });
    return { x: sum.x / points.length, y: sum.y / points.length, z: sum.z / points.length };
  }, [sceneVersion, editing.selectedPlaced, mixedSelection, selectedEntities, selectionState.meshes, track?.meshEdits]);

  const moveMixedSelection = useCallback(
    (offset: Vec3) => {
      const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
      asOneStep(() => {
        const primary = selected && selected.section !== 'STGI' && selected.position ? selected : selectedEntities.find((entity) => entity.section !== 'STGI' && entity.position);
        if (primary?.position) editActions.moveEntity(primary, add(primary.position, offset));
        for (const target of selection.stateRef.current.meshes) {
          const transform = findMeshEdit(trackRef.current?.meshEdits ?? [], target)?.transform;
          const base = transform ?? { translation: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } };
          editing.setMeshTransform(target, { ...base, translation: add(base.translation, offset) });
        }
        for (const id of selection.stateRef.current.placedIds) {
          const placed = trackRef.current?.importedMeshes?.find((mesh) => mesh.id === id);
          if (placed) editing.updatePlaced(id, { transform: { ...placed.transform, translation: add(placed.transform.translation, offset) } });
        }
      });
      setStatus(`Moved ${describeSelection(selection.stateRef.current, selectionKindOf)}.`);
    },
    [asOneStep, editActions, editing, selected, selectedEntities, selection.stateRef, trackRef],
  );

  let details: ReactElement;
  let detailsTitle: string | undefined;
  if (editingMaterial && editPick) {
    const inspector = material.inspectorProps;
    details = (
      <div className="surfaceMaterialEditor">
        <div className="surfaceMaterialActions">
          <Button size="sm" variant="ghost" icon={<ArrowLeft size={13} />} shortcut="Esc" onClick={() => setMaterialFocus(null)}>
            {hasEntitySelection ? 'Back to object' : 'Back to mesh'}
          </Button>
          <Button size="sm" onClick={openMaterialStudio} tooltip="Open this material in the separate Model Studio workspace for the shader graph and animation tools">
            Open in Model Studio
          </Button>
        </div>
        {look.materialUses > 1 && <div className="surfaceMaterialActions">
          <span>Shared by {look.materialUses} surfaces</span>
          <Button size="sm" onClick={() => duplicateMaterial(editPick)} tooltip="Copy this material for this surface. Texture files stay shared.">Make unique</Button>
        </div>}
        <div className="surfaceMaterialBody" key={editPick.materialName}>
          {inspector?.doc ? (
            <MaterialInspector
              {...inspector}
              onSurface
              textureRevision={look.textureRevision}
              onReplaceTexture={replaceMaterialTexture}
              onSaveTexture={(name) => {
                const info = look.archive?.textures.find(texture => texture.name === name);
                if (info) void look.textureProps.onExport(info);
              }}
            />
          ) : <DetailsEmpty>{material.error ?? (material.loading || !inspector ? 'Loading material…' : 'This material could not be read.')}</DetailsEmpty>}
        </div>
      </div>
    );
  } else if (mixedSelection) {
    details = (
      <MixedSelectionDetails
        summary={selectionSummary}
        center={mixedCenter}
        onMove={moveMixedSelection}
        onFocus={focusSelection}
        onDuplicate={() => void duplicateSelection()}
        onDelete={() => void deleteSelection()}
        onHide={() => void hideSelection()}
      />
    );
    detailsTitle = String(selectedIds.length + selectionState.meshes.length + selectionState.placedIds.length);
  } else if (selectedCamera) {
    details = (
      <div className="shellDetailsStack">
        <CameraActions
          previewing={cam.previewing}
          onPreview={() => cam.previewCamera(selectedCamera.index)}
          onStop={cam.stopPreview}
          onUseForSelection={() => cam.useForSelectionScreen(selectedCamera.index)}
          onUseForOpening={() => cam.useForOpening(selectedCamera.index)}
          onShowTimeline={() => shell.showDrawerTab('timeline')}
        />
        <CameraInspector {...cam.inspectorProps} name={entityLabel(selectedCamera)} onFocus={focusSelection} />
      </div>
    );
  } else if (hasEntitySelection) {
    details = kmpInspector;
    if (selectedIds.length > 1) detailsTitle = String(selectedIds.length);
  } else if (hasMeshSelection) {
    details = (
      <ModelInspector editing={editing} onOpenModelStudio={openModelStudio} onFocus={focusSelection}>
        {look.surface?.kind === 'course' ? surfaceDetails : null}
      </ModelInspector>
    );
    if (meshSelectionCount > 1) detailsTitle = String(meshSelectionCount);
  } else if (look.surface || look.texture) {
    details = <div className="shellDetailsStack">{surfaceDetails}</div>;
  } else {
    details = kmpInspector;
  }

  const stageEntity = look.env.stageEntity;
  const world = (
    <EnvironmentPanel
      env={look.env}
      rrConditions={rrFeatures && track?.kmp ? {
        enabled: (file) => hasRrConditionFile(track, file),
        setEnabled: (file, enabled) => history.applyEditorChange(setRrConditionFile(track, file, enabled)),
      } : undefined}
      hasTrack={track !== null}
      onChangeSettings={look.changeSettings}
      animationGroups={look.animationGroups}
      animationsPlaying={look.animationsPlaying}
      animationFrame={look.animationFrame}
      animationLength={look.animationLength}
      onSetAnimationsPlaying={look.setAnimationsPlaying}
      onScrubAnimations={look.scrubAnimations}
      onSetAnimationEnabled={look.setAnimationEnabled}
      postEffectActions={look.postEffectActions}
      race={
        stageEntity
          ? {
              entity: stageEntity,
              onChangeStageField: (field, value) => look.env.patchStage({ [field]: value }, {}, 'Changed the track settings.'),
              onChangeStageFlareColor: (channel, value) => look.env.patchStage({}, { [channel]: value }, 'Changed the lens flare colour.'),
            }
          : undefined
      }
    />
  );

  const outlinerSelection = useMemo<OutlinerKey[]>(() => {
    const keys: OutlinerKey[] = [...selectionState.ids];
    for (const target of selectionState.meshes) keys.push(meshKey(target.drawOpIndex));
    for (const id of selectionState.placedIds) keys.push(placedKey(id));
    return [...new Set(keys)];
  }, [selectionState]);
  const outlinerPrimary = selectionState.primary ?? outlinerSelection[outlinerSelection.length - 1] ?? null;

  /** The Outliner hands over the complete new selection, of any mix of kinds. */
  const applyOutlinerSelection = useCallback(
    (keys: OutlinerKey[], primary: OutlinerKey | null) => {
      const ids: string[] = [];
      const meshes: EditorMeshTarget[] = [];
      const placedIds: string[] = [];
      for (const key of keys) {
        const ref = parseOutlinerKey(key);
        if (ref.kind === 'entity') ids.push(ref.entityId);
        else if (ref.kind === 'mesh') {
          const target = editing.targetForDrawOp(ref.drawOpIndex);
          if (target) meshes.push(target);
        } else placedIds.push(ref.id);
      }
      if (ids.length + meshes.length + placedIds.length === 0) {
        clearAllSelection();
        return;
      }
      const primaryEntity = primary && ids.includes(primary) ? primary : ids[ids.length - 1] ?? null;
      selection.setSelection({ ids, primary: primaryEntity, meshes, placedIds });
      // Details shows the material of the mesh the user acted on.
      const primaryRef = primary ? parseOutlinerKey(primary) : null;
      if (primaryRef?.kind === 'mesh') {
        const target = meshes.find((candidate) => candidate.drawOpIndex === primaryRef.drawOpIndex);
        if (target) pickSurface(meshPick(target));
      }
    },
    [clearAllSelection, editing, meshPick, pickSurface, selection],
  );

  /** Focus on Outliner rows: whatever kinds they are. */
  const focusOutlinerKeys = useCallback(
    (keys: OutlinerKey[]) => {
      const entityIds: string[] = [];
      const meshes: EditorMeshTarget[] = [];
      const placedIds: string[] = [];
      for (const key of keys) {
        const ref = parseOutlinerKey(key);
        if (ref.kind === 'entity') entityIds.push(ref.entityId);
        else if (ref.kind === 'mesh') {
          const target = editing.targetForDrawOp(ref.drawOpIndex);
          if (target) meshes.push(target);
        } else placedIds.push(ref.id);
      }
      if (entityIds.length + meshes.length + placedIds.length > 0) frame({ entityIds, meshes, placedIds });
    },
    [editing, frame],
  );

  const outliner = (
    <WorldOutliner
      track={track}
      meshes={editing.meshList}
      placedMeshes={editing.placedObjects}
      meshEditState={editing.editStateByDrawOp}
      issues={validation}
      selection={outlinerSelection}
      primary={outlinerPrimary}
      hiddenCategories={hiddenCategories}
      hiddenItems={hiddenKeys}
      onSelect={(keys, info) => applyOutlinerSelection(keys, info.primary)}
      onFocus={focusOutlinerKeys}
      onOpenTrackSettings={stageEntity ? openTrackSettings : undefined}
      trackSettingsActive={shell.layout.sideTab === 'world'}
      onToggleVisibility={changeVisibility}
      onDuplicate={(keys) => {
        applyOutlinerSelection(keys, keys[keys.length - 1] ?? null);
        setPendingAction((current) => ({ kind: 'duplicate', token: (current?.token ?? 0) + 1 }));
      }}
      onDelete={(keys) => {
        applyOutlinerSelection(keys, keys[keys.length - 1] ?? null);
        setPendingAction((current) => ({ kind: 'delete', token: (current?.token ?? 0) + 1 }));
      }}
      onRename={(key, name) => {
        const ref = parseOutlinerKey(key);
        if (ref.kind === 'placed') editing.updatePlaced(ref.id, { label: name });
      }}
    />
  );

  const drawerTabs: DrawerTabSpec[] = [
    {
      id: 'content',
      label: 'Content Browser',
      icon: <Shapes size={13} />,
      keepMounted: true,
      content: (
        <ContentBrowser
          track={track}
          commonArchive={commonArchive}
          commonBrresSummaries={commonBrresSummaries}
          libraryAssets={library.assets}
          actions={browserActions}
          folderRequest={browserFolderRequest}
        />
      ),
    },
    {
      id: 'timeline',
      label: 'Camera Timeline',
      icon: <Clapperboard size={13} />,
      badge: cam.rows.length > 0 ? String(cam.rows.length) : undefined,
      content: (
        <CameraTimeline
          visible={shell.drawerOpen && shell.layout.drawerTab === 'timeline'}
          onSetUpIntro={cam.intro.open ? cam.intro.close : cam.intro.begin}
          sidePanel={cam.intro.open ? <IntroShotsPanel intro={cam.intro} /> : undefined}
          {...cam.timelineProps}
        />
      ),
    },
    {
      id: 'issues',
      label: 'Issues',
      icon: <AlertTriangle size={13} />,
      badge: track ? String(issueCount) : undefined,
      badgeTone: issueTone,
      content: (
        <IssuesList issues={validation} loadWarnings={track?.warnings} quickFix={data.quickFix} onFixAll={data.fixAll} onSelectEntity={(id) => {
          setGameView(false);
          if (preview?.hidden.has(id)) setPreviewLap(0);
          const category = categoryForEntityId(id);
          if (category) setLayerVisible(category, true);
          setHiddenKeys((current) => setKeysHidden(current, [id], false));
          shell.setSideTab(id.startsWith('STGI-') ? 'world' : 'details');
          data.selectAndFrame(id);
        }} />
      ),
    },
  ];

  const playing = playtest.active;
  const drawCheckpoints = tool === 'checkpoint' && !playing;

  return (
    <RrFeaturesContext.Provider value={rrFeatures}>
    <ToastProvider value={toasts}>
      <main
        className={dragTarget ? 'shellApp isDragTarget' : 'shellApp'}
        data-tool={tool}
        onDragOver={(event) => {
          event.preventDefault();
          if (!studio.open && !playing && event.dataTransfer.types.includes('Files')) setDragTarget(true);
        }}
        onDragLeave={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          setDragTarget(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragTarget(false);
          openTrackFiles(event.dataTransfer.files);
        }}
      >
        <input
          ref={openTrackInputRef}
          hidden
          type="file"
          accept=".szs"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(event) => {
            openTrackFiles(event.currentTarget.files);
            event.currentTarget.value = '';
          }}
        />
        <input
          ref={commonInputRef}
          hidden
          type="file"
          accept=".szs"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(event) => {
            void trackDocument.importCommonArchive(event.currentTarget.files);
            event.currentTarget.value = '';
          }}
        />
        <input
          ref={meshInputRef}
          hidden
          type="file"
          multiple
          accept={'.brres,' + modelFiles}
          aria-hidden="true"
          tabIndex={-1}
          onChange={(event) => {
            importMeshFiles(event.currentTarget.files);
            event.currentTarget.value = '';
          }}
        />
        <input
          ref={studioInputRef}
          hidden
          type="file"
          accept=".brres,.szs"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(event) => {
            openModelInStudioFromFiles(event.currentTarget.files);
            event.currentTarget.value = '';
          }}
        />

        <MenuBar menus={menus} trackName={trackName} unsaved={unsavedChanges} onChangeRrFeatures={setRrFeatures} />
        <MainToolbar
          canExport={track !== null}
          unsaved={unsavedChanges}
          onExport={() => void exportTrackDocument()}
          tool={tool}
          toolSections={toolSections}
          addSections={addSections}
          canAdd={canEditTrack}
          play={
            <PlayButton
              playing={playing}
              loading={playtest.loading}
              disabledReason={playtest.disabledReason}
              options={playtest.options}
              onChangeOptions={playtest.setOptions}
              onPlay={() => startPlaytest()}
              onStop={playtest.stop}
            />
          }
          gameView={gameView}
          lapPreview={!playing && preview && previewRules ? {
            lap: preview.lap, count: preview.lapCount, onChange: setPreviewLap,
            percent: previewRules.progress ? previewPercent : undefined, onProgress: setPreviewPercent,
            region: region ?? 0, regions: previewRules.regions, onRegion: setPreviewRegion,
          } : undefined}
          onToggleGameView={toggleGameView}
          onShowShortcuts={() => setShortcutsOpen(true)}
          onShowCommands={playing ? undefined : () => setCommandsOpen(true)}
        />

        <div ref={shell.bodyRef} className="shellFrame">
          <DockTargets shell={shell} />
          <div className="shellMain">
            <div className="shellViewport">
              <Noclip3DViewport
                track={track}
                selectedId={selectedId}
                selectedIds={selectedIds}
                gameView={gameView}
                fillBetweenPreviewPositions={fillBetweenPreviewPositions}
                smokeCommonUrl={trackDocument.smokeCommonUrl}
                commonArchiveUrl={commonArchiveUrl}
                sceneRevision={sceneRevision}
                onSceneReload={onSceneReload}
                loadProgress={trackDocument.loadProgress}
                tool={transformTool}
                viewMode={viewMode}
                collisionVisible={collisionVisible}
                onChangeTool={chooseTransform}
                onChangeViewMode={setViewMode}
                onChangeCollisionVisible={setCollisionVisible}
                litMode={litMode}
                onChangeLitMode={(next) => {
                  setGameView(false);
                  setLitMode(next);
                }}
                onSelectTool={() => changeTool('select')}
                skyboxVisible={look.settings.skybox}
                onChangeSkyboxVisible={(visible) => look.changeSettings({ skybox: visible })}
                fogPreview={look.settings.fog}
                onChangeFogPreview={(enabled) => look.changeSettings({ fog: enabled })}
                dofMode={look.settings.depthOfField ? look.settings.dofQuality ?? 'full' : 'off'}
                onChangeDofMode={(mode) => look.changeSettings(mode === 'off' ? { depthOfField: false } : { depthOfField: true, dofQuality: mode })}
                fogAvailable={look.env.resources.fogPresets.length > 0}
                dofAvailable={look.env.resources.dofFiles.length > 0}
                getEntityLabel={entityLabel}
                onSelect={(id, options) => selection.selectEntity(id, options?.additive)}
                onSelectMany={(ids, options) => selection.selectEntities(ids, options?.additive)}
                transformSelection={placedTransform}
                onSelectTransformSelection={editing.selectPlaced}
                onMoveEntity={editActions.moveEntity}
                onRotateEntity={editActions.rotateEntity}
                onScaleEntity={editActions.scaleEntity}
                onMoveTransformSelection={(target, position) => editActions.updateViewportTransformSelection(target, { translation: position })}
                onRotateTransformSelection={(target, rotation) => editActions.updateViewportTransformSelection(target, { rotation })}
                onScaleTransformSelection={(target, scale) => editActions.updateViewportTransformSelection(target, { scale })}
                onMoveCheckpointEndpoint={editActions.moveCheckpointEndpoint}
                surfaceSnap={surfaceSnap && Boolean(track?.kcl)}
                onChangeSurfaceSnap={track?.kcl ? setSurfaceSnap : undefined}
                alignObjects={alignObjects}
                placementObjectId={placementObject}
                onPickPlacementObject={chooseObjectAt}
                onAddObject={(id, point, normal, source) => {
                  setPlacementObject(id);
                  placeObjectAt.current = null;
                  editActions.addObject(id, point, alignObjects && (!source || surfaceSnap), normal, source);
                }}
                onPlaceLibraryAsset={(assetId, position) => {
                  const asset = library.get(assetId);
                  if (!asset) return;
                  editing.placeObject({ sourcePath: libraryAssetSourcePath(asset), label: asset.name, data: asset.bytes }, position);
                }}
                onDropOnSurface={(drop) => {
                  material.flush();
                  void dropOnSurface(drop);
                }}
                onAddKmpPoint={editActions.addKmpPoint}
                onInsertRoutePoint={editActions.insertRoutePoint}
                onInteractionStart={history.beginEditSession}
                onInteractionEnd={history.endEditSession}
                playtestSession={playtest.viewportSession}
                sectionVisibility={showState}
                onChangeSectionVisibility={setLayerVisible}
                pathGroupColors={data.pathGroupColors}
                showCheckpointQuads={data.checkpointCorridor}
                pathLinkSection={data.linkSection}
                onLinkPathGroups={(section, from, to) => data.graph.linkPathGroups(section, from, to)}
                onUnlinkPathGroups={(section, from, to) => data.graph.unlinkPathGroups(section, from, to)}
                drawTool={playing ? 'none' : tool === 'select' ? 'none' : tool}
                onDrawPathPoint={(point) => {
                  if (!startSmooth) return data.drawPathPoint(point);
                  editActions.addKmpPoint('POTI', point, true);
                  setStartSmooth(false);
                }}
                hiddenEntityIds={playing ? hiddenEntityIds : previewHiddenIds}
                onContextMenu={(hit, position) => openContextMenu(hit, position.clientX, position.clientY)}
                onDrawCheckpoint={(start, end) => data.graph.createCheckpointAcrossTrack(start, end, data.context.checkpoint?.index ?? null)}
                // Drawing stays armed so a whole lap can be laid down in one go; Esc leaves it.
                onDrawToolFinished={() => undefined}
                frameRequest={data.frameRequest}
                meshGranularity={editing.granularity}
                meshEdits={viewportMeshEdits}
                importedMeshes={viewportPlacedMeshes}
                resolveImportedMeshSource={editing.resolveImportSource}
                meshSelection={visibleMeshSelection}
                onSelectMesh={(target, options) => {
                  const targets = options?.targets ?? (target ? [target] : []);
                  if (options?.placedIds) {
                    const state = selection.stateRef.current;
                    selection.setSelection({
                      ids: options.additive ? state.ids : [],
                      primary: options.additive ? state.primary : null,
                      meshes: targets,
                      placedIds: options.additive ? [...new Set([...state.placedIds, ...options.placedIds])] : options.placedIds,
                    });
                  } else selectMeshTargets(targets, options?.additive);
                }}
                onTransformMesh={(target, transform) => editing.setMeshTransform(target, transform)}
                onTransformPlaced={(id, transform, copy) => editing.updatePlaced(id, { transform }, copy)}
                onChangeMeshGranularity={editing.setGranularity}
                onVisualSceneChange={onVisualSceneChange}
                surfacePicking={drawCheckpoints ? null : {
                  onPick: onSurfacePick,
                  highlight: look.surface?.kind === 'course' && !visibleMeshSelection.length ? [] : look.highlight,
                  includeSkybox: true,
                }}
                {...cam.viewportProps}
                overlay={
                  playing ? (
                    <PlaytestHud loading={playtest.loading} clock={playtest.viewportSession?.clock} hudRef={playtest.hudRef} onRestart={playtest.restart} onExit={playtest.stop} />
                  ) : track === null ? (
                    <WelcomeOverlay onOpenTrack={openTrackPicker} recentTracks={recentTracks} onOpenRecent={openRecent} onRecover={recovery.drafts.length ? recovery.show : undefined} />
                  ) : null
                }
                topRightOverlay={
                  placePanelOpen ? (
                    <PlaceObjectPanel
                      assets={placeableAssets}
                      onClose={() => setPlacePanelOpen(false)}
                      onPlace={(asset) => {
                        const point = placeModelAt.current ?? cam.viewportApiRef.current?.pickCenterPoint() ?? undefined;
                        editing.placeObject({ sourcePath: asset.sourcePath, label: asset.label, data: asset.data }, point);
                        setPlacePanelOpen(false);
                      }}
                    />
                  ) : fillBetweenPanelOpen && fillBetweenSelection ? (
                    <FillBetweenPanel
                      objectLabel={browserObjectTitle({
                        objectId: fillBetweenSelection.objectId,
                        name: objFlow?.byId.get(fillBetweenSelection.objectId)?.name ?? '',
                        resources: objFlow?.byId.get(fillBetweenSelection.objectId)?.resources ?? '',
                      })}
                      count={fillBetweenCount}
                      onChangeCount={setFillBetweenCount}
                      onApply={editActions.applyFillBetween}
                      onClose={() => setFillBetweenPanelOpen(false)}
                    />
                  ) : null
                }
              />
            </div>
            {!shell.docksHidden && (
              <BottomDrawer
                shell={shell}
                tabs={drawerTabs}
                activeTab={shell.layout.drawerTab}
                open={shell.drawerOpen}
                height={shell.layout.drawerHeight}
                resizing={shell.dragging === 'drawer'}
                onClickTab={shell.clickDrawerTab}
                onToggleOpen={shell.toggleDrawer}
                onBeginResize={shell.beginDrawerResize}
                onResetSize={shell.resetDrawerHeight}
              />
            )}
          </div>

          {shell.sideOpen ? (
            <>
              <div
                className={shell.dragging === 'side' ? 'shellSplitter shellSplitterColumn isActive' : 'shellSplitter shellSplitterColumn'}
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize the side panels"
                style={{ order: shell.layout.inspectorDock === 'left' ? -1 : 1 }}
                onPointerDown={shell.beginSideResize}
                onDoubleClick={shell.resetSideWidth}
              />
              <div className={shell.layout.split ? 'shellSplitHost' : 'shellSideHost'} data-dock={shell.layout.inspectorDock} style={{ width: shell.layout.sideWidth, order: shell.layout.inspectorDock === 'left' ? -2 : 2 }}>
                <RightColumn
                  shell={shell}
                  outliner={outliner}
                  details={details}
                  world={world}
                  outlinerOpen={shell.layout.outlinerOpen}
                  outlinerShare={shell.layout.outlinerShare}
                  tab={shell.layout.sideTab}
                  resizing={shell.dragging === 'outliner'}
                  onToggleOutliner={shell.toggleOutliner}
                  onChangeTab={shell.setSideTab}
                  onBeginSplitResize={shell.beginOutlinerResize}
                  onResetSplit={shell.resetOutlinerShare}
                  onClose={() => shell.setSideOpen(false)}
                  detailsTitle={detailsTitle}
                />
              </div>
            </>
          ) : (
            !shell.docksHidden && (
              <div className="shellSideRail" style={{ order: shell.layout.inspectorDock === 'left' ? -2 : 2 }}>
                <IconButton size="sm" variant="ghost" icon={<PanelRightOpen size={14} />} tooltip="Show the Outliner and Details" tooltipSide="left" onClick={() => shell.setSideOpen(true)} />
                <IconButton size="sm" variant="ghost" icon={<MousePointer2 size={14} />} tooltip="Details" tooltipSide="left" onClick={() => shell.setSideTab('details')} />
                <IconButton size="sm" variant="ghost" icon={<Gauge size={14} />} tooltip="World" tooltipSide="left" onClick={() => shell.setSideTab('world')} />
                <IconButton size="sm" variant="ghost" icon={<PenLine size={14} />} tooltip="Outliner" tooltipSide="left" onClick={() => shell.setOutlinerOpen(true)} />
              </div>
            )
          )}
        </div>

        <StatusBar message={playing ? PLAYTEST_STATUS_MESSAGE : tool !== 'select' ? `${TOOL_INFO[tool].label}: ${TOOL_INFO[tool].hint} Esc goes back to Select.` : status} stats={statusStats} />
        <ToastViewport toasts={toasts.toasts} onDismiss={toasts.dismissToast} />
        <ShortcutOverlay open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
        {trackTool && track && !playing && (
          <TrackToolsDialog
            track={track}
            tool={trackTool}
            selected={selectedEntities}
            options={objectOptions}
            initialRoute={selected?.routePoint?.routeIndex}
            surface={editPick}
            onClose={() => setTrackTool(null)}
            onApply={(next, ids, status) => {
              if (trackTool === 'materials') {
                history.applyArchiveChange(next, refreshTrack);
                selection.setSelection({ ...selection.stateRef.current, meshes: [] });
                look.clearSurface();
                refreshTrack();
              } else {
                history.applyEditorChange(next, ids[0] ?? null, true, ids, { meshes: [], placedIds: [] });
                if (trackTool !== 'line') setLayerVisible('GOBJ', true);
              }
              setTrackTool(null);
              changeTool('select');
              setGameView(false);
              setStatus(status);
            }}
          />
        )}
        {commandsOpen && !playing && (
          <CommandPalette
            menus={[
              ...menus,
              { id: 'tools', label: 'Tools', sections: toolSections },
              { id: 'add', label: 'Add', sections: addSections },
              { id: 'play', label: 'Play', sections: [{ id: 'play', items: [
                { id: 'start', label: 'Play track', shortcut: 'Alt+P', disabled: !playtest.canPlaytest, disabledReason: playtest.disabledReason ?? undefined, onSelect: startPlaytest },
              ] }] },
            ]}
            onClose={() => setCommandsOpen(false)}
          />
        )}
        {recovery.open && (
          <RecoveryDialog drafts={recovery.drafts} onClose={recovery.close} onDiscard={recovery.discard} onRestore={key => {
            if (unsavedChanges && !window.confirm(`Recover ${key[2]} and replace the current edits?`)) return;
            recovery.close();
            void trackDocument.restoreDraft(key);
          }} />
        )}
        {contextMenu && !playing && (
          <ContextMenu x={contextMenu.x} y={contextMenu.y} sections={contextSections(contextMenu.hit)}
            onClose={() => setContextMenu((current) => current === contextMenu ? null : current)} />
        )}
        {portRequest && <ModelPortDialog request={portRequest} track={track} close={() => setPortRequest(null)} apply={applyModelPort} />}
        {studio.open && (
          <ModelStudio
            onClose={closeModelStudio}
            trackBridge={studioTrackBridge}
            initialOpen={studio.initial}
            initialMaterial={studio.material ?? null}
            onSaveToAssets={(fileName, bytes) => library.importBytes(fileName, bytes)}
          />
        )}
      </main>
    </ToastProvider>
    </RrFeaturesContext.Provider>
  );
}
