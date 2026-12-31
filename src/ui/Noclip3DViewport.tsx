import { useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type MutableRefObject, type PointerEvent, type ReactNode } from 'react';
import { mat4, vec3, vec4 } from 'gl-matrix';
import { BlenderCameraController, readNavigationPreset, saveNavigationPreset, type NavigationPreset } from './viewport/blenderNavigation';
import { ViewportToolbar } from './viewport/ViewportToolbar';
import {
  ORTHO_VIEW_ANGLES,
  ROTATION_SNAP_DEGREES,
  cameraSpeedValue,
  effectiveLighting,
  readCameraSpeed,
  readSnapGrid,
  readViewportSetting,
  saveViewportSetting,
  sceneViewMode,
  snapChangedAxes,
  snapValue,
  type ViewportProjection,
  type SceneViewMode,
} from './viewport/viewportSettings';
import ArrayBufferSlice from '../../vendor/noclip.website/src/ArrayBufferSlice';
import { CameraUpdateResult, FPSCameraController, OrthoCameraController, type Camera, type CameraController } from '../../vendor/noclip.website/src/Camera';
import { DataShare } from '../../vendor/noclip.website/src/DataShare';
import type { DataFetcher } from '../../vendor/noclip.website/src/DataFetcher';
import { getMatrixAxisY } from '../../vendor/noclip.website/src/MathHelpers';
import type { Destroyable, SceneContext } from '../../vendor/noclip.website/src/SceneBase';
import { InitErrorCode, initializeViewerWebGL2, resizeCanvas, type SceneGfx, type Viewer } from '../../vendor/noclip.website/src/viewer';
import { createSceneFromU8Buffer } from '../../vendor/noclip.website/src/rres/scenes';
import { buildPublicAssetUrl } from '../lib/assetPaths';
import { markerKindForSection, type EditorLineKind, type EditorMarkerKind } from '../../vendor/noclip.website/src/MarioKartWii/EditorOverlayStyle';
import {
  meshTransformFromGizmoPose,
  syncBrresViewportTransformSelectionPreview,
  toMeshViewportTransformSelection,
  type EditorMeshBoundsPayload,
  type EditorMeshPickPayload,
  type EditorMeshRendererScene,
  type ViewportTransformSelection,
} from '../lib/brresRenderAdapter';
import { buildU8 } from '../lib/u8';
import { toSurfacePick } from './viewport/surfacePicking';
import { sameSurface, toRendererHighlightRequests, type RendererSurfacePick, type SurfacePick, type SurfacePickingOptions, type SurfaceRendererScene } from '../lib/surfacePick';
import { gfxDeviceGetImpl_GL } from '../../vendor/noclip.website/src/gfx/platform/GfxPlatformWebGL2';
import {
  GRAVITY_AREA_TYPE,
  buildGravityOverlay,
  getAreaFramePoints,
  getGravityMode,
  gravityModeColors,
  gravityRecordsFromEntities,
  type GravityOverlay,
  type GravityTransformOverride,
} from '../lib/gravityField';
import { LoadingOverlay } from './components/LoadingOverlay';
import { sceneFraction, yieldToHost, type TrackLoadProgress } from '../lib/trackLoadProgress';
import { createPlaytestKartVisualState, type PlaytestCameraState, type PlaytestKartState, type PlaytestKartVisualState, type PlaytestRaceState, type PlaytestRuntime } from '../lib/playtest/types';
import { PlaytestKartAnimator, type PlaytestKartPose } from '../lib/playtest/kartAnimation';
import { PlaytestCameraController } from './playtest/playtestCamera';
import type { PlaytestViewportSession } from './playtest/usePlaytestSession';
import type { VisualRendererScene } from './visual/visualScene';
import type { AppendableKmpSection, KmpDocument, KmpEntity, KmpRoute, KmpRouteInsertTarget, Vec3 } from '../lib/kmp';
import { raycastDown, raycastMesh, snapPointToTriangleFeature } from '../lib/kcl';
import { pickRay } from '../lib/pickRay';
import { placeOnLayer, type Placement } from './viewport/objectPlacement';
import { alignedRotation, nearestSurface, previewGeometry, routeSpeeds, splineHandles } from '../lib/racingLine';
import { checkpointRoadHeights } from './viewport/checkpointGround';
import { checkpointGateCorners, checkpointGateForward, checkpointInsertLinks, resolveCheckpointLinks } from '../lib/checkpoint3d';
import { useRrFeatures } from './rrFeatures';
import type { FloorProbe } from '../lib/routeMotion/floor';
import { LIBRARY_ASSET_DRAG_TYPE } from '../lib/assetLibrary';
import { MATERIAL_DRAG_TYPE, TEXTURE_DRAG_TYPE } from './contentBrowser/browserEntries';
import type { TrackDocument } from '../lib/track';
import { describeEntity } from '../lib/track';
import {
  createIdentityMeshTransform,
  meshTargetKey,
  retargetMeshGranularity,
  type EditorMeshTarget,
  type ImportedMesh,
  type MeshEdit,
  type MeshSelectionGranularity,
  type MeshTransform,
} from '../lib/brresEditor';
import {
  buildOpeningCameraChain,
  eulerFromLookDirection,
  getOpeningSequenceDuration,
  sampleCameraPose,
  sampleOpeningSequence,
  type CameraPreviewDef,
} from '../lib/cameraPreview';
import {
  buildCameraOverlay,
  findCameraPreviewDef,
  toCameraPreviewDefs,
  type SceneOverlayCameraChainLink,
  type SceneOverlayCameraGizmo,
} from './viewport/cameraOverlay';
import { advancePreviewFrames, computePreviewCameraMatrix, toCameraFovY } from './viewport/cameraPlayback';
import { boxAround, boxSphere, fitDistance, mergeBoxes, planFrame, type FrameBox } from './viewport/framing';
import {
  KMP_VISIBILITY_KEYS,
  createVisibilityState,
  pathGroupColorRgb,
  type KmpVisibilityKey,
  type KmpVisibilityState,
} from './kmp/kmpSections';
import {
  applyMeshSelectionClick,
  describeMeshPick,
  makeMeshSelectionEntry,
  meshSelectionGizmoId,
  meshSelectionKeyFromGizmoId,
  toMeshTarget,
  updateMeshSelectionTransform,
  type MeshSelectionEntry,
} from './viewport/meshSelection';
import {
  CLICK_SLOP_PX,
  beginGesture,
  cameraLookDelta,
  cameraModeForButton,
  capturesOnPress,
  cursorForGesture,
  endsOnLostPointerCapture,
  isAdditiveSelection as isAdditiveSelectionModifier,
  isCollisionSnap as isCollisionSnapModifier,
  isContextClick,
  movedBeyondSlop,
  readModifiers,
  shouldCommitOnEnd,
  shouldSelectOnRelease,
  toViewportMouseButton,
  usesPointerLock,
  type CameraGestureMode,
  type GestureEndReason,
  type PointerModifiers,
  type ViewportGesture,
} from './viewport/pointerIntent';

/** One step of a "Refresh track" scene rebuild, reported to the shell. */
export interface SceneReloadEvent {
  phase: 'start' | 'done' | 'failed';
  /** A sentence for the status bar. Never a byte count or an internal name. */
  message: string;
}

interface Noclip3DViewportProps {
  track: TrackDocument | null;
  selectedId: string | null;
  selectedIds: string[];
  transformSelection?: ViewportTransformSelection | null;
  transformSelections?: ViewportTransformSelection[];
  showKmpEditorOverlay?: boolean;
  /**
   * Game view (Unreal's `G`): the track exactly as the game draws it. Every editor-only visual
   * (markers, route lines, checkpoint gates, area boxes, camera icons, gizmos, selection and hover
   * highlights, collision) is hidden and none of it can be picked. Meshes stay clickable.
   */
  gameView?: boolean;
  /** Per-item Outliner eye: these KMP entities draw nothing and cannot be picked. */
  hiddenEntityIds?: ReadonlySet<string> | readonly string[] | null;
  /**
   * A plain right-click (no drag) in the viewport. Never captures or locks the pointer; a
   * right-drag stays a camera look.
   */
  onContextMenu?: (hit: ViewportContextHit, position: { clientX: number; clientY: number }) => void;
  /** `'path'` draw tool: every plain left click on the track adds a point (collision-snapped). */
  onDrawPathPoint?: (position: Vec3) => void;
  /**
   * Show ▾ preview toggles (viewport only, never saved). Controlled when given; the owner then
   * applies them to the scene. The World tab holds the saved fog and depth-of-field values.
   */
  skyboxVisible?: boolean;
  onChangeSkyboxVisible?: (visible: boolean) => void;
  fogPreview?: boolean;
  onChangeFogPreview?: (enabled: boolean) => void;
  dofMode?: DofMode;
  onChangeDofMode?: (mode: DofMode) => void;
  /** Whether the track has fog / depth of field at all, so Show can say there is none. */
  fogAvailable?: boolean;
  dofAvailable?: boolean;
  /** Lit ▾ menu. Uncontrolled when omitted. */
  litMode?: LitMode;
  onChangeLitMode?: (mode: LitMode) => void;
  /** Drives the in-viewport CAME playback. `null` restores the free camera. */
  cameraPreview?: CameraPreviewRequest | null;
  /** Keeps the free camera aimed at this point while positioning intro camera captures. */
  cameraFocusTarget?: Vec3 | null;
  onCameraPreviewEnd?: () => void;
  /** Reports the playback clock every rendered frame. Written into a ref, never into state. */
  onCameraPreviewProgress?: (progress: CameraPreviewProgress) => void;
  /** Fired when a CAME view-point handle is dragged in the viewport. */
  onMoveCameraViewPoint?: (entity: KmpEntity, which: 'start' | 'end', position: Vec3) => void;
  /**
   * Camera mode: filled in with a small imperative API for the free camera and for picking the
   * point under the middle of the viewport. Cleared when the viewport unmounts.
   */
  cameraViewportApiRef?: MutableRefObject<CameraViewportApi | null>;
  /** Model mode: how much geometry one click selects. Uncontrolled by default. */
  meshGranularity?: MeshSelectionGranularity;
  /** Model mode: mesh edits to re-apply to the renderer when the scene (re)loads. */
  meshEdits?: MeshEdit[];
  /** Model mode: objects placed as course geometry, rendered as extra model instances. */
  importedMeshes?: ImportedMesh[];
  /** Resolves the BRRES bytes behind an imported mesh's `sourcePath`. */
  resolveImportedMeshSource?: (sourcePath: string) => Uint8Array | null;
  /**
   * Model mode: the selection, when the app drives it (from the outliner). Leave it undefined and
   * the viewport keeps its own; clicks in the viewport report through `onSelectMesh` either way.
   */
  meshSelection?: EditorMeshTarget[];
  onSelectMesh?: (target: EditorMeshTarget | null, options?: { additive?: boolean; targets?: EditorMeshTarget[]; placedIds?: string[] }) => void;
  onTransformMesh?: (target: EditorMeshTarget, transform: MeshTransform) => void;
  onTransformPlaced?: (id: string, transform: MeshTransform, copy?: boolean) => void;
  onChangeMeshGranularity?: (granularity: MeshSelectionGranularity) => void;
  /**
   * Visual mode: fired with the loaded Mario Kart Wii renderer after every scene (re)load, and
   * with `null` when the scene goes away. Visual mode drives the renderer's material/texture/
   * animation methods through it; see `src/ui/visual/visualScene.ts`.
   */
  onVisualSceneChange?: (scene: VisualRendererScene | null) => void;
  /**
   * Click-a-surface picking for any mode (Visual, Material, ...): a left click without drag picks
   * the course model, an object preview (item box, tree) or a placed model under the cursor and
   * reports its draw call and material; `highlight` outlines surfaces or every use of a material.
   * Ignored in Model mode, which has its own mesh picking. See docs/SURFACE-PICKING.md.
   */
  surfacePicking?: SurfacePickingOptions | null;
  /**
   * "Refresh track": bump this number to build the scene again from the track document as it is
   * right now, without changing which track is loaded.
   *
   * Material, texture and archive edits are normally hot-swapped into the running scene, but a
   * hot swap cannot always apply (a model the scene never loaded, a texture that changed size, a
   * whole archive that was replaced). Rebuilding is the honest fallback: it packs the edited
   * archives exactly as the initial load does, so whatever the user changed is on screen. The
   * camera, the camera controller and the editor's own scene state are carried across.
   */
  sceneRevision?: number;
  /** Progress of a `sceneRevision` rebuild, so the shell can show it and re-enable its button. */
  onSceneReload?: (event: SceneReloadEvent) => void;
  /**
   * Progress of the track being *read* (`useTrackDocument`). The viewport owns the loading
   * overlay because the overlay belongs over the viewport, and because the second half of the
   * bar -- building the scene -- only it knows about.
   */
  loadProgress?: TrackLoadProgress | null;
  fillBetweenPreviewPositions?: Vec3[];
  /**
   * A live playtest session. While it is set the viewport drives the physics runtime at a fixed
   * 60 Hz, renders the player kart, follows it with the race camera, and stops behaving like an
   * editor: no picking, no gizmos, no drops, no editor chrome.
   */
  playtestSession?: PlaytestViewportSession | null;
  /** Full-viewport overlay layer, used by the playtest HUD. Rendered above the canvas. */
  overlay?: ReactNode;
  smokeCommonUrl?: string | null;
  commonArchiveUrl?: string | null;
  tool: TransformTool;
  viewMode: ViewMode;
  collisionVisible: boolean;
  onChangeTool?: (tool: TransformTool) => void;
  onChangeViewMode?: (mode: ViewMode) => void;
  onChangeCollisionVisible?: (visible: boolean) => void;
  topRightOverlay?: ReactNode;
  getEntityLabel?: (entity: KmpEntity) => string;
  onSelect: (id: string | null, options?: { additive?: boolean }) => void;
  onSelectMany?: (ids: string[], options?: { additive?: boolean }) => void;
  onMoveEntity: (entity: KmpEntity, position: Vec3, rotation?: Vec3) => void;
  onRotateEntity?: (entity: KmpEntity, rotation: Vec3) => void;
  onScaleEntity?: (entity: KmpEntity, scale: Vec3) => void;
  onSelectTransformSelection?: (id: string | null) => void;
  onMoveTransformSelection?: (selection: ViewportTransformSelection, position: Vec3) => void;
  onRotateTransformSelection?: (selection: ViewportTransformSelection, rotation: Vec3) => void;
  onScaleTransformSelection?: (selection: ViewportTransformSelection, scale: Vec3) => void;
  onMoveCheckpointEndpoint?: (entity: KmpEntity, side: 'left' | 'right', position: Vec3) => void;
  surfaceSnap?: boolean;
  onChangeSurfaceSnap?: (enabled: boolean) => void;
  alignObjects?: boolean;
  placementObjectId?: number | null;
  onPickPlacementObject?: (point: Vec3) => void;
  onAddObject?: (objectId: number, position: Vec3, normal?: Vec3, source?: KmpEntity) => void;
  /** A custom model from My Assets dropped on the track; the id is the library asset id. */
  onPlaceLibraryAsset?: (assetId: string, position: Vec3) => void;
  /**
   * A Content Browser material or texture dropped on a surface. `payload` is the drag's JSON
   * (`MaterialDragPayload` / `TextureDragPayload`); the surface under the cursor is highlighted
   * while the drag is over it.
   */
  onDropOnSurface?: (drop: { kind: 'material' | 'texture'; payload: string; pick: SurfacePick }) => void;
  onAddKmpPoint?: (section: AppendableKmpSection, position: Vec3) => void;
  onInsertRoutePoint?: (target: KmpRouteInsertTarget, position: Vec3) => void;
  onInteractionStart?: () => void;
  onInteractionEnd?: () => void;

  // --- KMP mode ---------------------------------------------------------------
  /**
   * Controlled per-layer visibility. When set, the viewport's own eye panel and the KMP
   * outliner show the same state; when omitted the viewport keeps its own.
   */
  sectionVisibility?: Partial<KmpVisibilityState>;
  onChangeSectionVisibility?: (key: KmpVisibilityKey, visible: boolean) => void;
  /** Colours path points, segments and route lines by their group index. */
  pathGroupColors?: boolean;
  /** Draws the quad between consecutive checkpoints, so the driving corridor is visible. */
  showCheckpointQuads?: boolean;
  /**
   * When set, the start/end handles of that path type's groups are drawn and can be dragged
   * onto each other to connect two groups.
   */
  pathLinkSection?: PathLinkSection | null;
  onLinkPathGroups?: (section: PathLinkSection, from: number, to: number) => void;
  onUnlinkPathGroups?: (section: PathLinkSection, from: number, to: number) => void;
  /** `'checkpoint'` turns a plain left-drag across the track into a new checkpoint. */
  drawTool?: DrawTool;
  onDrawCheckpoint?: (start: Vec3, end: Vec3) => void;
  /** Called when the user finishes a draw gesture, so the shell can leave draw mode. */
  onDrawToolFinished?: () => void;
  /** The toolbar's Select (Q) button: leave any armed draw tool. Falls back to `onDrawToolFinished`. */
  onSelectTool?: () => void;
  /**
   * Focus: frames these things (any mix) so they fill the view, from a direction where nothing is
   * in the way. Bump `token` to frame the same things again.
   */
  frameRequest?: FrameRequest | null;
}

export interface FrameRequest {
  token: number;
  entityIds?: readonly string[];
  meshes?: readonly EditorMeshTarget[];
  placedIds?: readonly string[];
}

export type PathLinkSection = 'ENPT' | 'ITPT' | 'CKPT';
export type DrawTool = 'none' | 'checkpoint' | 'path';

export type TransformTool = 'translate' | 'rotate' | 'scale';
/**
 * Projection. `'normal'` is the perspective view; `'topdown'`, `'front'` and `'side'` are
 * orthographic. `'ortho'` is the angled orthographic view.
 */
export type ViewMode = ViewportProjection;
/** Lit ▾: the game's look, lighting off, wireframe, or the collision mesh instead of the model. */
export type LitMode = 'lit' | 'unlit' | 'wireframe' | 'collision';

/** What a plain right-click landed on. */
export type ViewportContextHit =
  | { kind: 'entity'; id: string }
  | { kind: 'placed'; id: string; position?: Vec3 }
  | { kind: 'mesh'; target: EditorMeshTarget; position?: Vec3 }
  | { kind: 'surface'; pick: SurfacePick }
  | { kind: 'none'; position?: Vec3 };
export interface CameraPreviewRequest {
  /** CAME entity id (`CAME-<n>`) or the raw CAME index. */
  cameraId: string;
  playing: boolean;
  /** Playback position in MKW frames (60 fps). */
  time: number;
  /** Play the whole opening chain starting at this camera instead of just this one. */
  sequence?: boolean;
  /**
   * Bump this to restart the playback clock at `time` without leaving preview mode. Used for
   * scrubbing while playing, for the replay button and for looping.
   */
  seek?: number;
}

/** Where the playback clock is, reported once per rendered frame. */
export interface CameraPreviewProgress {
  /** Playback position within the whole preview (a single shot, or the whole chain). */
  frames: number;
  /** The camera currently on screen. */
  cameraIndex: number;
  /** Playback position within that camera's own shot. */
  localFrames: number;
  /** How long the whole preview runs for; `0` when it has no fixed length. */
  totalFrames: number;
}

/** Free-camera and viewport-picking helpers the camera inspector needs. */
export interface CameraViewportApi {
  /** The free camera's eye, a point 2000 units ahead of it, and the matching KMP rotation. */
  getFreeCameraPose(): { position: Vec3; target: Vec3; rotation: Vec3; fovDegrees: number } | null;
  /** Puts the free camera at `position` looking at `target` (KMP units). */
  lookFrom(position: Vec3, target: Vec3): boolean;
  /** Pulls the free camera back so a camera marker and its sight line are both in view. */
  frameCamera(position: Vec3, target: Vec3): boolean;
  /** The collision (or ground-plane) point under the middle of the viewport, in KMP units. */
  pickCenterPoint(): Vec3 | null;
}
export type { ViewportTransformSelection } from '../lib/brresRenderAdapter';
export type { MeshSelectionGranularity, EditorMeshTarget } from '../lib/brresEditor';

type GizmoAxis = 'x' | 'y' | 'z';
type GizmoPlane = 'xy' | 'xz' | 'yz';

interface SceneOverlayPoint {
  id: string;
  section: string;
  position: Vec3;
  /** Marker shape and colour; the scene falls back to one per `section`. */
  kind?: EditorMarkerKind;
  /** Facing for the directional markers (start, respawn, cannon, camera), game space. */
  facing?: Vec3;
  /** GOBJ index: an object whose model is on screen shows the model instead of a marker. */
  objectIndex?: number;
  specialColor?: 'bulletBillCantStop';
  /** Per-point RGB override (0..1); used to colour path points by their group. */
  color?: [number, number, number];
  selected: boolean;
  hovered: boolean;
  invalid: boolean;
}

interface SceneOverlayLine {
  id: string;
  section: string;
  routeKey?: string;
  kind?: EditorLineKind;
  color?: [number, number, number];
  alpha?: number;
  /** Overrides the line kind's mid-segment direction arrow. */
  arrow?: boolean | 'curve';
  selected?: boolean;
  a: Vec3;
  b: Vec3;
}

interface SceneOverlayAxis {
  ownerId: string;
  axis: GizmoAxis;
  a: Vec3;
  b: Vec3;
  hovered: boolean;
  active: boolean;
}

interface SceneOverlayPlane {
  ownerId: string;
  plane: GizmoPlane;
  a: Vec3;
  b: Vec3;
  c: Vec3;
  d: Vec3;
  hovered: boolean;
  active: boolean;
}

interface SceneOverlayCenterHandle {
  ownerId: string;
  position: Vec3;
  hovered: boolean;
  active: boolean;
}

interface SceneOverlayCheckpointEndpoint {
  id: string;
  side: 'left' | 'right';
  position: Vec3;
}

interface SceneOverlayCollisionTriangle {
  a: Vec3;
  b: Vec3;
  c: Vec3;
  typeIndex: number;
}

interface SceneOverlayCheckpointWall {
  id: string;
  left: Vec3;
  right: Vec3;
  topY: number;
  /** Gate quad: left-bottom, right-bottom, right-top, left-top. */
  corners?: [Vec3, Vec3, Vec3, Vec3];
  variant?: 'normal' | 'key' | 'lap';
  hovered?: boolean;
  selected: boolean;
  invalid: boolean;
}

interface SceneOverlayAreaVolume {
  id: string;
  shape: number;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  selected: boolean;
  hovered: boolean;
  invalid: boolean;
}

interface SceneOverlayObjectBounds {
  id: string;
  objectIndex: number;
  objectId: number;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
}

interface SceneOverlayStartSlot {
  ownerId: string;
  slotIndex: number;
  position: Vec3;
  rotation: Vec3;
  selected: boolean;
  hovered: boolean;
}

interface SceneOverlayFillBetweenPreview {
  position: Vec3;
  index: number;
}

interface SceneOverlayRouteDeviationSegment {
  id: string;
  /** `ENPT`/`ITPT` for the route corridor, `CKPT` for the quad between two checkpoints. */
  section: string;
  color?: [number, number, number];
  aLeft: Vec3;
  aRight: Vec3;
  bLeft: Vec3;
  bRight: Vec3;
  selected: boolean;
  hovered: boolean;
}

interface SceneOverlayData {
  tool: TransformTool;
  points: SceneOverlayPoint[];
  lines: SceneOverlayLine[];
  centerHandle: SceneOverlayCenterHandle | null;
  axes: SceneOverlayAxis[];
  planes: SceneOverlayPlane[];
  checkpointEndpoints: SceneOverlayCheckpointEndpoint[];
  collisionTriangles: SceneOverlayCollisionTriangle[];
  checkpointWalls: SceneOverlayCheckpointWall[];
  areaVolumes: SceneOverlayAreaVolume[];
  objectBounds: SceneOverlayObjectBounds[];
  startSlots: SceneOverlayStartSlot[];
  fillBetweenPreview: SceneOverlayFillBetweenPreview[];
  routeDeviationSegments: SceneOverlayRouteDeviationSegment[];
  cameraGizmos: SceneOverlayCameraGizmo[];
  cameraChainLinks: SceneOverlayCameraChainLink[];
  /** Gravity fields (AREA type 71): volumes, gate chains and animated flow, in game units. */
  gravity: GravityOverlay;
}

const emptyGravityOverlay: GravityOverlay = { lines: [], triangles: [], flows: [], labels: [] };

function emptySceneOverlayData(tool: TransformTool): SceneOverlayData {
  return { tool, points: [], lines: [], centerHandle: null, axes: [], planes: [], checkpointEndpoints: [], collisionTriangles: [], checkpointWalls: [], areaVolumes: [], objectBounds: [], startSlots: [], fillBetweenPreview: [], routeDeviationSegments: [], cameraGizmos: [], cameraChainLinks: [], gravity: emptyGravityOverlay };
}

/** Gravity overlay for every gravity AREA, following the live drag preview. */
function buildViewportGravityOverlay(
  kmp: KmpDocument,
  previewTransform: EntityTransformPreview | null,
  selectedIds: ReadonlySet<string>,
  hoveredId: string | null,
  hiddenIds: ReadonlySet<string> | null,
): GravityOverlay {
  if (!kmp.entities.some((entity) => entity.section === 'AREA' && entity.area?.type === GRAVITY_AREA_TYPE)) return emptyGravityOverlay;
  const overrides = new Map<number, GravityTransformOverride>();
  if (previewTransform) {
    const moving = kmp.entities.find((entity) => entity.id === previewTransform.id);
    if (moving?.section === 'AREA') overrides.set(moving.index, { position: previewTransform.position, rotation: previewTransform.rotation, scale: previewTransform.scale });
  }
  const selected = new Set<number>();
  let hovered: number | null = null;
  for (const entity of kmp.entities) {
    if (entity.section !== 'AREA') continue;
    if (selectedIds.has(entity.id)) selected.add(entity.index);
    if (entity.id === hoveredId) hovered = entity.index;
  }
  const entities = hiddenIds ? kmp.entities.filter((entity) => !hiddenIds.has(entity.id)) : kmp.entities;
  return buildGravityOverlay(gravityRecordsFromEntities(entities, overrides), { selected, hovered });
}

/** Extra KMP-mode overlay content: group colouring, checkpoint quads and the two drag modes. */
interface KmpOverlayOptions {
  rrFeatures?: boolean;
  pathGroupColors?: boolean;
  showCheckpointQuads?: boolean;
  pathLinkSection?: PathLinkSection | null;
  pathLinkDrag?: PathLinkDragState | null;
  checkpointDraw?: CheckpointDrawState | null;
  /** Per-item Outliner eye: these entities draw nothing and cannot be picked. */
  hiddenIds?: ReadonlySet<string> | null;
}

interface RouteInsertPreview {
  position: Vec3;
  target: KmpRouteInsertTarget;
}

interface RouteInsertCandidate {
  position: Vec3;
  target: KmpRouteInsertTarget;
}

/** Geometry under the cursor, nearest first (see `pickWorldAtClient`). */
type WorldHit =
  | { kind: 'object'; entity: KmpEntity; surface: SurfacePick }
  | { kind: 'mesh'; pick: EditorMeshPickPayload; target: EditorMeshTarget; surface: SurfacePick | null }
  | { kind: 'surface'; surface: SurfacePick }
  | { kind: 'none' };

function isGizmoPick(pick: SceneOverlayPick | null): boolean {
  return pick !== null && (pick.kind === 'axis' || pick.kind === 'plane' || pick.kind === 'center');
}

type SceneOverlayPick =
  | { kind: 'point'; id: string }
  | { kind: 'center'; id: string }
  | { kind: 'plane'; id: string; plane: GizmoPlane }
  | { kind: 'axis'; id: string; axis: GizmoAxis }
  | { kind: 'checkpointEndpoint'; id: string; side: 'left' | 'right' }
  | { kind: 'cameraViewPoint'; id: string; which: 'start' | 'end' };

type GizmoHandleKey =
  | { kind: 'center'; id: string }
  | { kind: 'plane'; id: string; plane: GizmoPlane }
  | { kind: 'axis'; id: string; axis: GizmoAxis };

interface EntityTransformPreview {
  id: string;
  position: Vec3;
  rotation?: Vec3;
  scale?: Vec3;
}

interface TransformSelectionTarget {
  kind: 'kmp' | 'external';
  selection: ViewportTransformSelection;
  entity?: KmpEntity;
}

interface CameraFrame {
  eye: vec3;
  target: vec3;
}

interface TrackViewBounds {
  center: vec3;
  radius: number;
}

const CAMERA_WORLD_UP = vec3.fromValues(0, 1, 0);

interface ObjectGrab {
  dx: number;
  dy: number;
  height: number;
}

interface DragState {
  grab?: ObjectGrab;
  kind: 'entity';
  spline?: { original: Vec3; multiplier: number; planePoint: Vec3; planeNormal: Vec3; startHit: Vec3 };
  id: string;
  startX: number;
  startY: number;
  rotation?: Vec3;
  scale?: Vec3;
}

interface LinearGizmoDragState {
  kind: 'gizmo';
  mode: 'linear';
  id: string;
  axis: GizmoAxis;
  position: Vec3;
  axisOrigin: Vec3;
  axisDirection: Vec3;
  planePoint: Vec3;
  planeNormal: Vec3;
  startAxisOffset: number;
  rotation?: Vec3;
  scale?: Vec3;
}

interface AngularGizmoDragState {
  kind: 'gizmo';
  mode: 'angular';
  id: string;
  axis: GizmoAxis;
  center: Vec3;
  planeNormal: Vec3;
  angleBasisX: Vec3;
  angleBasisY: Vec3;
  startAngle: number;
  rotation: Vec3;
}

interface PlanarGizmoDragState {
  kind: 'gizmo';
  mode: 'planar';
  id: string;
  position: Vec3;
  planePoint: Vec3;
  planeNormal: Vec3;
  startHit: Vec3;
  rotation?: Vec3;
  scale?: Vec3;
}

interface UniformScaleGizmoDragState {
  kind: 'gizmo';
  mode: 'uniformScale';
  id: string;
  center: Vec3;
  planeNormal: Vec3;
  startHit: Vec3;
  startRadius: number;
  scale: Vec3;
}

interface PlanarScaleGizmoDragState {
  kind: 'gizmo';
  mode: 'planarScale';
  id: string;
  plane: GizmoPlane;
  center: Vec3;
  planePoint: Vec3;
  planeNormal: Vec3;
  startU: number;
  startV: number;
  scale: Vec3;
}

type GizmoDragState = LinearGizmoDragState | AngularGizmoDragState | PlanarGizmoDragState | UniformScaleGizmoDragState | PlanarScaleGizmoDragState;

interface CheckpointDragState {
  kind: 'checkpointEndpoint';
  id: string;
  side: 'left' | 'right';
}

interface CameraViewPointDragState {
  kind: 'cameraViewPoint';
  id: string;
  which: 'start' | 'end';
}

type ActiveDragState = DragState | GizmoDragState | CheckpointDragState | CameraViewPointDragState;

/** The camera half of a pointer gesture: only set while the pointer is actually driving the view. */
interface CameraLookDragState {
  mode: CameraGestureMode;
  lastClientX: number;
  lastClientY: number;
  pointerId: number;
  pointerLocked: boolean;
  skipNextDelta: boolean;
  /** Alt+left orbit: the point the camera swings around, in scene units. */
  pivot: vec3 | null;
}

interface PendingEntityDragState {
  id: string;
  surface: SurfacePick | null;
  pointerId: number;
  startX: number;
  startY: number;
  additive: boolean;
}

type PendingInteractionCommit =
  | { kind: 'moveEntity'; entity: KmpEntity; position: Vec3; rotation?: Vec3 }
  | { kind: 'rotateEntity'; entity: KmpEntity; rotation: Vec3 }
  | { kind: 'scaleEntity'; entity: KmpEntity; scale: Vec3 }
  | { kind: 'moveTransformSelection'; selection: ViewportTransformSelection; position: Vec3 }
  | { kind: 'rotateTransformSelection'; selection: ViewportTransformSelection; rotation: Vec3 }
  | { kind: 'scaleTransformSelection'; selection: ViewportTransformSelection; scale: Vec3 }
  | { kind: 'moveCheckpointEndpoint'; entity: KmpEntity; side: 'left' | 'right'; position: Vec3 }
  | { kind: 'moveCameraViewPoint'; entity: KmpEntity; which: 'start' | 'end'; position: Vec3 }
  | { kind: 'transformMesh'; target: EditorMeshTarget; transform: MeshTransform };

interface MarqueeSelectionState {
  additive: boolean;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

interface RouteVisibilityItem {
  key: RouteVisibilityKey;
  label: string;
}

/** In-progress drag from one path group's end handle towards another group's start handle. */
interface PathLinkDragState {
  section: PathLinkSection;
  fromGroup: number;
  /** `'end'` drags forwards (from -> to); `'start'` drags backwards (to -> from). */
  fromSide: 'start' | 'end';
  anchor: Vec3;
  cursor: Vec3;
  hoverGroup: number | null;
}

/** In-progress "draw a checkpoint across the track" gesture. */
interface CheckpointDrawState {
  start: Vec3;
  current: Vec3;
}

/** Overlay id prefix for the group connection handles; never a real KMP entity id. */
const PATH_LINK_HANDLE_PREFIX = '__path-link__';

function pathLinkHandleId(section: PathLinkSection, groupIndex: number, side: 'start' | 'end'): string {
  return `${PATH_LINK_HANDLE_PREFIX}${section}:${groupIndex}:${side}`;
}

function parsePathLinkHandleId(id: string): { section: PathLinkSection; groupIndex: number; side: 'start' | 'end' } | null {
  if (!id.startsWith(PATH_LINK_HANDLE_PREFIX)) return null;
  const [section, rawGroup, side] = id.slice(PATH_LINK_HANDLE_PREFIX.length).split(':');
  const groupIndex = Number(rawGroup);
  if (!Number.isInteger(groupIndex) || (side !== 'start' && side !== 'end')) return null;
  if (section !== 'ENPT' && section !== 'ITPT' && section !== 'CKPT') return null;
  return { section, groupIndex, side };
}

/** The KMP outliner and the viewport share one vocabulary of visibility layers. */
type RouteVisibilityKey = KmpVisibilityKey;
export type DofMode = 'full' | 'reduced' | 'off';

const MKW_RENDER_SCALE = 0.1;
const ENTITY_DRAG_START_THRESHOLD_PX = CLICK_SLOP_PX;
const ROUTE_INSERT_SNAP_MAX_DISTANCE = 900;
/** Shorter drags than this are treated as a mis-click rather than a new checkpoint. */
const MIN_CHECKPOINT_DRAW_WIDTH = 200;
/** Numpad view shortcuts, matching the habit of every other 3D editor. */
/** Blender's numpad views; Numpad 5 toggles between perspective and the angled ortho view. */
const NUMPAD_VIEW_MODES: Record<string, ViewMode | undefined> = {
  Numpad1: 'front',
  Numpad3: 'side',
  Numpad7: 'topdown',
  Numpad0: 'normal',
};
const CAMERA_MOVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyQ', 'KeyE', 'PageUp', 'PageDown', 'Space', 'KeyC', 'ControlLeft', 'ControlRight'] as const;
const startSlotPixelCenterX = 59;
const startSlotWidePixelWidth = 50;
const startSlotWidePixelDepth = 256;
const startSlotNarrowPixelDepth = 229;
const startSlotPixelOffsets = [
  { x: 19.5, y: 14.5 },
  { x: 51.5, y: 32.5 },
  { x: 83.5, y: 50.5 },
  { x: 35.5, y: 88.5 },
  { x: 67.5, y: 106.5 },
  { x: 99.5, y: 125.5 },
  { x: 19.5, y: 159.5 },
  { x: 51.5, y: 177.5 },
  { x: 83.5, y: 195.5 },
  { x: 35.5, y: 233.5 },
  { x: 67.5, y: 251.5 },
  { x: 99.5, y: 270.5 },
] as const;

function getTrackViewBounds(track: Pick<TrackDocument, 'kmp' | 'kcl'>): TrackViewBounds | null {
  const min = vec3.fromValues(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY);
  const max = vec3.fromValues(Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY);

  const expand = (point: { x: number; y: number; z: number }) => {
    min[0] = Math.min(min[0], point.x);
    min[1] = Math.min(min[1], point.y);
    min[2] = Math.min(min[2], point.z);
    max[0] = Math.max(max[0], point.x);
    max[1] = Math.max(max[1], point.y);
    max[2] = Math.max(max[2], point.z);
  };

  for (const triangle of track.kcl?.triangles ?? []) {
    expand(triangle.a);
    expand(triangle.b);
    expand(triangle.c);
  }
  for (const entity of track.kmp?.entities ?? []) expand(entity.position);

  if (!Number.isFinite(min[0]) || !Number.isFinite(max[0])) return null;

  const center = vec3.fromValues(
    ((min[0] + max[0]) * 0.5) * MKW_RENDER_SCALE,
    ((min[1] + max[1]) * 0.5) * MKW_RENDER_SCALE,
    ((min[2] + max[2]) * 0.5) * MKW_RENDER_SCALE,
  );
  const spanX = (max[0] - min[0]) * MKW_RENDER_SCALE;
  const spanY = (max[1] - min[1]) * MKW_RENDER_SCALE;
  const spanZ = (max[2] - min[2]) * MKW_RENDER_SCALE;
  const radius = Math.max(240, Math.hypot(spanX, spanZ) * 0.65, spanY * 1.1);

  return { center, radius };
}

export function getInitialCameraFrame(track: Pick<TrackDocument, 'kmp' | 'kcl'>): CameraFrame {
  const start = track.kmp?.entities.find(isRaceStartPointEntity);
  if (start) {
    const fromGrid = (x: number, y: number, z: number) => {
      const p = transformLocalOffset(start.position, start.rotation, x, y, z);
      return vec3.fromValues(p.x * MKW_RENDER_SCALE, p.y * MKW_RENDER_SCALE, p.z * MKW_RENDER_SCALE);
    };
    return { eye: fromGrid(-1200, 2600, -4500), target: fromGrid(0, 0, 2000) };
  }
  const bounds = getTrackViewBounds(track);
  if (!bounds) {
    return {
      eye: vec3.fromValues(0, 900, 2200),
      target: vec3.fromValues(0, 0, 0),
    };
  }

  return {
    eye: vec3.fromValues(bounds.center[0] + bounds.radius * 0.55, bounds.center[1] + bounds.radius * 0.45, bounds.center[2] + bounds.radius * 1.35),
    target: bounds.center,
  };
}

/**
 * Camera controller used while a CAME preview is playing: it ignores all input so the
 * fly controls cannot fight the scripted camera. The previous controller is restored
 * when the preview stops.
 */
class PreviewCameraController implements CameraController {
  public camera!: Camera;
  public forceUpdate = false;
  private dirty = true;

  public cameraUpdateForced(): void {
    this.dirty = true;
  }

  public update(): CameraUpdateResult {
    if (!this.dirty) return CameraUpdateResult.Unchanged;
    this.dirty = false;
    return CameraUpdateResult.Changed;
  }

  public setSceneMoveSpeedMult(): void {
  }

  public getKeyMoveSpeed(): number | null {
    return null;
  }

  public setKeyMoveSpeed(): void {
  }
}

function applyCameraSpeed(viewer: Viewer, level: number) {
  const controller = viewer.cameraController;
  if (!(controller instanceof FPSCameraController)) return;
  const speed = cameraSpeedValue(level);
  if (controller.getKeyMoveSpeed() !== speed) controller.setKeyMoveSpeed(speed);
}

function applyFPSCameraFrame(controller: FPSCameraController, frame: CameraFrame) {
  const camera = controller.camera;
  if (!camera) return;
  mat4.targetTo(camera.worldMatrix, frame.eye, frame.target, CAMERA_WORLD_UP);
  vec3.zero(camera.linearVelocity);
  camera.worldMatrixUpdated();
  controller.cameraUpdateForced();
  if (controller instanceof BlenderCameraController) controller.setFrame(frame.eye, frame.target);
  controller.forceUpdate = true;
}

export function Noclip3DViewport({
  track,
  selectedId,
  selectedIds,
  transformSelection = null,
  transformSelections = [],
  showKmpEditorOverlay = true,
  gameView = false,
  cameraPreview = null,
  cameraFocusTarget = null,
  onCameraPreviewEnd,
  onCameraPreviewProgress,
  onMoveCameraViewPoint,
  cameraViewportApiRef,
  meshGranularity,
  meshEdits,
  importedMeshes,
  resolveImportedMeshSource,
  meshSelection,
  onSelectMesh,
  onTransformMesh,
  onTransformPlaced,
  onChangeMeshGranularity,
  onVisualSceneChange,
  surfacePicking: surfacePickingProp = null,
  sceneRevision = 0,
  loadProgress = null,
  onSceneReload,
  fillBetweenPreviewPositions = [],
  playtestSession = null,
  overlay,
  smokeCommonUrl = null,
  commonArchiveUrl = null,
  tool,
  viewMode,
  collisionVisible,
  onChangeTool,
  onChangeViewMode,
  onChangeCollisionVisible,
  topRightOverlay,
  getEntityLabel = describeEntity,
  onSelect,
  onSelectMany,
  onMoveEntity,
  onRotateEntity,
  onScaleEntity,
  onSelectTransformSelection,
  onMoveTransformSelection,
  onRotateTransformSelection,
  onScaleTransformSelection,
  onMoveCheckpointEndpoint,
  surfaceSnap = true,
  onChangeSurfaceSnap,
  alignObjects = false,
  placementObjectId = null,
  onPickPlacementObject,
  onAddObject,
  onPlaceLibraryAsset,
  onDropOnSurface,
  onAddKmpPoint,
  onInsertRoutePoint,
  onInteractionStart,
  onInteractionEnd,
  sectionVisibility,
  onChangeSectionVisibility,
  pathGroupColors = false,
  showCheckpointQuads = false,
  pathLinkSection = null,
  onLinkPathGroups,
  onUnlinkPathGroups,
  drawTool = 'none',
  onDrawCheckpoint,
  onDrawToolFinished,
  onSelectTool,
  frameRequest = null,
  hiddenEntityIds = null,
  onContextMenu,
  onDrawPathPoint,
  litMode: litModeProp,
  skyboxVisible: skyboxVisibleProp,
  onChangeSkyboxVisible,
  fogPreview: fogPreviewProp,
  onChangeFogPreview,
  dofMode: dofModeProp,
  onChangeDofMode,
  fogAvailable,
  dofAvailable,
  onChangeLitMode,
}: Noclip3DViewportProps) {
  const rrFeatures = useRrFeatures();
  const rrFeaturesRef = useRef(rrFeatures);
  rrFeaturesRef.current = rrFeatures;
  const smokeMode = typeof window !== 'undefined' && new URL(window.location.href).searchParams.has('smokeTrack');
  const smokeAddObjectId =
    typeof window !== 'undefined'
      ? (() => {
          const value = new URL(window.location.href).searchParams.get('smokeAddObject');
          const parsed = value ? Number(value) : NaN;
          return Number.isFinite(parsed) ? parsed : null;
        })()
      : null;
  // Dev hook: `window.__mkwViewport.surface.inject(options)` turns surface picking on without a mode.
  const [devSurfacePicking, setDevSurfacePicking] = useState<SurfacePickingOptions | null>(null);
  const surfacePicking: SurfacePickingOptions | null = (import.meta.env.DEV ? devSurfacePicking : null) ?? surfacePickingProp;
  const viewportRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const uiContainerRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<Viewer | null>(null);
  const [navigationPreset, setNavigationPreset] = useState<NavigationPreset>(readNavigationPreset);
  const navigationPresetRef = useRef(navigationPreset);
  navigationPresetRef.current = navigationPreset;
  const sceneRef = useRef<SceneGfx | null>(null);
  const destroyablePoolRef = useRef<Destroyable[]>([]);
  const frameRef = useRef<number | null>(null);
  const interactionCommitFrameRef = useRef<number | null>(null);
  const pendingInteractionCommitRef = useRef<PendingInteractionCommit | null>(null);
  const smokeProbeFrameRef = useRef(0);
  const smokePlacementDoneRef = useRef(false);
  const smokePlacementUsedCollisionRef = useRef(false);
  const smokeMouseLookDoneRef = useRef(false);
  const smokeViewportSampleRef = useRef<'pending' | 'blank' | 'nonblank'>('pending');
  const trackRef = useRef<TrackDocument | null>(null);
  // Held in a ref so a new callback identity never re-runs the (expensive) scene load effect.
  const visualSceneChangeRef = useRef(onVisualSceneChange);
  visualSceneChangeRef.current = onVisualSceneChange;
  const deliveredVisualSceneRef = useRef<(SceneGfx & VisualRendererScene) | null>(null);
  const onSceneReloadRef = useRef(onSceneReload);
  onSceneReloadRef.current = onSceneReload;
  /**
   * The scene key the current scene was built from, so the load effect can tell a "Refresh track"
   * rebuild (same track, keep the camera) from a genuinely new track (frame it from the start).
   * `undefined` until the first load runs.
   */
  const loadedSceneKeyRef = useRef<string | null | undefined>(undefined);
  /**
   * Incremented every time a scene finishes loading. Effects that push editor state into the
   * renderer (mesh edits, placed objects, depth of field, the editor mode) watch it, so a rebuilt
   * scene gets everything re-applied even though the track itself did not change.
   */
  const [sceneEpoch, setSceneEpoch] = useState(0);
  /** Hands the scene to Visual mode at most once per scene, from wherever it becomes available. */
  const deliverVisualScene = (scene: (SceneGfx & VisualRendererScene) | null) => {
    const notify = visualSceneChangeRef.current;
    // Nothing is recorded while no mode is listening, so the scene is still delivered to Visual
    // mode when it is switched on after the track has already loaded.
    if (!notify || deliveredVisualSceneRef.current === scene) return;
    deliveredVisualSceneRef.current = scene;
    notify(scene);
  };
  const collisionVisibleRef = useRef(collisionVisible);
  const selectedIdRef = useRef<string | null>(selectedId);
  const selectedIdsRef = useRef<string[]>(selectedIds);
  const toolRef = useRef<TransformTool>(tool);
  const viewModeRef = useRef<ViewMode>(viewMode);
  const routeVisibilityRef = useRef<Record<RouteVisibilityKey, boolean>>(createVisibilityState(true));
  const hoveredIdRef = useRef<string | null>(null);
  const hoveredHandleRef = useRef<GizmoHandleKey | null>(null);
  const activeHandleRef = useRef<GizmoHandleKey | null>(null);
  const overlayCameraPositionRef = useRef<Vec3 | null>(null);
  const currentSceneOverlayDataRef = useRef<((track: TrackDocument | null, selectedId: string | null) => SceneOverlayData) | null>(null);
  const placedDrag = useRef<{ selection: ViewportTransformSelection; grab: ObjectGrab; hit: Placement | null; copy: boolean } | null>(null);
  const copyDrag = useRef<{ source: KmpEntity; grab: ObjectGrab; target: Placement | null } | null>(null);
  const objectTools = useRef({ placementObjectId, surfaceSnap, alignObjects, onAddObject, onPickPlacementObject });
  objectTools.current = { placementObjectId, surfaceSnap, alignObjects, onAddObject, onPickPlacementObject };
  const draggingEntityRef = useRef<ActiveDragState | null>(null);
  const pendingEntityDragRef = useRef<PendingEntityDragState | null>(null);
  const cameraLookDragRef = useRef<CameraLookDragState | null>(null);
  /** The one gesture the viewport is currently running. Exactly one pointer at a time. */
  const pointerGestureRef = useRef<ViewportGesture | null>(null);
  /** Puts the renderer back where the document says the thing is, for a cancelled drag. */
  const dragRevertRef = useRef<(() => void) | null>(null);
  /** Why the browser refused pointer lock, for the dev hook. A refusal is not an error. */
  const pointerLockDeniedRef = useRef<string | null>(null);
  const [status, setStatus] = useState('Drop a Mario Kart Wii .szs track anywhere in the editor');
  const [viewerReady, setViewerReady] = useState(false);
  const [viewerFailed, setViewerFailed] = useState(false);
  const [smokeViewportSample, setSmokeViewportSample] = useState<'pending' | 'blank' | 'nonblank'>('pending');
  const [smokeSelectedGobjRendered, setSmokeSelectedGobjRendered] = useState<'pending' | 'yes' | 'no'>('pending');
  const [smokeSelectedGobjSnapped, setSmokeSelectedGobjSnapped] = useState<'pending' | 'yes' | 'no'>('pending');
  const [smokeMouseLookWorked, setSmokeMouseLookWorked] = useState<'pending' | 'yes' | 'no'>('pending');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [hoveredHandle, setHoveredHandle] = useState<GizmoHandleKey | null>(null);
  const [previewTransform, setPreviewTransform] = useState<EntityTransformPreview | null>(null);
  const [routeInsertPreview, setRouteInsertPreview] = useState<RouteInsertPreview | null>(null);
  // Preview-only. Uncontrolled unless the app passes them (it does: World and Show share them).
  const [internalDofMode, setInternalDofMode] = useState<DofMode>('off');
  const [internalFog, setInternalFog] = useState(true);
  const [internalSkybox, setInternalSkybox] = useState(true);
  const previewControlled = dofModeProp !== undefined;
  const dofMode = dofModeProp ?? internalDofMode;
  const fogEnabled = fogPreviewProp ?? internalFog;
  const skyboxVisible = skyboxVisibleProp ?? internalSkybox;
  const setDofMode = (mode: DofMode) => (onChangeDofMode ? onChangeDofMode(mode) : setInternalDofMode(mode));
  const setFogEnabled = (on: boolean) => (onChangeFogPreview ? onChangeFogPreview(on) : setInternalFog(on));
  const setSkyboxVisible = (on: boolean) => (onChangeSkyboxVisible ? onChangeSkyboxVisible(on) : setInternalSkybox(on));
  const [internalLitMode, setInternalLitMode] = useState<LitMode>('lit');
  const playtestActive = playtestSession != null;
  const litMode = effectiveLighting(litModeProp ?? internalLitMode, playtestActive, gameView);
  const litModeRef = useRef(litMode);
  litModeRef.current = litMode;
  const [snapEnabled, setSnapEnabled] = useState(() => readViewportSetting('snap', 'off') === 'on');
  const [snapGrid, setSnapGrid] = useState(() => readSnapGrid());
  const snapRef = useRef<number | null>(null);
  snapRef.current = snapEnabled ? snapGrid : null;
  const [cameraSpeed, setCameraSpeed] = useState(() => readCameraSpeed());
  const cameraSpeedRef = useRef(cameraSpeed);
  cameraSpeedRef.current = cameraSpeed;
  const [internalRouteVisibility, setInternalRouteVisibility] = useState<Record<RouteVisibilityKey, boolean>>(createVisibilityState(true));
  // A stable signature so the controlled object identity does not re-run the overlay effect.
  const controlledVisibilitySignature = sectionVisibility
    ? KMP_VISIBILITY_KEYS.map((key) => (sectionVisibility[key] === false ? '0' : '1')).join('')
    : null;
  const routeVisibility = useMemo<Record<RouteVisibilityKey, boolean>>(
    () => {
      if (controlledVisibilitySignature === null) return internalRouteVisibility;
      const state = createVisibilityState(true);
      for (const key of KMP_VISIBILITY_KEYS) if (sectionVisibility?.[key] === false) state[key] = false;
      return state;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [controlledVisibilitySignature, internalRouteVisibility],
  );
  /** Single entry point for a layer toggle, so controlled and uncontrolled behave the same. */
  function setLayerVisible(key: RouteVisibilityKey, visible: boolean) {
    if (onChangeSectionVisibility) onChangeSectionVisibility(key, visible);
    else setInternalRouteVisibility((current) => ({ ...current, [key]: visible }));
  }
  /** Same, for the mode presets that flip several layers at once. */
  const onChangeSectionVisibilityRef = useRef(onChangeSectionVisibility);
  onChangeSectionVisibilityRef.current = onChangeSectionVisibility;
  const [pathLinkDrag, setPathLinkDrag] = useState<PathLinkDragState | null>(null);
  const pathLinkDragRef = useRef<PathLinkDragState | null>(null);
  const [checkpointDraw, setCheckpointDraw] = useState<CheckpointDrawState | null>(null);
  const checkpointDrawRef = useRef<CheckpointDrawState | null>(null);
  const [marqueeSelection, setMarqueeSelection] = useState<MarqueeSelectionState | null>(null);
  const marqueeSelectionRef = useRef<MarqueeSelectionState | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number; snapToFeatures: boolean; altKey: boolean } | null>(null);
  const onMoveEntityRef = useRef(onMoveEntity);
  const onRotateEntityRef = useRef(onRotateEntity);
  const onScaleEntityRef = useRef(onScaleEntity);
  const transformSelectionRef = useRef<ViewportTransformSelection | null>(transformSelection);
  const transformSelectionsRef = useRef<ViewportTransformSelection[]>(transformSelections);
  const showKmpEditorOverlayRef = useRef(showKmpEditorOverlay);
  const gameViewRef = useRef(gameView);
  const hiddenEntityKey = hiddenEntityIds ? [...hiddenEntityIds].sort().join('|') : '';
  // Keyed on the contents, so a new array with the same ids does not rebuild the overlay.
  const hiddenEntitySet = useMemo<ReadonlySet<string> | null>(
    () => (hiddenEntityKey ? new Set(hiddenEntityKey.split('|')) : null),
    [hiddenEntityKey],
  );
  const hiddenEntityIdsRef = useRef<ReadonlySet<string> | null>(hiddenEntitySet);
  hiddenEntityIdsRef.current = hiddenEntitySet;
  const onContextMenuRef = useRef(onContextMenu);
  onContextMenuRef.current = onContextMenu;
  const drawToolRef = useRef(drawTool);
  drawToolRef.current = drawTool;
  const onDrawPathPointRef = useRef(onDrawPathPoint);
  onDrawPathPointRef.current = onDrawPathPoint;
  const onSelectTransformSelectionRef = useRef(onSelectTransformSelection);
  const onMoveTransformSelectionRef = useRef(onMoveTransformSelection);
  const onRotateTransformSelectionRef = useRef(onRotateTransformSelection);
  const onScaleTransformSelectionRef = useRef(onScaleTransformSelection);
  const onMoveCheckpointEndpointRef = useRef(onMoveCheckpointEndpoint);
  const onMoveCameraViewPointRef = useRef(onMoveCameraViewPoint);
  const onSelectMeshRef = useRef(onSelectMesh);
  const surfacePickingRef = useRef<SurfacePickingOptions | null>(surfacePicking);
  // Surface picking: the surface under the pointer, and the pending once-per-frame hover pick.
  const hoveredSurfaceRef = useRef<SurfacePick | null>(null);
  const surfaceHoverFrameRef = useRef<number | null>(null);
  const surfaceHoverPointRef = useRef<{ x: number; y: number } | null>(null);
  const onTransformMeshRef = useRef(onTransformMesh);
  const onTransformPlacedRef = useRef(onTransformPlaced);
  const onChangeMeshGranularityRef = useRef(onChangeMeshGranularity);
  const onCameraPreviewEndRef = useRef(onCameraPreviewEnd);
  const devCaptureRef = useRef<{ request: boolean; dataUrl: string | null }>({ request: false, dataUrl: null });
  const [internalMeshGranularity, setInternalMeshGranularity] = useState<MeshSelectionGranularity>('component');
  const activeMeshGranularity = meshGranularity ?? internalMeshGranularity;
  const meshGranularityRef = useRef<MeshSelectionGranularity>(activeMeshGranularity);
  const [meshSelections, setMeshSelections] = useState<MeshSelectionEntry[]>([]);
  const meshSelectionsRef = useRef<MeshSelectionEntry[]>(meshSelections);
  const [hoveredMeshKey, setHoveredMeshKey] = useState<string | null>(null);
  const hoveredMeshRef = useRef<{ key: string; target: EditorMeshTarget } | null>(null);
  /** Mesh edits currently pushed into the renderer, so they can be lifted when they go away. */
  const appliedMeshEditsRef = useRef<Map<string, EditorMeshTarget>>(new Map());
  /** Meshes that currently have duplicates in the renderer, so they can be cleared. */
  const appliedMeshCopiesRef = useRef<Map<string, EditorMeshTarget>>(new Map());
  /** Placed-object id to the renderer instance standing in for it. */
  const importedMeshInstancesRef = useRef<Map<string, { instanceId: string; signature: string }>>(new Map());
  const resolveImportedMeshSourceRef = useRef(resolveImportedMeshSource);
  const cameraPreviewRef = useRef<CameraPreviewRequest | null>(cameraPreview);
  const cameraFocusTargetRef = useRef(cameraFocusTarget);
  /** Dev-hook override so `window.__mkwViewport.previewCamera` survives re-renders. */
  const devCameraPreviewRef = useRef<CameraPreviewRequest | null | undefined>(undefined);
  const cameraPreviewStateRef = useRef<{
    frames: number;
    lastTimeMs: number | null;
    savedCameraMatrix: mat4 | null;
    savedFovY: number | null;
    active: boolean;
    sequence: ReturnType<typeof buildOpeningCameraChain> | null;
    startIndex: number;
    seek: number | undefined;
  }>({ frames: 0, lastTimeMs: null, savedCameraMatrix: null, savedFovY: null, active: false, sequence: null, startIndex: 0, seek: undefined });
  const onCameraPreviewProgressRef = useRef(onCameraPreviewProgress);
  const cameraPreviewMatrixRef = useRef(mat4.create());
  const cameraPreviewDefsRef = useRef<CameraPreviewDef[]>([]);
  const previousCameraControllerRef = useRef<CameraController | null>(null);
  const playtestSessionRef = useRef<PlaytestViewportSession | null>(playtestSession);
  const playtestStateRef = useRef<PlaytestFrameState>(createPlaytestFrameState());
  const cameraPreviewLabelRef = useRef<string | null>(null);
  const [cameraPreviewLabel, setCameraPreviewLabel] = useState<string | null>(null);
  const selected = track?.kmp?.entities.find((entity) => entity.id === selectedId) ?? null;
  const selectionHudLabel = useMemo(() => {
    const label = transformSelection?.label ?? (selected ? getEntityLabel(selected) : null);
    if (!selected?.routePoint || !track?.kmp) return label;
    const route = track.kmp.routes[selected.routePoint.routeIndex];
    if (!route) return label;
    const speed = routeSpeeds(route, track.kmp.entities)[selected.routePoint.pointIndex];
    const handles = splineHandles(route, selected.routePoint.pointIndex, previewGeometry(route));
    return [label, speed && 'Target ' + speed.label, handles.length > 0 && 'Drag gold handles to move adjacent points'].filter(Boolean).join(' · ');
  }, [transformSelection?.label, selected, getEntityLabel, track?.kmp]);
  const sceneKey = track ? getSceneKey(track) : null;
  // What the scene build is doing right now, and which build has already settled. `settledScene`
  // is derived state rather than a ref so the overlay can stay up between the document arriving
  // and the scene effect running -- otherwise it would blink off for a frame in between.
  const [sceneProgress, setSceneProgress] = useState<TrackLoadProgress | null>(null);
  const [settledScene, setSettledScene] = useState<string | null>(null);
  const sceneBuildKey = sceneKey === null ? null : `${sceneKey}#${sceneRevision}`;
  const sceneSettledRef = useRef(false);
  sceneSettledRef.current = sceneBuildKey !== null && settledScene === sceneBuildKey;
  const gobjSignature = track ? getGobjSignature(track) : 'nogobj';
  const routeItems = track ? getRouteVisibilityItems(track) : [];
  trackRef.current = track;
  collisionVisibleRef.current = collisionVisible;
  selectedIdRef.current = selectedId;
  selectedIdsRef.current = selectedIds;
  toolRef.current = tool;
  viewModeRef.current = viewMode;
  routeVisibilityRef.current = routeVisibility;
  pathLinkDragRef.current = pathLinkDrag;
  checkpointDrawRef.current = checkpointDraw;
  hoveredIdRef.current = hoveredId;
  hoveredHandleRef.current = hoveredHandle;
  onMoveEntityRef.current = onMoveEntity;
  onRotateEntityRef.current = onRotateEntity;
  onScaleEntityRef.current = onScaleEntity;
  transformSelectionRef.current = transformSelection;
  transformSelectionsRef.current = transformSelections;
  showKmpEditorOverlayRef.current = showKmpEditorOverlay;
  gameViewRef.current = gameView || playtestActive;
  onSelectTransformSelectionRef.current = onSelectTransformSelection;
  onMoveTransformSelectionRef.current = onMoveTransformSelection;
  onRotateTransformSelectionRef.current = onRotateTransformSelection;
  onScaleTransformSelectionRef.current = onScaleTransformSelection;
  onMoveCheckpointEndpointRef.current = onMoveCheckpointEndpoint;
  onMoveCameraViewPointRef.current = onMoveCameraViewPoint;
  onSelectMeshRef.current = onSelectMesh;
  const importedMeshesRef = useRef(importedMeshes);
  importedMeshesRef.current = importedMeshes;
  surfacePickingRef.current = surfacePicking;
  resolveImportedMeshSourceRef.current = resolveImportedMeshSource;
  onTransformMeshRef.current = onTransformMesh;
  onTransformPlacedRef.current = onTransformPlaced;
  onChangeMeshGranularityRef.current = onChangeMeshGranularity;
  onCameraPreviewEndRef.current = onCameraPreviewEnd;
  onCameraPreviewProgressRef.current = onCameraPreviewProgress;
  meshGranularityRef.current = activeMeshGranularity;
  meshSelectionsRef.current = meshSelections;
  cameraPreviewRef.current = devCameraPreviewRef.current !== undefined ? devCameraPreviewRef.current : cameraPreview;
  cameraFocusTargetRef.current = cameraFocusTarget;
  cameraPreviewDefsRef.current = track?.kmp ? toCameraPreviewDefs(track.kmp) : [];
  playtestSessionRef.current = playtestSession;

  useEffect(() => {
    if (cameraFocusTarget) viewerRef.current?.cameraController?.cameraUpdateForced();
  }, [cameraFocusTarget]);

  useEffect(() => {
    const canvas: HTMLCanvasElement | null = canvasRef.current;
    const viewport: HTMLElement | null = viewportRef.current;
    if (!canvas || !viewport) return;
    const canvasElement: HTMLCanvasElement = canvas;
    const viewportElement: HTMLElement = viewport;
    let cancelled = false;

    async function bootViewer() {
      const result = await initializeViewerWebGL2(canvasElement);
      if (cancelled) return;
      if (result.error !== InitErrorCode.SUCCESS || !result.viewer) {
        setViewerFailed(true);
        setStatus('3D view requires WebGL 2. Enable hardware acceleration and reload.');
        return;
      }
      const viewer: Viewer = result.viewer;
      // The editor owns the mouse. noclip's InputManager otherwise takes a GrabManager grab (and
      // pointer lock) on *any* mousedown on the canvas, which captured the cursor and turned every
      // click into a camera turn. The viewport drives the camera controllers explicitly instead.
      viewer.inputManager.isMouseEnabled = false;
      viewerRef.current = viewer;
      viewer.oncamerachanged = () => {
        const target = cameraFocusTargetRef.current;
        if (target && !cameraPreviewStateRef.current.active && !playtestSessionRef.current) {
          const pose = cameraViewportApi.getFreeCameraPose();
          if (pose) cameraViewportApi.lookFrom(pose.position, target);
        }
      };
      setViewerFailed(false);
      setViewerReady(true);
      const resizeObserver = new ResizeObserver(() => resizeToDisplay());
      resizeObserver.observe(viewportElement);
      resizeToDisplay();
      setViewportCameraLookActive(false);
      const tick = (time: number) => {
        // A playtest owns the camera outright; the CAME preview is stopped while it runs.
        if (!stepPlaytest(time)) stepCameraPreview(time);
        syncNavigationController(viewer);
        applyCameraSpeed(viewer, cameraSpeedRef.current);
        (sceneRef.current as (SceneGfx & { setEditorPixelRatio?: (ratio: number) => void }) | null)?.setEditorPixelRatio?.(window.devicePixelRatio || 1);
        const restoreSuppressedKeys = withSuppressedCameraMovementKeys(viewer);
        viewer.update({ time, webXRContext: null });
        restoreSuppressedKeys();
        if (import.meta.env.DEV && devCaptureRef.current.request) {
          try {
            devCaptureRef.current = { request: false, dataUrl: canvasElement.toDataURL('image/png') };
          } catch {
            devCaptureRef.current = { request: false, dataUrl: null };
          }
        }
        const cameraPosition = getViewerCameraPosition(viewer);
        if (selectedIdRef.current && hasCameraPositionChanged(cameraPosition, overlayCameraPositionRef.current)) {
          overlayCameraPositionRef.current = cameraPosition;
          syncSceneOverlay(trackRef.current, selectedIdRef.current);
        } else if (!selectedIdRef.current) {
          overlayCameraPositionRef.current = cameraPosition;
        }
        if (smokeMode && smokeViewportSampleRef.current !== 'nonblank' && smokeProbeFrameRef.current++ % 12 === 0) {
          const sample = sampleViewportState(canvasElement);
          if (sample && sample !== smokeViewportSampleRef.current) {
            smokeViewportSampleRef.current = sample;
            setSmokeViewportSample(sample);
          }
        }
        if (smokeMode && selectedIdRef.current?.startsWith('GOBJ-')) {
          const scene = sceneRef.current as (SceneGfx & { hasEditorGobjIndex?: (index: number) => boolean }) | null;
          const match = /^GOBJ-(\d+)$/.exec(selectedIdRef.current);
          const selectedIndex = match ? Number(match[1]) : -1;
          const rendered = selectedIndex >= 0 && scene?.hasEditorGobjIndex ? scene.hasEditorGobjIndex(selectedIndex) : false;
          setSmokeSelectedGobjRendered(rendered ? 'yes' : 'no');
          setSmokeSelectedGobjSnapped(smokePlacementUsedCollisionRef.current ? 'yes' : 'no');
        }
        frameRef.current = requestAnimationFrame(tick);
      };
      frameRef.current = requestAnimationFrame(tick);

      return () => resizeObserver.disconnect();
    }

    let cleanupResize: (() => void) | undefined;
    void bootViewer().then((cleanup) => {
      cleanupResize = cleanup;
    });

    function resizeToDisplay() {
      const rect = viewportElement.getBoundingClientRect();
      resizeCanvas(canvasElement, Math.max(1, Math.floor(rect.width)), Math.max(1, Math.floor(rect.height)), window.devicePixelRatio || 1);
    }

    return () => {
      cancelled = true;
      setViewportCameraLookActive(false);
      endPlaytest(viewerRef.current);
      flushPendingInteractionCommit();
      cleanupResize?.();
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      const viewer = viewerRef.current;
      if (viewer) {
        sceneRef.current?.destroy(viewer.gfxDevice);
        for (const item of destroyablePoolRef.current) item.destroy(viewer.gfxDevice);
      }
      sceneRef.current = null;
      viewerRef.current = null;
      destroyablePoolRef.current = [];
      deliverVisualScene(null);
      setViewerReady(false);
    };
  }, []);

  // Anything that can interrupt a gesture without a pointerup: the window losing focus, the
  // pointer lock being dropped with Escape, or Escape itself. All of them end the gesture through
  // the same door, so a drag can never be left half-applied.
  useEffect(() => {
    const handleBlur = () => {
      showPlacement(null);
      endPointerGesture('blur');
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !pointerGestureRef.current) return;
      event.preventDefault();
      endPointerGesture('escape');
    };
    const handlePointerLockChange = () => {
      const locked = document.pointerLockElement === canvasRef.current;
      const cameraLook = cameraLookDragRef.current;
      if (!cameraLook) {
        // Nothing is driving the camera, so nothing may hold the cursor. This is the safety net
        // that makes "it kept capturing their cursor" impossible however the lock was taken.
        if (locked) document.exitPointerLock?.();
        return;
      }
      // Losing the lock mid-gesture (Escape, or the browser dropping it) ends the look rather
      // than leaving a gesture running with no way to move it.
      if (cameraLook.pointerLocked && !locked) {
        endPointerGesture('lostcapture');
        return;
      }
      cameraLookDragRef.current = { ...cameraLook, pointerLocked: locked, skipNextDelta: true };
    };
    // Last resort. Pointer capture should deliver the release to the canvas, but if it is ever
    // lost silently the button coming up anywhere still has to end the gesture — otherwise a drag
    // runs forever and the renderer and the document drift apart.
    const handleWindowPointerRelease = (event: globalThis.PointerEvent) => {
      const gesture = pointerGestureRef.current;
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      endPointerGesture(event.type === 'pointercancel' ? 'pointercancel' : 'pointerup');
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') endPointerGesture('blur');
    };
    // The wheel dollies the free camera. `FPSCameraController` ignores `InputManager.dz` (upstream
    // noclip spends it on the move-speed slider in the app shell, which this fork does not have),
    // so without this the wheel does nothing at all in the perspective view modes. The
    // orthographic controllers do read `dz`, and are left alone.
    const handleWheel = (event: WheelEvent) => {
      const viewer = viewerRef.current;
      if (!viewer || playtestSessionRef.current || cameraPreviewStateRef.current.active) return;
      if (viewer.cameraController instanceof BlenderCameraController) {
        event.preventDefault();
        viewer.cameraController.zoom(Math.sign(event.deltaY));
        return;
      }
      if (!(viewer.cameraController instanceof FPSCameraController)) return;
      event.preventDefault();
      dollyFreeCamera(viewer, -Math.sign(event.deltaY), event.shiftKey);
    };
    canvasRef.current?.addEventListener('wheel', handleWheel, { passive: false });
    const wheelCanvas = canvasRef.current;
    window.addEventListener('blur', handleBlur);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('pointerup', handleWindowPointerRelease);
    window.addEventListener('pointercancel', handleWindowPointerRelease);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.addEventListener('pointerlockchange', handlePointerLockChange);
    return () => {
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('pointerup', handleWindowPointerRelease);
      window.removeEventListener('pointercancel', handleWindowPointerRelease);
      wheelCanvas?.removeEventListener('wheel', handleWheel);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      document.removeEventListener('pointerlockchange', handlePointerLockChange);
      endPointerGesture('teardown');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  useEffect(() => {
    const viewer = viewerRef.current;
    const uiContainer = uiContainerRef.current;
    if (!viewerReady || !viewer || !uiContainer) return;
    // Same track, new run: this is a "Refresh track" rebuild rather than opening a track, so the
    // user's viewpoint is kept instead of being framed from the start line again.
    const isRebuild = loadedSceneKeyRef.current !== undefined && loadedSceneKeyRef.current === sceneKey;
    loadedSceneKeyRef.current = sceneKey;
    const sceneTrack = trackRef.current;
    function releaseScene(activeViewer: Viewer) {
      activeViewer.setScene(null);
      deliverVisualScene(null);
      sceneRef.current?.destroy(activeViewer.gfxDevice);
      sceneRef.current = null;
      for (const item of destroyablePoolRef.current.splice(0)) item.destroy(activeViewer.gfxDevice);
    }
    if (!sceneTrack) {
      if (isRebuild) onSceneReloadRef.current?.({ phase: 'failed', message: 'There is no track loaded to refresh.' });
      setStatus('Drop a Mario Kart Wii .szs track anywhere in the editor');
      releaseScene(viewer);
      setSceneProgress(null);
      setSettledScene(null);
      return;
    }
    const buildKey = `${sceneKey}#${sceneRevision}`;

    let cancelled = false;
    let finished = false;
    const sceneViewer: Viewer = viewer;
    const sceneUiContainer: HTMLElement = uiContainer;
    const loadingTrack: TrackDocument = sceneTrack;
    async function loadScene() {
      // `Viewer.setScene` drops the camera controller, so a rebuild has to put the same one back
      // together with the exact view matrix; otherwise Refresh would throw the user's viewpoint
      // away, which is the reason the material editor never rebuilt in the first place.
      const savedController = isRebuild ? sceneViewer.cameraController : null;
      const savedCameraMatrix = isRebuild ? mat4.clone(sceneViewer.camera.worldMatrix) : null;
      const buildPool: Destroyable[] = [];
      // The vendored renderer types its progress with a plain `string` stage, because it must not
      // import from `src/`. Everything it emits is one of ours; narrow it at the boundary.
      const reportSceneProgress = (progress: { stage: string; label: string; detail?: string; fraction: number }) => {
        if (!cancelled) setSceneProgress(progress as TrackLoadProgress);
      };
      try {
        if (isRebuild) onSceneReloadRef.current?.({ phase: 'start', message: 'Rebuilding the track with your edits...' });
        setStatus(isRebuild ? 'Rebuilding the track with your edits...' : 'Loading the track...');
        reportSceneProgress({
          stage: 'scene-start',
          label: isRebuild ? 'Rebuilding the track' : 'Building the track',
          fraction: sceneFraction(0),
        });
        releaseScene(sceneViewer);

        // Repacking a 30 MB archive is a few hundred milliseconds of its own; let the overlay
        // paint the label first so the user sees the bar move rather than a frozen page.
        reportSceneProgress({ stage: 'scene-packing', label: 'Packing the track for the renderer', fraction: sceneFraction(0.01) });
        await yieldToHost();
        if (cancelled) return;
        const archiveBytes = buildU8(loadingTrack.archiveEntries);
        const dataShare = new DataShare();
        const dataFetcher = makeLocalDataFetcher(commonArchiveUrl ?? smokeCommonUrl);
        const context: SceneContext = {
          device: sceneViewer.gfxDevice,
          dataFetcher,
          dataShare,
          uiContainer: sceneUiContainer,
          destroyablePool: buildPool,
          inputManager: sceneViewer.inputManager,
          viewerInput: sceneViewer.viewerRenderInput,
          initialSceneTime: 0,
          onProgress: reportSceneProgress,
        };
        const scene = await createSceneFromU8Buffer(context, new ArrayBufferSlice(archiveBytes.buffer, archiveBytes.byteOffset, archiveBytes.byteLength));
        if (cancelled) {
          scene.destroy(sceneViewer.gfxDevice);
          return;
        }
        destroyablePoolRef.current = buildPool.splice(0);
        setSceneProgress({ stage: 'scene-finishing', label: 'Finishing the track', fraction: 1 });
        sceneRef.current = scene;
        // Everything the editor had pushed into the old scene went away with it; these maps say
        // what is applied *to the scene*, so they have to start empty or the effects below will
        // think a placed object or a moved mesh is already there and skip re-applying it.
        appliedMeshEditsRef.current = new Map();
        appliedMeshCopiesRef.current = new Map();
        importedMeshInstancesRef.current = new Map();
        sceneViewer.setScene(scene);
        deliverVisualScene(scene as SceneGfx & VisualRendererScene);
        syncSceneOverlay(loadingTrack, selectedIdRef.current);
        if (isRebuild && savedController && savedCameraMatrix) {
          sceneViewer.setCameraController(savedController);
          mat4.copy(sceneViewer.camera.worldMatrix, savedCameraMatrix);
          sceneViewer.camera.worldMatrixUpdated();
          savedController.cameraUpdateForced();
          (scene as SceneGfx & { setEditorViewMode?: (mode: SceneViewMode) => void }).setEditorViewMode?.(playtestSessionRef.current ? 'normal' : sceneViewMode(viewModeRef.current, litModeRef.current));
        } else {
          applyViewMode(loadingTrack, true);
        }
        // Re-runs every effect that mirrors editor state into the renderer against the new scene.
        setSceneEpoch((value) => value + 1);
        setStatus(isRebuild ? `${loadingTrack.fileName} refreshed` : `${loadingTrack.fileName} loaded`);
        if (isRebuild) {
          onSceneReloadRef.current?.({ phase: 'done', message: 'Track refreshed. The viewport is drawing the track as it would export.' });
        }
        setSettledScene(buildKey);
        setSceneProgress(null);
      } catch (error) {
        if (cancelled) return;
        if (sceneRef.current) releaseScene(sceneViewer);
        const message = error instanceof Error ? error.message : String(error);
        setStatus(message);
        if (isRebuild) onSceneReloadRef.current?.({ phase: 'failed', message: `The track could not be refreshed: ${message}` });
        // The overlay must come down on failure too; the message is on the status line.
        setSettledScene(buildKey);
        setSceneProgress(null);
      } finally {
        finished = true;
        for (const item of buildPool) item.destroy(sceneViewer.gfxDevice);
      }
    }

    void loadScene();
    return () => {
      cancelled = true;
      if (isRebuild && !finished) onSceneReloadRef.current?.({ phase: 'failed', message: 'Track refresh cancelled.' });
    };
  }, [sceneKey, track?.archiveLayout, viewerReady, sceneRevision]);

  // Visual mode is usually switched on long after the scene finished loading, so the scene has to
  // be handed over when its callback appears rather than only at load time. `deliverVisualScene`
  // dedupes, so running this after every render costs one reference comparison.
  useEffect(() => {
    if (onVisualSceneChange && sceneRef.current) deliverVisualScene(sceneRef.current as SceneGfx & VisualRendererScene);
  });

  useEffect(() => {
    syncRenderedGobjTransforms(track);
  }, [track?.kmp?.entities]);


  useEffect(() => {
    const viewer = viewerRef.current;
    const scene = sceneRef.current as SceneGfx & {
      rebuildEditorGobjs?: (device: unknown, kmpBuffer: ArrayBufferSlice, resolveFile?: (path: string) => ArrayBufferSlice | null) => void;
    } | null;
    if (!viewer || !scene?.rebuildEditorGobjs || !track?.kmp) return;
    // Object resources may have changed since the scene was built.
    const entries = track.archiveEntries;
    scene.rebuildEditorGobjs(
      viewer.gfxDevice,
      new ArrayBufferSlice(track.kmp.original.buffer, track.kmp.original.byteOffset, track.kmp.original.byteLength),
      (path) => {
        const wanted = path.replace(/^\.\//, '').toLowerCase();
        const entry = entries.find((candidate) => {
          if (candidate.type !== 'file' || !candidate.data) return false;
          const name = candidate.path.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
          return name === wanted || name.endsWith(`/${wanted}`);
        });
        return entry?.data ? new ArrayBufferSlice(entry.data.buffer as ArrayBuffer, entry.data.byteOffset, entry.data.byteLength) : null;
      },
    );
  }, [gobjSignature]);

  useEffect(() => {
    const scene = sceneRef.current as (SceneGfx & { setEditorHelpersVisible?: (visible: boolean) => void }) | null;
    scene?.setEditorHelpersVisible?.(!gameView && !playtestActive);
    if (gameView || playtestActive) {
      setHoveredId(null);
      clearSurfaceHover();
    }
    updateMeshHighlight();
    pushSurfaceHighlight();
  }, [gameView, playtestActive, sceneEpoch]);

  useEffect(() => {
    syncSceneOverlay(track, selectedId);
  }, [
    rrFeatures,
    fillBetweenPreviewPositions,
    previewTransform,
    routeInsertPreview,
    track?.kmp,
    track?.kcl,
    selectedId,
    selectedIds,
    transformSelection,
    transformSelections,
    showKmpEditorOverlay,
    gameView,
    playtestActive,
    hoveredId,
    hoveredHandle,
    collisionVisible,
    tool,
    routeVisibility,
    viewMode,
    hiddenEntityKey,
    litMode,
  ]);

  useEffect(() => {
    const endPlacement = () => showPlacement(null);
    const updateFromLastPointer = (altKey: boolean) => {
      const pointer = lastPointerRef.current;
      if (!pointer) {
        if (!altKey) setRouteInsertPreview(null);
        return;
      }
      lastPointerRef.current = { ...pointer, altKey };
      updateRouteInsertPreview(pointer.x, pointer.y, altKey, pointer.snapToFeatures);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Alt') updateFromLastPointer(true);
    };
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Alt') updateFromLastPointer(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('dragend', endPlacement);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('dragend', endPlacement);
    };
  }, []);

  useEffect(() => {
    const pointer = lastPointerRef.current;
    if (!pointer?.altKey) {
      setRouteInsertPreview(null);
      return;
    }
    updateRouteInsertPreview(pointer.x, pointer.y, true, pointer.snapToFeatures);
  }, [track?.kmp, selectedId, selectedIds, placementObjectId, surfaceSnap, gameView, playtestActive]);

  useEffect(() => {
    const trackValue = trackRef.current;
    const hoveredEntity = hoveredIdRef.current
      ? trackValue?.kmp?.entities.find((entity) => entity.id === hoveredIdRef.current) ?? null
      : null;
    const routeUsage = getPotiRouteUsage(trackValue?.kmp ?? null);
    if (!hoveredEntity) return;
    if (!isEntityVisibleForRouteFilter(hoveredEntity, routeVisibility, trackValue?.kmp ?? null, routeUsage)) setHoveredId(null);
  }, [routeVisibility, track?.kmp, selectedIds]);

  useEffect(() => {
    applyViewMode(track, false);
  }, [viewMode, viewerReady]);

  // Hidden objects and a hidden Objects layer take their models with them, not just the markers.
  const gobjLayerHidden = routeVisibility.GOBJ === false;
  useEffect(() => {
    const scene = sceneRef.current as (SceneGfx & { setEditorGobjHidden?: (indices: readonly number[]) => void }) | null;
    if (!scene?.setEditorGobjHidden) return;
    const hidden: number[] = [];
    for (const entity of track?.kmp?.entities ?? []) {
      if (entity.section === 'GOBJ' && (gobjLayerHidden || hiddenEntitySet?.has(entity.id))) hidden.push(entity.index);
    }
    scene.setEditorGobjHidden(hidden);
  }, [track?.kmp, gobjLayerHidden, hiddenEntitySet, viewerReady, sceneEpoch]);

  useEffect(() => {
    const scene = sceneRef.current as (SceneGfx & {
      setEditorViewMode?: (mode: SceneViewMode) => void;
      setEditorLitOverride?: (mode: 'lit' | 'unlit' | 'wireframe') => void;
    }) | null;
    scene?.setEditorViewMode?.(playtestActive ? 'normal' : sceneViewMode(viewModeRef.current, litMode));
    scene?.setEditorLitOverride?.(litMode === 'unlit' || litMode === 'wireframe' ? litMode : 'lit');
  }, [litMode, playtestActive, viewMode, viewerReady, sceneKey, sceneEpoch]);

  useEffect(() => {
    const scene = sceneRef.current as SceneGfx & {
      setEditorDOFMode?: (mode: DofMode) => void;
    } | null;
    if (!previewControlled) scene?.setEditorDOFMode?.(dofMode);
  }, [dofMode, previewControlled, viewerReady, sceneKey, sceneEpoch]);

  useEffect(() => {
    const scene = sceneRef.current as SceneGfx & {
      setEditorFogEnabled?: (enabled: boolean) => void;
    } | null;
    if (!previewControlled) scene?.setEditorFogEnabled?.(fogEnabled);
  }, [fogEnabled, previewControlled, viewerReady, sceneKey, sceneEpoch]);

  useEffect(() => {
    const scene = sceneRef.current as (SceneGfx & VisualRendererScene) | null;
    if (previewControlled) return;
    for (const model of scene?.listEditorSceneModels?.() ?? []) {
      if (model.kind === 'skybox') scene?.setEditorSceneModelVisible?.(model.archivePath, skyboxVisible);
    }
  }, [skyboxVisible, previewControlled, viewerReady, sceneKey, sceneEpoch]);

  // Surface picking: re-send the highlight whenever the mode's highlight, the mode or the scene
  // changes; drop the hover when picking is switched off.
  const surfacePickingEnabled = surfacePicking != null;
  useEffect(() => {
    if (!surfacePickingEnabled) {
      surfaceHoverPointRef.current = null;
      hoveredSurfaceRef.current = null;
    }
    pushSurfaceHighlight();
  }, [surfacePickingEnabled, surfacePicking?.highlight, surfacePicking?.hoverHighlight, viewerReady, sceneKey, sceneEpoch]);

  useEffect(() => () => {
    if (surfaceHoverFrameRef.current !== null) cancelAnimationFrame(surfaceHoverFrameRef.current);
  }, []);

  // Re-send the mesh highlight once a scene exists.
  useEffect(() => {
    updateMeshHighlight();
    syncSceneOverlay(trackRef.current, selectedIdRef.current);
  }, [viewerReady, sceneKey, sceneEpoch]);

  /**
   * Mirrors the document's mesh edits into the renderer.
   *
   * The document is the source of truth, so this both applies the edits that are there and lifts
   * the ones that are not: an edit removed by undo, or reset from the inspector, has to put its
   * mesh back where it started. The selection's own copy of the transform is refreshed too, so
   * the gizmo follows an undo instead of floating where the mesh used to be.
   */
  useEffect(() => {
    const scene = getMeshScene();
    if (!scene?.setEditorMeshTransform) return;
    const applied = appliedMeshEditsRef.current;
    const next = new Map<string, EditorMeshTarget>();
    for (const edit of meshEdits ?? []) {
      const key = meshTargetKey(edit.target);
      next.set(key, edit.target);
      scene.setEditorMeshTransform?.(edit.target, { kind: 'trs', ...edit.transform });
      scene.setEditorMeshVisible?.(edit.target, edit.visible && !edit.deleted);
    }
    for (const [key, target] of applied) {
      if (next.has(key)) continue;
      scene.setEditorMeshTransform?.(target, null);
      scene.setEditorMeshVisible?.(target, true);
    }
    appliedMeshEditsRef.current = next;

    if (meshSelectionsRef.current.length > 0) {
      const byKey = new Map((meshEdits ?? []).map((edit) => [meshTargetKey(edit.target), edit.transform]));
      const refreshed = meshSelectionsRef.current.map((entry) => ({
        ...entry,
        transform: byKey.get(entry.key) ?? createIdentityMeshTransform(),
      }));
      setMeshSelections(refreshed);
      meshSelectionsRef.current = refreshed;
      updateMeshHighlight();
    }
  }, [meshEdits, viewerReady, sceneKey, sceneEpoch]);

  /**
   * Mirrors duplicated meshes into the renderer. A duplicate is the same geometry drawn a second
   * time somewhere else, so it costs one draw call and no extra vertex data — and it keeps
   * standing when the original is hidden or deleted.
   */
  useEffect(() => {
    const scene = getMeshScene();
    if (!scene?.setEditorMeshCopies) return;
    const byTarget = new Map<string, { target: EditorMeshTarget; transforms: MeshTransform[] }>();
    for (const mesh of importedMeshes ?? []) {
      if (!mesh.sourceShape || !mesh.visible) continue;
      const key = meshTargetKey(mesh.sourceShape);
      const entry = byTarget.get(key) ?? { target: mesh.sourceShape, transforms: [] };
      entry.transforms.push(mesh.transform);
      byTarget.set(key, entry);
    }
    // Anything that had copies last time and does not now gets cleared.
    for (const [key, target] of appliedMeshCopiesRef.current) {
      if (!byTarget.has(key)) scene.setEditorMeshCopies?.(target, []);
    }
    const applied = new Map<string, EditorMeshTarget>();
    for (const [key, entry] of byTarget) {
      scene.setEditorMeshCopies?.(entry.target, entry.transforms.map((transform) => ({ kind: 'trs' as const, ...transform })));
      applied.set(key, entry.target);
    }
    appliedMeshCopiesRef.current = applied;
  }, [importedMeshes, viewerReady, sceneKey, sceneEpoch]);

  /**
   * Renders the objects placed as course geometry. Each one is an extra model instance; the diff
   * against what is already in the scene keeps a move from re-parsing the BRRES.
   */
  useEffect(() => {
    const scene = getMeshScene();
    if (!scene?.addEditorModelInstance) return;
    const live = importedMeshInstancesRef.current;
    const wanted = (importedMeshes ?? []).filter((mesh) => !mesh.sourceShape);

    for (const [id, entry] of [...live]) {
      if (!wanted.some((mesh) => mesh.id === id)) {
        removeImportedMeshInstance(entry.instanceId);
        live.delete(id);
      }
    }
    for (const mesh of wanted) {
      const signature = `${mesh.sourcePath}::${mesh.modelName}`;
      const existing = live.get(mesh.id);
      if (existing && existing.signature === signature) {
        scene.updateEditorModelInstance?.(existing.instanceId, importedMeshMatrix(mesh.transform));
        scene.setEditorModelInstanceVisible?.(existing.instanceId, mesh.visible);
        continue;
      }
      if (existing) {
        removeImportedMeshInstance(existing.instanceId);
        live.delete(mesh.id);
      }
      const bytes = resolveImportedMeshSourceRef.current?.(mesh.sourcePath);
      if (!bytes) continue;
      const instanceId = addImportedMeshInstance(bytes, mesh.modelName || null, {});
      if (instanceId === null) continue;
      scene.updateEditorModelInstance?.(instanceId, importedMeshMatrix(mesh.transform));
      scene.setEditorModelInstanceVisible?.(instanceId, mesh.visible);
      live.set(mesh.id, { instanceId, signature });
    }
  }, [importedMeshes, viewerReady, sceneKey, sceneEpoch]);

  // The outliner drives the selection when the app passes one in.
  useEffect(() => {
    if (meshSelection === undefined) return;
    const wanted = meshSelection.map((target) => meshTargetKey(target)).join('|');
    if (wanted === meshSelectionsRef.current.map((entry) => entry.key).join('|')) return;
    const editsByKey = new Map((meshEdits ?? []).map((edit) => [meshTargetKey(edit.target), edit.transform]));
    const entries = meshSelection
      .map((target) => makeMeshEntryFromTarget(target, describeMeshTarget(target), editsByKey.get(meshTargetKey(target))))
      .filter((entry): entry is MeshSelectionEntry => entry !== null);
    applyMeshSelection(entries, false);
  }, [meshSelection, viewerReady, sceneKey, sceneEpoch]);

  useEffect(() => {
    syncSceneOverlay(trackRef.current, selectedIdRef.current);
  }, [meshSelections]);

  // Unreal: holding the right button and pressing a fly key starts flying before the mouse moves.
  // Capture phase, so the editor's own Q/W/E shortcuts already see the look as active.
  useEffect(() => {
    const handleFlyKey = (event: KeyboardEvent) => {
      const gesture = pointerGestureRef.current;
      if (!gesture || gesture.kind !== 'select' || gesture.button !== 'right' || gesture.moved) return;
      if (navigationPresetRef.current !== 'editor' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (!(CAMERA_MOVE_KEYS as readonly string[]).includes(event.code)) return;
      const canvas = canvasRef.current;
      const mode = cameraModeForButton('right', cameraGestureOptions(gesture.modifiers));
      if (!canvas || mode !== 'look') return;
      gesture.moved = true;
      gesture.camera = mode;
      startCameraGesture(canvas, gesture, gesture.startX, gesture.startY);
      updateCanvasCursor();
    };
    window.addEventListener('keydown', handleFlyKey, true);
    return () => window.removeEventListener('keydown', handleFlyKey, true);
  }, []);

  useEffect(() => {
    const handleBlenderKey = (event: KeyboardEvent) => {
      if (navigationPresetRef.current === 'editor' || playtestSessionRef.current || cameraPreviewStateRef.current.active) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, button, [contenteditable="true"], [role="dialog"]')) return;
      const viewport = viewportRef.current;
      if (!viewport?.matches(':hover') && document.activeElement !== canvasRef.current) return;
      const viewer = viewerRef.current;
      if (!viewer || event.altKey || event.metaKey || pointerGestureRef.current) return;
      syncNavigationController(viewer);
      const controller = viewer.cameraController;
      if (!(controller instanceof BlenderCameraController)) return;
      const code = event.code;
      if (!['Numpad1', 'Numpad3', 'Numpad7', 'Numpad5', 'Numpad9', 'Numpad2', 'Numpad4', 'Numpad6', 'Numpad8', 'NumpadAdd', 'NumpadSubtract', 'NumpadDecimal', 'Home'].includes(code)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (code === 'Numpad1') controller.axisView('front', event.ctrlKey);
      else if (code === 'Numpad3') controller.axisView('right', event.ctrlKey);
      else if (code === 'Numpad7') controller.axisView('top', event.ctrlKey);
      else if (code === 'Numpad5') controller.orthographic = !controller.orthographic;
      else if (code === 'Numpad9') { controller.yaw += Math.PI; controller.pitch = -controller.pitch; }
      else if (code === 'NumpadAdd') controller.zoom(-1);
      else if (code === 'NumpadSubtract') controller.zoom(1);
      else if (code === 'NumpadDecimal') {
        frameSelection();
      } else if (code === 'Home') {
        const bounds = trackRef.current ? getTrackViewBounds(trackRef.current) : null;
        if (bounds) {
          vec3.copy(controller.pivot, bounds.center);
          controller.distance = bounds.radius * 1.6;
        }
      } else {
        const dx = code === 'Numpad4' ? -1 : code === 'Numpad6' ? 1 : 0;
        const dy = code === 'Numpad8' ? 1 : code === 'Numpad2' ? -1 : 0;
        if (event.ctrlKey || event.shiftKey) controller.pan(dx * 40, dy * 40, canvasRef.current?.clientHeight ?? 1);
        else controller.orbit(dx * Math.PI / 12 * 200, dy * Math.PI / 12 * 200);
      }
      controller.update(viewer.inputManager, 0);
    };
    window.addEventListener('keydown', handleBlenderKey, true);
    return () => window.removeEventListener('keydown', handleBlenderKey, true);
  }, []);

  // The numpad switches views. F (focus) and H (hide) belong to the app's shortcut layer, which
  // knows the whole selection.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (document.documentElement.dataset.viewportCameraLook === 'active') return;
      if (event.defaultPrevented || playtestSessionRef.current || cameraPreviewStateRef.current.active) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const numpadView = navigationPresetRef.current !== 'editor'
        ? undefined
        : event.code === 'Numpad5'
          ? (viewModeRef.current === 'normal' ? 'ortho' : 'normal')
          : NUMPAD_VIEW_MODES[event.code];
      if (numpadView && onChangeViewMode) {
        event.preventDefault();
        onChangeViewMode(numpadView);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onChangeViewMode, onChangeSectionVisibility, routeVisibility]);

  // Focus from the app (Details, Outliner, the F key); the token re-triggers the same request.
  useEffect(() => {
    if (!frameRequest) return;
    frameTargets(frameRequest);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameRequest?.token]);

  // Dev-only hook so the viewport's new features can be driven from DevTools while the
  // app UI is still being wired up.
  useEffect(() => {
    if (!import.meta.env.DEV || typeof window === 'undefined') return;
    const api = {
      pickMeshAt: (clientX: number, clientY: number) => pickMeshAtClient(clientX, clientY),
      selectMeshAt: (clientX: number, clientY: number, additive = false) => {
        selectMeshFromClient(clientX, clientY, additive);
        return meshSelectionsRef.current.map((entry) => entry.target);
      },
      getSelectedMesh: () => meshSelectionsRef.current.map((entry) => ({ target: entry.target, label: entry.label, transform: entry.transform })),
      setMeshGranularity: (granularity: MeshSelectionGranularity) => changeMeshGranularity(granularity),
      transformMesh: (target: EditorMeshTarget, transform: MeshTransform | null) => {
        const applied = getMeshScene()?.setEditorMeshTransform?.(target, transform === null ? null : { kind: 'trs', ...transform }) ?? false;
        applyMeshTransform(meshTargetKey(target), transform ?? createIdentityMeshTransform());
        updateMeshHighlight();
        return applied;
      },
      setMeshVisible: (target: EditorMeshTarget, visible: boolean) => getMeshScene()?.setEditorMeshVisible?.(target, visible) ?? false,
      listMeshes: () => getMeshScene()?.listEditorMeshes?.() ?? [],
      getMeshBounds: (target: EditorMeshTarget) => getMeshBounds(target),
      frameMeshSelection: () => frameMeshSelection(),
      addImportedMesh: (brres: ArrayBuffer | Uint8Array, modelName: string | null, placement?: { position?: Vec3; rotation?: Vec3; scale?: Vec3 }) =>
        addImportedMeshInstance(brres, modelName, placement),
      removeImportedMesh: (id: string) => removeImportedMeshInstance(id),
      listImportedMeshes: () => getMeshScene()?.listEditorModelInstances?.() ?? [],
      pickRay: (clientX: number, clientY: number) => {
        const canvas = canvasRef.current;
        const scene = sceneRef.current as (SceneGfx & { getEditorPickRay?: (x: number, y: number) => unknown }) | null;
        if (!canvas || !scene?.getEditorPickRay) return null;
        const rect = canvas.getBoundingClientRect();
        return scene.getEditorPickRay((clientX - rect.left) / rect.width, (clientY - rect.top) / rect.height);
      },
      previewCamera: (cameraId: string | number, options: { play?: boolean; time?: number; sequence?: boolean } = {}) => {
        const request: CameraPreviewRequest = {
          cameraId: typeof cameraId === 'number' ? `CAME-${cameraId}` : cameraId,
          playing: options.play ?? false,
          time: options.time ?? 0,
          sequence: options.sequence ?? false,
        };
        devCameraPreviewRef.current = request;
        cameraPreviewRef.current = request;
        return true;
      },
      stopCameraPreview: () => {
        devCameraPreviewRef.current = null;
        cameraPreviewRef.current = null;
        endCameraPreview(viewerRef.current, true);
      },
      playOpeningSequence: () => {
        const started = playOpeningSequence();
        if (started) devCameraPreviewRef.current = cameraPreviewRef.current;
        return started;
      },
      getCameraOverlay: () =>
        buildCameraOverlay(trackRef.current?.kmp ?? null, {
          selectedIds: new Set([...(selectedIdsRef.current ?? []), ...(selectedIdRef.current ? [selectedIdRef.current] : [])]),
          hoveredId: hoveredIdRef.current,
        }),
      getCameras: () => cameraPreviewDefsRef.current,
      getObjectPosition,
      getObjectParticles: () => getPlaytestScene()?.objectEffects?.getDrawCounts() ?? {},
      /**
       * What the KMP overlay is currently drawing, so a probe can check that a layer toggle or a
       * path-graph edit actually changed the scene instead of only the DOM.
       */
      getKmpOverlay: () => {
        const overlay = currentSceneOverlayDataRef.current!(trackRef.current, selectedIdRef.current);
        return {
          points: overlay.points.length,
          lines: overlay.lines.length,
          checkpointWalls: overlay.checkpointWalls.length,
          areaVolumes: overlay.areaVolumes.length,
          gravityFlows: overlay.gravity.flows.length,
          objectBounds: overlay.objectBounds.length,
          routeDeviationSegments: overlay.routeDeviationSegments.length,
          sections: [...new Set(overlay.points.map((point) => point.section))].sort(),
          selectedId: selectedIdRef.current,
          selectedPoints: overlay.points.filter((point) => point.selected).map((point) => point.id),
        };
      },
      /** The camera's world matrix, so a probe can prove a click did not move the view. */
      getCameraMatrix: () => (viewerRef.current ? Array.from(viewerRef.current.camera.worldMatrix) : null),
      /** Puts the camera back where `getCameraMatrix` read it, so probes can revisit a view. */
      setCameraMatrix: (matrix: number[]) => {
        const viewer = viewerRef.current;
        if (!viewer || matrix.length !== 16) return false;
        mat4.copy(viewer.camera.worldMatrix, matrix as unknown as mat4);
        viewer.camera.worldMatrixUpdated();
        viewer.cameraController?.cameraUpdateForced();
        return true;
      },
      /** The projection matrix lets probes distinguish orthographic zoom from camera movement. */
      getCameraProjectionMatrix: () => (viewerRef.current ? Array.from(viewerRef.current.camera.projectionMatrix) : null),
      /** What the mouse state machine currently thinks it is doing. */
      getPointerState: () => ({
        gesture: pointerGestureRef.current?.kind ?? null,
        button: pointerGestureRef.current?.button ?? null,
        moved: pointerGestureRef.current?.moved ?? false,
        drag: draggingEntityRef.current?.kind ?? null,
        camera: cameraLookDragRef.current?.mode ?? null,
        pointerLocked: typeof document !== 'undefined' && document.pointerLockElement === canvasRef.current,
        pointerLockDenied: pointerLockDeniedRef.current,
        cursor: canvasRef.current?.dataset.cursor ?? null,
      }),
      /** Live GPU objects by kind (dev builds track every create/destroy) plus the JS heap. */
      gpuStats: () => {
        const viewer = viewerRef.current;
        if (!viewer) return null;
        const impl = gfxDeviceGetImpl_GL(viewer.gfxDevice) as unknown as { _resourceCreationTracker: { liveObjects: Set<{ _T: number }> } | null };
        const names = ['buffer', 'texture', 'renderTarget', 'sampler', 'program', 'bindings', 'inputLayout', 'renderPipeline', 'computePipeline', 'readback', 'queryPool'];
        const counts: Record<string, number> = {};
        for (const name of names) counts[name] = 0;
        for (const object of impl._resourceCreationTracker?.liveObjects ?? []) counts[names[object._T]] = (counts[names[object._T]] ?? 0) + 1;
        const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
        return { tracked: impl._resourceCreationTracker !== null, counts, jsHeapBytes: memory?.usedJSHeapSize ?? null };
      },
      /** Surface-picking probes: switch the `surfacePicking` prop on without a mode, and pick directly. */
      surface: {
        /** Sets (or with null clears) a dev override of the `surfacePicking` prop. */
        inject: (options: SurfacePickingOptions | null) => setDevSurfacePicking(options),
        pickAt: (clientX: number, clientY: number) => pickSurfaceAtClient(clientX, clientY),
        hovered: () => hoveredSurfaceRef.current,
        scene: () => getSurfaceScene(),
      },
      /** The overlay handle under a screen point — how probes locate a camera view-point handle. */
      pickHandleAt: (clientX: number, clientY: number) =>
        canvasRef.current ? pickSceneHandle(sceneRef.current, clientX, clientY, canvasRef.current) : null,
      /** Grabs the WebGL frame as a PNG data URL (the drawing buffer is not preserved). */
      captureFrame: async (): Promise<string | null> => {
        devCaptureRef.current = { request: true, dataUrl: null };
        for (let i = 0; i < 120; i++) {
          if (!devCaptureRef.current.request) return devCaptureRef.current.dataUrl;
          await new Promise((resolve) => setTimeout(resolve, 32));
        }
        devCaptureRef.current.request = false;
        return null;
      },
    };
    (window as unknown as { __mkwViewport?: typeof api }).__mkwViewport = api;
    return () => {
      delete (window as unknown as { __mkwViewport?: typeof api }).__mkwViewport;
    };
  }, [viewerReady, sceneKey, sceneEpoch]);

  // Uncontrolled mode only: forget toggles for layers the loaded track does not have.
  useEffect(() => {
    if (sectionVisibility) return;
    setInternalRouteVisibility((current) => {
      const next = createVisibilityState(true);
      let changed = false;
      for (const item of routeItems) {
        next[item.key] = current[item.key] ?? true;
        if (next[item.key] !== current[item.key]) changed = true;
      }
      for (const key of KMP_VISIBILITY_KEYS) {
        if (current[key] === false && !routeItems.some((item) => item.key === key)) changed = true;
      }
      return changed ? next : current;
    });
  }, [routeItems, sectionVisibility]);

  useEffect(() => {
    if (!smokeMode || smokeAddObjectId === null || smokePlacementDoneRef.current || !onAddObject) return;
    let cancelled = false;
    let frame = 0;
    const tryPlace = () => {
      if (cancelled || smokePlacementDoneRef.current) return;
      if (!track?.kmp || !viewerReady || !sceneRef.current || !canvasRef.current) {
        frame = requestAnimationFrame(tryPlace);
        return;
      }
      const rect = canvasRef.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        frame = requestAnimationFrame(tryPlace);
        return;
      }
      const smokeAnchor = track.kmp.entities.find((entity) => entity.position) ?? null;
      const anchorClient =
        smokeAnchor && viewerRef.current ? projectWorldToClient(smokeAnchor.position, canvasRef.current, viewerRef.current) : null;
      const placement = placeFromScreenDetailed(anchorClient?.x ?? rect.left + rect.width * 0.5, anchorClient?.y ?? rect.top + rect.height * 0.5, 0);
      if (!placement || placement.source === 'plane') {
        frame = requestAnimationFrame(tryPlace);
        return;
      }
      smokePlacementDoneRef.current = true;
      smokePlacementUsedCollisionRef.current = true;
      onAddObject(smokeAddObjectId, placement.position);
    };
    tryPlace();
    return () => {
      cancelled = true;
      if (frame) cancelAnimationFrame(frame);
    };
  }, [onAddObject, smokeAddObjectId, smokeMode, track?.kmp, viewerReady]);

  useEffect(() => {
    if (!smokeMode || smokeMouseLookDoneRef.current) return;
    let cancelled = false;
    let frame = 0;
    let attempts = 0;
    const tryMouseLook = () => {
      if (cancelled || smokeMouseLookDoneRef.current) return;
      const canvas = canvasRef.current;
      const viewer = viewerRef.current;
      if (!viewerReady || !canvas || !viewer) {
        frame = requestAnimationFrame(tryMouseLook);
        return;
      }
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        frame = requestAnimationFrame(tryMouseLook);
        return;
      }
      const startX = rect.left + rect.width * 0.5;
      const startY = rect.top + rect.height * 0.5;
      const pointerId = 91 + attempts;
      const before = getCameraSmokeSignature(viewer);
      canvas.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          button: 2,
          buttons: 2,
          clientX: startX,
          clientY: startY,
          pointerId,
          pointerType: 'mouse',
        }),
      );
      canvas.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          button: -1,
          buttons: 2,
          clientX: startX + 56,
          clientY: startY + 24,
          pointerId,
          pointerType: 'mouse',
        }),
      );
      canvas.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          button: 2,
          buttons: 0,
          clientX: startX + 56,
          clientY: startY + 24,
          pointerId,
          pointerType: 'mouse',
        }),
      );
      requestAnimationFrame(() => {
        if (cancelled || smokeMouseLookDoneRef.current) return;
        const after = getCameraSmokeSignature(viewer);
        if (before !== after) {
          smokeMouseLookDoneRef.current = true;
          setSmokeMouseLookWorked('yes');
          return;
        }
        attempts++;
        if (attempts >= 12) {
          smokeMouseLookDoneRef.current = true;
          setSmokeMouseLookWorked('no');
          return;
        }
        frame = requestAnimationFrame(tryMouseLook);
      });
    };
    tryMouseLook();
    return () => {
      cancelled = true;
      if (frame) cancelAnimationFrame(frame);
    };
  }, [smokeMode, viewerReady]);

  function placeFromScreen(clientX: number, clientY: number, planeY = 0, snapToFeatures = false): Vec3 | null {
    return placeFromScreenDetailed(clientX, clientY, planeY, snapToFeatures)?.position ?? null;
  }

  function placeFromScreenDetailed(clientX: number, clientY: number, planeY = 0, snapToFeatures = false): { position: Vec3; source: 'mesh' | 'down' | 'plane'; normal?: Vec3 } | null {
    const viewer = viewerRef.current;
    const canvas = canvasRef.current;
    if (!viewer || !canvas) return null;
    const ray = screenToWorldRay(clientX, clientY, canvas, viewer);
    if (ray && trackRef.current?.kcl) {
      const hit = raycastMesh(
        trackRef.current.kcl,
        { x: ray.origin.x / MKW_RENDER_SCALE, y: ray.origin.y / MKW_RENDER_SCALE, z: ray.origin.z / MKW_RENDER_SCALE },
        ray.direction,
      );
      if (hit) {
        const snappedPosition = snapToFeatures ? snapPointToTriangleFeature(hit.position, hit.triangle).position : hit.position;
        return { position: snappedPosition, source: 'mesh', normal: hit.triangle.normal };
      }
    }
    const point = screenToWorldOnPlane(clientX, clientY, canvas, viewer, planeY * MKW_RENDER_SCALE);
    if (!point) return null;
    const unscaled = { x: point.x / MKW_RENDER_SCALE, y: point.y / MKW_RENDER_SCALE, z: point.z / MKW_RENDER_SCALE };
    const snapped = trackRef.current?.kcl ? raycastDown(trackRef.current.kcl, unscaled.x, unscaled.z) : null;
    if (snapped) return { position: snapped, source: 'down' };
    return { position: unscaled, source: 'plane' };
  }

  function setViewportCameraLookActive(active: boolean) {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.viewportCameraLook = active ? 'active' : 'inactive';
  }

  function setHoveredGizmoHandle(next: GizmoHandleKey | null) {
    if (gizmoHandleEquals(hoveredHandleRef.current, next)) return;
    hoveredHandleRef.current = next;
    setHoveredHandle(next);
  }

  function setActiveGizmoHandle(next: GizmoHandleKey | null) {
    activeHandleRef.current = next;
  }

  function setDragPreview(next: EntityTransformPreview | null) {
    setPreviewTransform((current) => {
      if (!current && !next) return current;
      if (current && next && current.id === next.id) {
        const samePosition =
          current.position.x === next.position.x &&
          current.position.y === next.position.y &&
          current.position.z === next.position.z;
        const sameRotation =
          current.rotation?.x === next.rotation?.x &&
          current.rotation?.y === next.rotation?.y &&
          current.rotation?.z === next.rotation?.z;
        const sameScale =
          current.scale?.x === next.scale?.x &&
          current.scale?.y === next.scale?.y &&
          current.scale?.z === next.scale?.z;
        if (samePosition && sameRotation && sameScale) return current;
      }
      return next;
    });
  }

  function withSuppressedCameraMovementKeys(viewer: Viewer) {
    if (cameraLookDragRef.current) return () => {};
    const suppressed = new Map<string, boolean>();
    for (const key of CAMERA_MOVE_KEYS) {
      const value = viewer.inputManager.keysDown.get(key);
      if (value !== undefined) {
        suppressed.set(key, value);
        viewer.inputManager.keysDown.delete(key);
      }
    }
    return () => {
      for (const [key, value] of suppressed) viewer.inputManager.keysDown.set(key, value);
    };
  }

  function syncNavigationController(viewer: Viewer) {
    if (playtestSessionRef.current || cameraPreviewStateRef.current.active) return;
    const previous = viewer.cameraController;
    if (navigationPresetRef.current === 'editor') {
      if (previous instanceof BlenderCameraController) {
        if (previous.orthographic) {
          const controller = new OrthoCameraController();
          vec3.copy(controller.translation, previous.pivot);
          controller.x = controller.xTarget = -Math.PI / 2 - previous.yaw;
          controller.y = controller.yTarget = Math.PI / 2 + previous.pitch;
          controller.z = controller.zTarget = -previous.distance * Math.tan(Math.PI / 6) / 10;
          viewer.setCameraController(controller);
          controller.update(viewer.inputManager, 0);
          // The scene supplies its own movement/orthographic scale multiplier.
          // Match the rendered projection rather than assuming that multiplier is one.
          const correction = previous.distance * Math.tan(Math.PI / 6) * Math.abs(viewer.camera.projectionMatrix[5]);
          controller.z = controller.zTarget = controller.z * correction;
          controller.forceUpdate = true;
          controller.update(viewer.inputManager, 0);
          return;
        }
        const controller = new FPSCameraController();
        viewer.setCameraController(controller);
        viewer.camera.setPerspective(Math.PI / 3, getViewerAspect(viewer), 4, 500000);
        controller.cameraUpdateForced();
      }
      return;
    }
    if (previous instanceof BlenderCameraController) return;
    if (!(previous instanceof FPSCameraController) && !(previous instanceof OrthoCameraController)) return;
    const controller = new BlenderCameraController();
    const matrix = mat4.clone(viewer.camera.worldMatrix);
    const bounds = trackRef.current ? getTrackViewBounds(trackRef.current) : null;
    controller.distance = bounds ? Math.max(100,
      (matrix[12] - bounds.center[0]) * matrix[8] +
      (matrix[13] - bounds.center[1]) * matrix[9] +
      (matrix[14] - bounds.center[2]) * matrix[10],
    ) : 1000;
    viewer.setCameraController(controller);
    mat4.copy(viewer.camera.worldMatrix, matrix);
    controller.cameraUpdateForced();
    if (previous instanceof OrthoCameraController) {
      controller.orthographic = true;
      controller.distance = Math.max(1, 1 / (Math.abs(viewer.camera.projectionMatrix[5]) * Math.tan(Math.PI / 6)));
      vec3.copy(controller.pivot, previous.translation);
    }
  }

  function flushPendingInteractionCommit() {
    if (interactionCommitFrameRef.current !== null) {
      cancelAnimationFrame(interactionCommitFrameRef.current);
      interactionCommitFrameRef.current = null;
    }
    const pending = pendingInteractionCommitRef.current;
    if (!pending) return;
    pendingInteractionCommitRef.current = null;
    if (pending.kind === 'moveEntity') {
      onMoveEntityRef.current(pending.entity, pending.position, pending.rotation);
      return;
    }
    if (pending.kind === 'rotateEntity') {
      onRotateEntityRef.current?.(pending.entity, pending.rotation);
      return;
    }
    if (pending.kind === 'scaleEntity') {
      onScaleEntityRef.current?.(pending.entity, pending.scale);
      return;
    }
    if (pending.kind === 'transformMesh') {
      onTransformMeshRef.current?.(pending.target, pending.transform);
      return;
    }
    if (pending.kind === 'moveCameraViewPoint') {
      onMoveCameraViewPointRef.current?.(pending.entity, pending.which, pending.position);
      return;
    }
    if (pending.kind === 'moveTransformSelection') {
      if (commitMeshTransformSelection(pending.selection, pending.position, pending.selection.rotation, pending.selection.scale)) return;
      onMoveTransformSelectionRef.current?.(pending.selection, pending.position);
      return;
    }
    if (pending.kind === 'rotateTransformSelection') {
      if (commitMeshTransformSelection(pending.selection, pending.selection.position, pending.rotation, pending.selection.scale)) return;
      onRotateTransformSelectionRef.current?.(pending.selection, pending.rotation);
      return;
    }
    if (pending.kind === 'scaleTransformSelection') {
      if (commitMeshTransformSelection(pending.selection, pending.selection.position, pending.selection.rotation, pending.scale)) return;
      onScaleTransformSelectionRef.current?.(pending.selection, pending.scale);
      return;
    }
    onMoveCheckpointEndpointRef.current?.(pending.entity, pending.side, pending.position);
  }

  /** Mesh gizmo drags commit through `onTransformMesh`, not the BRRES-node callbacks. */
  function commitMeshTransformSelection(
    selection: ViewportTransformSelection,
    position: Vec3,
    rotation: Vec3 | undefined,
    scale: Vec3 | undefined,
  ): boolean {
    const rendererTarget = selection.rendererTarget;
    if (!rendererTarget) return false;
    const transform = meshTransformFromGizmoPose(rendererTarget.baseCenter, position, rotation, scale);
    if (rendererTarget.kind === 'placed') {
      onTransformPlacedRef.current?.(rendererTarget.id, transform);
      return true;
    }
    applyMeshTransform(meshTargetKey(rendererTarget.target), transform);
    onTransformMeshRef.current?.(rendererTarget.target, transform);
    updateMeshHighlight();
    return true;
  }

  function scheduleInteractionCommit(pending: PendingInteractionCommit) {
    pendingInteractionCommitRef.current = pending;
    if (
      pending.kind === 'moveTransformSelection' ||
      pending.kind === 'rotateTransformSelection' ||
      pending.kind === 'scaleTransformSelection'
    ) {
      return;
    }
    if (interactionCommitFrameRef.current !== null) return;
    interactionCommitFrameRef.current = requestAnimationFrame(() => {
      interactionCommitFrameRef.current = null;
      flushPendingInteractionCommit();
    });
  }

  function grabObject(entity: { position: Vec3 }, x: number, y: number): ObjectGrab {
    const canvas = canvasRef.current, viewer = viewerRef.current;
    const pivot = canvas && viewer && projectWorldToClient(entity.position, canvas, viewer);
    return { dx: pivot ? pivot.x - x : 0, dy: pivot ? pivot.y - y : 0, height: entity.position.y };
  }

  function objectPlacement(x: number, y: number, features: boolean, grab?: ObjectGrab): Placement | null {
    const canvas = canvasRef.current, viewer = viewerRef.current;
    if (!canvas || !viewer) return null;
    const ray = screenToWorldRay(x + (grab?.dx ?? 0), y + (grab?.dy ?? 0), canvas, viewer);
    if (!ray) return null;
    const mesh = !grab || objectTools.current.surfaceSnap ? trackRef.current?.kcl ?? null : null;
    const hit = placeOnLayer(mesh, scaleVec3(ray.origin, 1 / MKW_RENDER_SCALE), ray.direction, grab?.height ?? null, features);
    if (grab && hit) grab.height = hit.position.y;
    return hit;
  }

  function showPlacement(id: number | null, hit?: Placement | null, source?: KmpEntity) {
    const scene = sceneRef.current as (SceneGfx & {
      setEditorPlacement?: (id: number | null, point?: Vec3, rotation?: Vec3, scale?: Vec3) => void;
    }) | null;
    const rotation = hit?.normal && objectTools.current.alignObjects
      ? alignedRotation(source?.rotation ?? { x: 0, y: 0, z: 0 }, hit.normal) : source?.rotation;
    scene?.setEditorPlacement?.(hit ? id : null, hit?.position, rotation, source?.scale);
  }

  function canPlaceObject() {
    return drawToolRef.current === 'none' && !gameViewRef.current && !playtestSessionRef.current && trackRef.current?.kmp;
  }

  function startEntityDrag(entity: KmpEntity, clientX: number, clientY: number) {
    if (!selectedIdsRef.current.includes(entity.id)) onSelect(entity.id);
    onInteractionStart?.();
    draggingEntityRef.current = { kind: 'entity', grab: entity.section === 'GOBJ' ? grabObject(entity, clientX, clientY) : undefined, id: entity.id, startX: clientX, startY: clientY, rotation: entity.rotation, scale: entity.scale };
  }

  function updateActiveDrag(clientX: number, clientY: number, snapToFeatures = false) {
    const drag = draggingEntityRef.current;
    if (!drag) return;
    if (drag.kind === 'gizmo') {
      handleGizmoPointerMove(clientX, clientY, drag, snapToFeatures);
      return;
    }
    if (drag.kind === 'checkpointEndpoint') {
      handleCheckpointEndpointPointerMove(clientX, clientY, drag, snapToFeatures);
      return;
    }
    if (drag.kind === 'cameraViewPoint') {
      handleCameraViewPointPointerMove(clientX, clientY, drag, snapToFeatures);
      return;
    }
    const entity = trackRef.current?.kmp?.entities.find((candidate) => candidate.id === drag.id);
    if (!entity) return;
    if (drag.spline) {
      const { original, multiplier, planePoint, planeNormal, startHit } = drag.spline;
      const canvas = canvasRef.current, viewer = viewerRef.current;
      if (!canvas || !viewer) return;
      const hit = intersectScreenWithPlane(clientX, clientY, canvas, viewer, planePoint, planeNormal);
      if (!hit) return;
      const position = addVec3(original, scaleVec3(subVec3(hit, startHit), multiplier / MKW_RENDER_SCALE));
      setDragPreview({ id: entity.id, position });
      pendingInteractionCommitRef.current = { kind: 'moveEntity', entity, position };
      return;
    }
    if (tool === 'translate') {
      if (drag.grab) {
        const hit = objectPlacement(clientX, clientY, snapToFeatures, drag.grab);
        if (!hit) return;
        const rotation = alignObjects && hit.normal && drag.rotation ? alignedRotation(drag.rotation, hit.normal) : undefined;
        setDragPreview({ id: entity.id, position: hit.position, rotation: rotation ?? entity.rotation, scale: entity.scale });
        syncRenderedGobjTransform(entity, hit.position, rotation ?? entity.rotation, entity.scale);
        scheduleInteractionCommit({ kind: 'moveEntity', entity, position: hit.position, rotation });
        return;
      }
      const position = placeFromScreen(clientX, clientY, entity.position.y, snapToFeatures);
      if (position) {
        setDragPreview({ id: entity.id, position, rotation: entity.rotation, scale: entity.scale });
        syncRenderedGobjTransform(entity, position, entity.rotation, entity.scale);
        scheduleInteractionCommit({ kind: 'moveEntity', entity, position });
      }
      return;
    }
    if (tool === 'rotate' && drag.rotation && entity.rotation) {
      const delta = clientX - drag.startX;
      const rotation = { ...drag.rotation, y: drag.rotation.y + delta };
      setDragPreview({ id: entity.id, position: entity.position, rotation, scale: entity.scale });
      syncRenderedGobjTransform(entity, entity.position, rotation, entity.scale);
      scheduleInteractionCommit({ kind: 'rotateEntity', entity, rotation });
      return;
    }
    if (tool === 'scale' && drag.scale && entity.scale) {
      const factor = Math.max(0.05, 1 + (drag.startY - clientY) / 140);
      const scale = { x: drag.scale.x * factor, y: drag.scale.y * factor, z: drag.scale.z * factor };
      setDragPreview({ id: entity.id, position: entity.position, rotation: entity.rotation, scale });
      syncRenderedGobjTransform(entity, entity.position, entity.rotation, scale);
      scheduleInteractionCommit({ kind: 'scaleEntity', entity, scale });
    }
  }

  /** World position of a path group's first or last point, where its link handle is drawn. */
  function getPathGroupHandlePosition(section: PathLinkSection, groupIndex: number, side: 'start' | 'end'): Vec3 | null {
    const kmp = trackRef.current?.kmp;
    if (!kmp) return null;
    const graph = kmp.pathGraphs.find((candidate) => candidate.pointSection === section);
    const group = graph?.groups.find((candidate) => candidate.index === groupIndex);
    if (!group) return null;
    const graphPoints = kmp.entities.filter((entity) => entity.section === section);
    const entity = side === 'start' ? graphPoints[group.startIndex] : graphPoints[group.startIndex + group.pointCount - 1];
    return entity ? entity.position : null;
  }

  /** True when `from`'s next-list already contains `to`. */
  function isPathGroupLinked(section: PathLinkSection, from: number, to: number): boolean {
    const graph = trackRef.current?.kmp?.pathGraphs.find((candidate) => candidate.pointSection === section);
    return graph?.groups.find((group) => group.index === from)?.nextGroups.includes(to) ?? false;
  }

  /** F: frames everything selected, markers and meshes alike. */
  function frameSelection(): boolean {
    const ids = selectedIdsRef.current.length > 0 ? selectedIdsRef.current : selectedIdRef.current ? [selectedIdRef.current] : [];
    const target = transformSelectionRef.current?.rendererTarget;
    return frameTargets({ entityIds: ids, meshes: meshSelectionsRef.current.map((entry) => entry.target), placedIds: target?.kind === 'placed' ? [target.id] : [] });
  }

  /**
   * Alt+left orbit pivot, in scene units: the selection's centre, else the track under the middle
   * of the view, else a point straight ahead.
   */
  function findOrbitPivot(): vec3 | null {
    const viewer = viewerRef.current;
    const canvas = canvasRef.current;
    if (!viewer || !canvas) return null;
    const kmp = trackRef.current?.kmp;
    const selected = kmp?.entities.find((entity) => entity.id === selectedIdRef.current) ?? null;
    if (selected) {
      const ground = trackRef.current ? getCheckpointGround(trackRef.current) : null;
      const position = selected.checkpoint ? checkpointGateFor(selected, ground)?.center ?? selected.position : selected.position;
      return vec3.fromValues(position.x * MKW_RENDER_SCALE, position.y * MKW_RENDER_SCALE, position.z * MKW_RENDER_SCALE);
    }
    const mesh = meshSelectionsRef.current[meshSelectionsRef.current.length - 1];
    const bounds = mesh ? getMeshBounds(mesh.target) : null;
    if (bounds) return vec3.fromValues(bounds.center.x * MKW_RENDER_SCALE, bounds.center.y * MKW_RENDER_SCALE, bounds.center.z * MKW_RENDER_SCALE);
    const pivot = transformSelectionRef.current?.position;
    if (pivot) return vec3.fromValues(pivot.x * MKW_RENDER_SCALE, pivot.y * MKW_RENDER_SCALE, pivot.z * MKW_RENDER_SCALE);
    const rect = canvas.getBoundingClientRect();
    const center = placeFromScreenDetailed(rect.left + rect.width / 2, rect.top + rect.height / 2, 0, false);
    if (center && center.source === 'mesh') {
      return vec3.fromValues(center.position.x * MKW_RENDER_SCALE, center.position.y * MKW_RENDER_SCALE, center.position.z * MKW_RENDER_SCALE);
    }
    const eye = vec3.fromValues(viewer.camera.worldMatrix[12], viewer.camera.worldMatrix[13], viewer.camera.worldMatrix[14]);
    const back = vec3.fromValues(viewer.camera.worldMatrix[8], viewer.camera.worldMatrix[9], viewer.camera.worldMatrix[10]);
    return vec3.scaleAndAdd(eye, eye, back, -600);
  }

  function getObjectPosition(index: number): Vec3 | null {
    const scene = sceneRef.current as (SceneGfx & { getEditorGobjPosition?: (index: number) => Vec3 | null }) | null;
    return scene?.getEditorGobjPosition?.(index) ?? null;
  }

  /** The points that frame a KMP entity: a checkpoint's gate, an area's volume, a camera and what it looks at. */
  function entityFramePoints(kmp: KmpDocument, entities: KmpEntity[]): Vec3[] {
    const points: Vec3[] = [];
    const areaRecords = entities.some((entity) => entity.section === 'AREA') ? gravityRecordsFromEntities(kmp.entities) : [];
    const checkpointGround = trackRef.current ? getCheckpointGround(trackRef.current) : null;
    for (const entity of entities) {
      const gate = entity.checkpoint ? checkpointGateFor(entity, checkpointGround) : null;
      if (gate) points.push(...gate.corners);
      else if (entity.section === 'GOBJ') points.push(getObjectPosition(entity.index) ?? entity.position);
      else points.push(entity.position);
      if (entity.section === 'AREA') points.push(...getAreaFramePoints(areaRecords, entity.index, rrFeaturesRef.current));
      if (entity.section === 'CAME' && entity.cameraView) points.push(entity.cameraView.start);
    }
    return points;
  }

  /** Box of a placed model: its source mesh moved by its transform, or a guess around its origin. */
  function placedFrameBox(id: string): FrameBox | null {
    const mesh = importedMeshesRef.current?.find((candidate) => candidate.id === id);
    if (!mesh) return null;
    const { translation, scale } = mesh.transform;
    const instance = importedMeshInstancesRef.current.get(id);
    const bounds = instance && getMeshScene()?.getEditorModelInstanceBounds?.(instance.instanceId);
    if (bounds) return { min: bounds.min, max: bounds.max };
    const source = mesh.sourceShape ? getMeshScene()?.getEditorMeshComponentBounds?.(mesh.sourceShape, false) : null;
    if (source) {
      const shift = (value: Vec3) => ({ x: value.x + translation.x, y: value.y + translation.y, z: value.z + translation.z });
      return { min: shift(source.min), max: shift(source.max) };
    }
    const reach = 400 * Math.max(Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z), 0.1);
    return boxAround([
      { x: translation.x - reach, y: translation.y, z: translation.z - reach },
      { x: translation.x + reach, y: translation.y + reach * 2, z: translation.z + reach },
    ]);
  }

  /**
   * Frames the free camera on a mix of KMP entities, track meshes and placed models (F, Focus). The
   * selection fills the view, the view direction is kept where it can be, and the camera never
   * ends up behind a wall or under the track: a direction with a clear line of sight is chosen.
   */
  function frameTargets(request: { entityIds?: readonly string[]; meshes?: readonly EditorMeshTarget[]; placedIds?: readonly string[] }): boolean {
    if (playtestSessionRef.current || cameraPreviewRef.current) return false;
    const viewer = viewerRef.current;
    if (!viewer) return false;
    if (cameraPreviewStateRef.current.active) endCameraPreview(viewer, true);
    const kmp = trackRef.current?.kmp;
    const boxes: Array<FrameBox | null> = [];
    if (kmp && request.entityIds?.length) {
      const wanted = new Set(request.entityIds);
      boxes.push(boxAround(entityFramePoints(kmp, kmp.entities.filter((entity) => wanted.has(entity.id)))));
    }
    for (const target of request.meshes ?? []) {
      const bounds = getMeshBounds(target);
      if (bounds) boxes.push({ min: bounds.min, max: bounds.max });
    }
    for (const id of request.placedIds ?? []) boxes.push(placedFrameBox(id));
    const box = mergeBoxes(boxes);
    if (!box) return false;
    return frameBox(viewer, box);
  }

  function frameBox(viewer: Viewer, box: FrameBox): boolean {
    syncNavigationController(viewer);
    const { center, radius } = boxSphere(box, 350);
    const target = vec3.fromValues(center.x * MKW_RENDER_SCALE, center.y * MKW_RENDER_SCALE, center.z * MKW_RENDER_SCALE);
    const navigation = viewer.cameraController;
    const halfHeight = (radius * MKW_RENDER_SCALE * 1.15) / Math.min(1, Math.max(0.1, getViewerAspect(viewer)));
    if (navigation instanceof OrthoCameraController) {
      vec3.copy(navigation.translation, target);
      navigation.z = navigation.zTarget = -Math.abs(navigation.z * viewer.camera.projectionMatrix[5]) * halfHeight;
      navigation.forceUpdate = true;
      navigation.update(viewer.inputManager, 0);
      return true;
    }
    if (navigation instanceof BlenderCameraController && navigation.orthographic) {
      vec3.copy(navigation.pivot, target);
      navigation.distance = halfHeight / Math.tan(Math.PI / 6);
      navigation.update(viewer.inputManager, 0);
      return true;
    }
    const distance = fitDistance(radius, viewer.camera.fovY, getViewerAspect(viewer));
    const world = viewer.camera.worldMatrix;
    const current = { x: -world[8], y: -world[9], z: -world[10] };
    const kcl = trackRef.current?.kcl ?? null;
    const scene = getMeshScene() as (EditorMeshRendererScene & { raycastEditorMeshes?: (origin: number[], direction: number[]) => number | null }) | null;
    // Rays start a little out from the centre, so a marker lying on the road does not hit the road.
    const lift = 30;
    const freeDistance = (center: Vec3, direction: Vec3): number => {
      const origin = { x: center.x + direction.x * lift, y: center.y + direction.y * lift, z: center.z + direction.z * lift };
      let free = Infinity;
      const collision = kcl ? raycastMesh(kcl, origin, direction, distance * 2) : null;
      if (collision) free = Math.min(free, collision.distance + lift);
      const drawn = scene?.raycastEditorMeshes?.([origin.x * MKW_RENDER_SCALE, origin.y * MKW_RENDER_SCALE, origin.z * MKW_RENDER_SCALE], [direction.x, direction.y, direction.z]);
      if (drawn !== null && drawn !== undefined) free = Math.min(free, drawn / MKW_RENDER_SCALE + lift);
      return free;
    };
    const plan = planFrame(center, distance, current, freeDistance);
    const eye = vec3.fromValues(plan.eye.x * MKW_RENDER_SCALE, plan.eye.y * MKW_RENDER_SCALE, plan.eye.z * MKW_RENDER_SCALE);
    const controller = viewer.cameraController instanceof FPSCameraController ? viewer.cameraController : new FPSCameraController();
    if (!(viewer.cameraController instanceof FPSCameraController)) viewer.setCameraController(controller);
    applyFPSCameraFrame(controller, { eye, target });
    controller.update(viewer.inputManager, 0);
    viewer.camera.worldMatrixUpdated();
    return true;
  }

  //#region Mouse model
  //
  // One code path owns the mouse (noclip's own grab is switched off in `bootViewer`). Every
  // press starts exactly one gesture, that gesture holds *pointer capture* — not pointer lock —
  // until the button is released anywhere, and every way it can end goes through
  // `endPointerGesture`. The rules themselves are in `src/ui/viewport/pointerIntent.ts`.

  /** Which camera gesture the current view mode and playback state allow. */
  function cameraGestureOptions(modifiers?: ReturnType<typeof readModifiers>) {
    const viewer = viewerRef.current;
    return {
      preset: navigationPresetRef.current,
      modifiers,
      orthographic: viewer ? viewer.cameraController instanceof OrthoCameraController : false,
      // A camera preview or a playtest is driving the camera; the mouse must not fight it.
      mouseLookAllowed: !cameraPreviewStateRef.current.active && !playtestStateRef.current.active,
    };
  }

  function updateCanvasCursor() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.dataset.cursor = cursorForGesture(pointerGestureRef.current);
  }

  /**
   * Registers the gesture and takes pointer capture. Capture, not pointer lock: the drag keeps
   * receiving moves outside the canvas and outside the window, and the cursor stays the user's.
   */
  function beginPointerGesture(
    canvas: HTMLCanvasElement,
    event: PointerEvent<HTMLCanvasElement>,
    kind: 'select' | 'drag' | 'camera',
    camera: CameraGestureMode | null = null,
    capture = true,
  ): ViewportGesture {
    const gesture = beginGesture({
      kind,
      camera,
      pointerId: event.pointerId,
      button: toViewportMouseButton(event.button),
      clientX: event.clientX,
      clientY: event.clientY,
      modifiers: readModifiers(event),
    });
    pointerGestureRef.current = gesture;
    if (capture) capturePointer(canvas, event.pointerId);
    if (camera) startCameraGesture(canvas, gesture, event.clientX, event.clientY);
    updateCanvasCursor();
    return gesture;
  }

  function capturePointer(canvas: HTMLCanvasElement, pointerId: number) {
    try {
      if (!canvas.hasPointerCapture?.(pointerId)) canvas.setPointerCapture(pointerId);
    } catch {
      // Synthetic pointer ids (the browser smoke test) have nothing to capture.
    }
  }

  function startCameraGesture(canvas: HTMLCanvasElement, gesture: ViewportGesture, clientX: number, clientY: number) {
    if (!gesture.camera) return;
    // A right press only takes the pointer once it turns out to be a drag.
    capturePointer(canvas, gesture.pointerId);
    cameraLookDragRef.current = {
      mode: gesture.camera,
      lastClientX: clientX,
      lastClientY: clientY,
      pointerId: gesture.pointerId,
      pointerLocked: typeof document !== 'undefined' && document.pointerLockElement === canvas,
      skipNextDelta: false,
      pivot: gesture.camera === 'orbit' ? findOrbitPivot() : null,
    };
    setViewportCameraLookActive(true);
    if (viewerRef.current) {
      viewerRef.current.inputManager.buttons = gesture.button === 'right' ? 2 : gesture.button === 'middle' ? 4 : 1;
    }
    // Only the right-button first-person look locks the pointer, and only because turning past
    // the window edge has to keep working. It is released on every exit below.
    if (usesPointerLock(gesture)) requestCanvasPointerLock(canvas);
  }

  /**
   * Asks for pointer lock and swallows the refusal. A denial is not an error here: the gesture
   * falls back to client-coordinate deltas, which turn the camera just as well inside the window.
   * `requestPointerLock` returns a promise in current Chromium, so the rejection has to be caught
   * or it surfaces as an unhandled rejection in the console.
   */
  function requestCanvasPointerLock(canvas: HTMLCanvasElement) {
    pointerLockDeniedRef.current = null;
    try {
      const request = canvas.requestPointerLock?.() as unknown;
      if (request && typeof (request as PromiseLike<void>).then === 'function') {
        void (request as Promise<void>).catch((error: unknown) => {
          pointerLockDeniedRef.current = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        });
      }
    } catch (error) {
      pointerLockDeniedRef.current = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    }
  }

  function handleCanvasPointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (playtestSessionRef.current) return;
    const button = toViewportMouseButton(event.button);
    if (button === 'other') return;
    // One gesture at a time: a second button while a drag runs must not steal the pointer.
    if (pointerGestureRef.current) return;

    const canvas = event.currentTarget;
    // Cancelling `pointerdown` suppresses the compatibility `mousedown`, which is what used to
    // reach noclip's InputManager and pointer-lock the cursor on an ordinary click.
    event.preventDefault();
    event.stopPropagation();
    // GrabManager used to focus the canvas for us; keyboard fly needs it focused.
    canvas.focus({ preventScroll: true });

    const cameraMode = cameraModeForButton(button, cameraGestureOptions(readModifiers(event)));
    if (navigationPresetRef.current === 'blender27' && button === 'right') {
      beginPointerGesture(canvas, event, 'select');
      return;
    }
    if (button !== 'left') {
      if (navigationPresetRef.current === 'editor') {
        // Right and middle presses wait to see whether they are a click or a drag; a right
        // click is the context menu and must not capture or lock anything.
        beginPointerGesture(canvas, event, 'select', null, capturesOnPress(button));
        return;
      }
      if (cameraMode) beginPointerGesture(canvas, event, 'camera', cameraMode);
      return;
    }
    if (draggingEntityRef.current) return;

    const additiveSelection = isAdditiveSelectionModifier(event);
    const scene = sceneRef.current as SceneGfx & {
      pickEditorHandle?: (normalizedX: number, normalizedY: number) => SceneOverlayPick | null;
    } | null;
    showPlacement(null);
    const scenePick = pickSceneHandle(scene, event.clientX, event.clientY, canvas);
    const surface = !scenePick ? pickSurfaceAtClient(event.clientX, event.clientY) : null;
    if (surface?.placedMeshId && !additiveSelection && tool === 'translate' && drawTool === 'none' && !gameView && navigationPresetRef.current !== 'blender27') {
      const mesh = importedMeshesRef.current?.find(item => item.id === surface.placedMeshId && !item.sourceShape);
      if (mesh) {
        const { translation: position, rotation, scale } = mesh.transform;
        const selection: ViewportTransformSelection = {
          id: mesh.id, label: mesh.label ?? mesh.sourcePath, position, rotation, scale,
          rendererTarget: { kind: 'placed', id: mesh.id, baseCenter: { x: 0, y: 0, z: 0 } },
        };
        placedDrag.current = { selection, grab: grabObject(selection, event.clientX, event.clientY), hit: null, copy: event.altKey };
        beginPointerGesture(canvas, event, 'drag');
        return;
      }
    }
    if (event.altKey && !additiveSelection && canPlaceObject() && navigationPresetRef.current !== 'blender27') {
      const source = pickEntityFromPick(scenePick) ?? objectEntityForSurface(surface);
      if (source?.section === 'GOBJ' && source.objectId !== undefined) {
        copyDrag.current = { source, grab: grabObject(source, event.clientX, event.clientY), target: null };
        beginPointerGesture(canvas, event, 'drag');
      } else beginPointerGesture(canvas, event, 'select');
      return;
    }
    if (event.altKey) {
      beginPointerGesture(canvas, event, 'select');
      return;
    }
    if (scenePick?.kind === 'point' && scenePick.id.startsWith('spline-') && selected?.routePoint && viewerRef.current) {
      const route = trackRef.current?.kmp?.routes[selected.routePoint.routeIndex];
      const handle = route && splineHandles(route, selected.routePoint.pointIndex, previewGeometry(route)).find(h => 'spline-' + h.side === scenePick.id);
      if (!route || !handle) return;
      const planePoint = scaleVec3(handle.position, MKW_RENDER_SCALE);
      const planeNormal = getCameraForward(canvas, viewerRef.current);
      const startHit = intersectScreenWithPlane(event.clientX, event.clientY, canvas, viewerRef.current, planePoint, planeNormal);
      if (!startHit) return;
      onInteractionStart?.();
      draggingEntityRef.current = {
        kind: 'entity', id: 'POTI-' + route.index + '-' + handle.target, startX: event.clientX, startY: event.clientY,
        spline: { original: route.points[handle.target].position, multiplier: handle.multiplier, planePoint, planeNormal, startHit },
      };
      beginPointerGesture(canvas, event, 'drag');
      return;
    }

    // Dragging one group's connection handle onto another group's wires the two together.
    const linkHandle = scenePick?.kind === 'point' ? parsePathLinkHandleId(scenePick.id) : null;
    if (linkHandle && pathLinkSection === linkHandle.section) {
      const anchor = getPathGroupHandlePosition(linkHandle.section, linkHandle.groupIndex, linkHandle.side);
      if (anchor) {
        const next: PathLinkDragState = {
          section: linkHandle.section,
          fromGroup: linkHandle.groupIndex,
          fromSide: linkHandle.side,
          anchor,
          cursor: anchor,
          hoverGroup: null,
        };
        pathLinkDragRef.current = next;
        setPathLinkDrag(next);
        beginPointerGesture(canvas, event, 'drag');
        return;
      }
    }

    // "Draw a checkpoint": a plain left-drag across the track becomes one checkpoint line.
    if (drawTool === 'checkpoint' && onDrawCheckpoint && !additiveSelection && !event.altKey) {
      const start = placeFromScreen(event.clientX, event.clientY, 0, isCollisionSnapModifier(event));
      if (start) {
        const next: CheckpointDrawState = { start, current: start };
        checkpointDrawRef.current = next;
        setCheckpointDraw(next);
        beginPointerGesture(canvas, event, 'drag');
        return;
      }
    }

    // Path draw tool: a click on the track adds a point (on release); a drag still moves the camera.
    if (drawTool === 'path' && onDrawPathPoint && !additiveSelection && !event.altKey && !isGizmoPick(scenePick)) {
      beginPointerGesture(canvas, event, 'select');
      return;
    }

    const pickedHandle = pickToGizmoHandle(scenePick);
    const transformTarget = pickTransformSelectionFromPick(scenePick);
    // Markers first; then an object model under the cursor (the model is the object's handle).
    const entity = transformTarget?.entity ?? pickEntityFromPick(scenePick) ?? objectEntityForSurface(surface);

    if (additiveSelection && !scenePick && !entity) {
      const nextMarquee = { additive: true, startX: event.clientX, startY: event.clientY, currentX: event.clientX, currentY: event.clientY };
      marqueeSelectionRef.current = nextMarquee;
      setMarqueeSelection(nextMarquee);
      beginPointerGesture(canvas, event, 'drag');
      return;
    }
    // Shift is "add to the selection", never "grab this", and an additive press on a gizmo is
    // a selection too. Both still decide on release.
    if (event.shiftKey || (additiveSelection && scenePick && scenePick.kind !== 'point')) {
      beginPointerGesture(canvas, event, 'select');
      return;
    }

    const startTransformDrag = (drag: ActiveDragState | null) => {
      if (!transformTarget || !drag) return false;
      if (transformTarget.kind === 'kmp' && transformTarget.entity && !selectedIdsRef.current.includes(transformTarget.entity.id)) onSelect(transformTarget.entity.id);
      onInteractionStart?.();
      setActiveGizmoHandle(pickedHandle);
      setHoveredGizmoHandle(pickedHandle);
      const selection = transformTarget.selection;
      setDragPreview({ id: selection.id, position: selection.position, rotation: selection.rotation, scale: selection.scale });
      // Escape puts the renderer back where the document still says the thing is.
      dragRevertRef.current = () => revertTransformSelection(transformTarget, selection);
      draggingEntityRef.current = drag;
      beginPointerGesture(canvas, event, 'drag');
      return true;
    };

    if (scenePick?.kind === 'center') {
      const drag = transformTarget && viewerRef.current
        ? createCenterGizmoDragState(transformTarget.selection, toolRef.current, event.clientX, event.clientY, canvas, viewerRef.current)
        : null;
      if (startTransformDrag(drag)) return;
      beginPointerGesture(canvas, event, 'select');
      return;
    }
    if (scenePick?.kind === 'plane') {
      const drag = transformTarget && viewerRef.current
        ? createPlaneGizmoDragState(transformTarget.selection, scenePick.plane, toolRef.current, event.clientX, event.clientY, canvas, viewerRef.current)
        : null;
      if (startTransformDrag(drag)) return;
      beginPointerGesture(canvas, event, 'select');
      return;
    }
    if (scenePick?.kind === 'axis') {
      const drag = transformTarget && viewerRef.current
        ? createGizmoDragState(transformTarget.selection, scenePick.axis, toolRef.current, event.clientX, event.clientY, canvas, viewerRef.current)
        : null;
      if (startTransformDrag(drag)) return;
      beginPointerGesture(canvas, event, 'select');
      return;
    }
    if (scenePick?.kind === 'checkpointEndpoint' && entity?.checkpoint) {
      const checkpointEntity = entity;
      const side = scenePick.side;
      if (!selectedIdsRef.current.includes(checkpointEntity.id)) onSelect(checkpointEntity.id);
      onInteractionStart?.();
      draggingEntityRef.current = { kind: 'checkpointEndpoint', id: checkpointEntity.id, side };
      dragRevertRef.current = () => revertOverlayDrag();
      beginPointerGesture(canvas, event, 'drag');
      return;
    }
    if (scenePick?.kind === 'cameraViewPoint') {
      const cameraEntity = trackRef.current?.kmp?.entities.find((candidate) => candidate.id === scenePick.id);
      if (cameraEntity?.cameraView) {
        if (!selectedIdsRef.current.includes(cameraEntity.id)) onSelect(cameraEntity.id);
        onInteractionStart?.();
        draggingEntityRef.current = { kind: 'cameraViewPoint', id: cameraEntity.id, which: scenePick.which };
        dragRevertRef.current = () => revertOverlayDrag();
        beginPointerGesture(canvas, event, 'drag');
        return;
      }
    }
    if (entity && navigationPresetRef.current !== 'blender27') {
      pendingEntityDragRef.current = { id: entity.id, surface, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, additive: additiveSelection };
      dragRevertRef.current = () => revertEntityTransform(entity);
      beginPointerGesture(canvas, event, 'drag');
      return;
    }
    // Nothing to grab: this is a click until it travels far enough to be a camera move.
    beginPointerGesture(canvas, event, 'select');
  }

  function handleCanvasPointerMove(event: PointerEvent<HTMLCanvasElement>) {
    if (playtestSessionRef.current) return;
    const gesture = pointerGestureRef.current;
    if (gesture && event.pointerId !== gesture.pointerId) return;

    if (gesture && !gesture.moved && movedBeyondSlop(gesture, event.clientX, event.clientY)) {
      gesture.moved = true;
      // A left press on empty space turns into a camera move once it travels — the same gesture
      // every other 3D editor has, and without ever taking the cursor away.
      if (gesture.kind === 'select') {
        const mode = cameraModeForButton(gesture.button, cameraGestureOptions(gesture.modifiers));
        if (mode) {
          gesture.camera = mode;
          startCameraGesture(event.currentTarget, gesture, gesture.startX, gesture.startY);
        }
      }
      updateCanvasCursor();
    }

    if (cameraLookDragRef.current) {
      applyCameraGestureMove(event);
      return;
    }

    lastPointerRef.current = {
      x: event.clientX,
      y: event.clientY,
      snapToFeatures: isCollisionSnapModifier(event),
      altKey: event.altKey,
    };
    if (marqueeSelectionRef.current) {
      const nextMarquee = { ...marqueeSelectionRef.current, currentX: event.clientX, currentY: event.clientY };
      marqueeSelectionRef.current = nextMarquee;
      setMarqueeSelection(nextMarquee);
      return;
    }
    if (checkpointDrawRef.current) {
      const current = placeFromScreen(event.clientX, event.clientY, checkpointDrawRef.current.start.y, isCollisionSnapModifier(event));
      if (current) {
        const next = { ...checkpointDrawRef.current, current };
        checkpointDrawRef.current = next;
        setCheckpointDraw(next);
      }
      return;
    }
    if (pathLinkDragRef.current) {
      const drag = pathLinkDragRef.current;
      const cursor = placeFromScreen(event.clientX, event.clientY, drag.anchor.y, false) ?? drag.cursor;
      const scene = sceneRef.current as SceneGfx & {
        pickEditorHandle?: (normalizedX: number, normalizedY: number) => SceneOverlayPick | null;
      } | null;
      const pick = pickSceneHandle(scene, event.clientX, event.clientY, event.currentTarget);
      const handle = pick?.kind === 'point' ? parsePathLinkHandleId(pick.id) : null;
      const hoverGroup = handle && handle.section === drag.section && handle.groupIndex !== drag.fromGroup ? handle.groupIndex : null;
      const next = { ...drag, cursor, hoverGroup };
      pathLinkDragRef.current = next;
      setPathLinkDrag(next);
      return;
    }
    const placed = placedDrag.current;
    if (placed) {
      if (!gesture?.moved) return;
      const { selection } = placed;
      const hit = objectPlacement(event.clientX, event.clientY, isCollisionSnapModifier(event), placed.grab);
      placed.hit = hit;
      const rotation = alignObjects && hit?.normal && selection.rotation ? alignedRotation(selection.rotation, hit.normal) : selection.rotation;
      syncRenderedTransformSelection(selection, hit?.position ?? selection.position, rotation, selection.scale);
      return;
    }
    const copy = copyDrag.current;
    if (copy) {
      if (!gesture?.moved) return;
      const hit = objectPlacement(event.clientX, event.clientY, isCollisionSnapModifier(event), copy.grab);
      copy.target = hit;
      showPlacement(copy.source.objectId!, copy.target, copy.source);
      return;
    }
    const pendingEntityDrag = pendingEntityDragRef.current;
    if (pendingEntityDrag && event.pointerId === pendingEntityDrag.pointerId) {
      const entity = trackRef.current?.kmp?.entities.find((candidate) => candidate.id === pendingEntityDrag.id);
      if (!entity) {
        pendingEntityDragRef.current = null;
        return;
      }
      const moved = Math.hypot(event.clientX - pendingEntityDrag.startX, event.clientY - pendingEntityDrag.startY);
      if (moved >= ENTITY_DRAG_START_THRESHOLD_PX) {
        pendingEntityDragRef.current = null;
        startEntityDrag(entity, pendingEntityDrag.startX, pendingEntityDrag.startY);
        updateActiveDrag(event.clientX, event.clientY, isCollisionSnapModifier(event));
      }
      return;
    }
    if (draggingEntityRef.current) {
      updateActiveDrag(event.clientX, event.clientY, isCollisionSnapModifier(event));
      return;
    }
    if (gesture) return;
    updateRouteInsertPreview(event.clientX, event.clientY, event.altKey, isCollisionSnapModifier(event));
    updateHoveredEntity(event.clientX, event.clientY, event.currentTarget);
  }

  /** Feeds one mouse delta to whichever camera controller is installed. */
  function applyCameraGestureMove(event: PointerEvent<HTMLCanvasElement>) {
    const cameraLook = cameraLookDragRef.current;
    const viewer = viewerRef.current;
    if (!cameraLook || event.pointerId !== cameraLook.pointerId) return;
    const canvas = canvasRef.current;
    const pointerLocked = typeof document !== 'undefined' && document.pointerLockElement === canvas;
    const skip = cameraLook.skipNextDelta || cameraLook.pointerLocked !== pointerLocked;
    const delta = cameraLookDelta(
      pointerLocked ? event.movementX : event.clientX - cameraLook.lastClientX,
      pointerLocked ? event.movementY : event.clientY - cameraLook.lastClientY,
      { skip },
    );
    cameraLookDragRef.current = {
      ...cameraLook,
      lastClientX: event.clientX,
      lastClientY: event.clientY,
      pointerLocked,
      skipNextDelta: false,
    };
    if (!delta || !viewer) return;
    viewer.inputManager.buttons = event.buttons;
    const controller = viewer.cameraController;
    if (controller instanceof BlenderCameraController) {
      // Modifiers can change while MMB remains held, as in Blender.
      const mode = cameraModeForButton('middle', cameraGestureOptions(readModifiers(event)));
      if (mode === 'pan') controller.pan(delta.dx, delta.dy, canvas?.clientHeight ?? 1);
      else if (mode === 'zoom') controller.zoom(delta.dy / 20);
      else controller.orbit(delta.dx, delta.dy);
    } else applyCameraGesture(viewer, cameraLook.mode, delta.dx, delta.dy, cameraLook.pivot);
  }

  /**
   * The single exit from every gesture: pointer capture and pointer lock are given up, the drag
   * lands its edit (or, for Escape, is put back), and a press that never moved becomes a click.
   */
  function endPointerGesture(reason: GestureEndReason, event?: PointerEvent<HTMLCanvasElement>) {
    const gesture = pointerGestureRef.current;
    if (!gesture) return;
    if (event && event.pointerId !== gesture.pointerId) return;
    pointerGestureRef.current = null;

    const canvas = event?.currentTarget ?? canvasRef.current;
    releaseCameraLook(canvas);
    if (canvas) {
      try {
        if (canvas.hasPointerCapture?.(gesture.pointerId)) canvas.releasePointerCapture(gesture.pointerId);
      } catch {
        // Already gone.
      }
    }

    const placed = placedDrag.current;
    if (placed) {
      placedDrag.current = null;
      const { selection, hit, copy } = placed;
      const commit = reason === 'pointerup' && gesture.moved && hit;
      if (!commit || copy) syncRenderedTransformSelection(selection, selection.position, selection.rotation, selection.scale);
      if (commit) {
        const rotation = objectTools.current.alignObjects && hit.normal && selection.rotation ? alignedRotation(selection.rotation, hit.normal) : selection.rotation;
        if (!copy) onSelectTransformSelectionRef.current?.(selection.id);
        onTransformPlacedRef.current?.(selection.id, { translation: hit.position, rotation: rotation!, scale: selection.scale! }, copy);
      } else if (reason === 'pointerup' && !gesture.moved) performSelectionClick(gesture, canvas);
      updateCanvasCursor();
      return;
    }
    const copy = copyDrag.current;
    if (copy) {
      copyDrag.current = null;
      showPlacement(null);
      if (reason === 'pointerup') {
        if (!gesture.moved) performSelectionClick(gesture, canvas);
        else if (copy.target) objectTools.current.onAddObject?.(copy.source.objectId!, copy.target.position, copy.target.normal, copy.source);
      }
      updateCanvasCursor();
      return;
    }
    finishActiveDrag(shouldCommitOnEnd(reason));
    if (shouldSelectOnRelease(gesture, reason, navigationPresetRef.current === 'blender27' ? 'right' : 'left')) performSelectionClick(gesture, canvas);
    else if (navigationPresetRef.current !== 'blender27' && isContextClick(gesture, reason)) openContextMenu(gesture.startX, gesture.startY);
    updateCanvasCursor();
  }

  /**
   * Pointer capture went away. For a right-button look that is expected: pointer lock implicitly
   * releases the capture when it engages (Chromium fires `lostpointercapture` right after
   * `pointerlockchange`), and ending the gesture there killed the look a frame after it started
   * and then exited the lock again. The lock itself ends the gesture if it is lost. Every other
   * gesture really is over when its capture is.
   */
  function handleCanvasLostPointerCapture(event: PointerEvent<HTMLCanvasElement>) {
    const gesture = pointerGestureRef.current;
    if (gesture && !endsOnLostPointerCapture(gesture)) return;
    endPointerGesture('lostcapture', event);
  }

  /** Ends whatever the gesture was editing. `commit` is false only when the user pressed Escape. */
  function finishActiveDrag(commit: boolean) {
    const canvas = canvasRef.current;
    if (marqueeSelectionRef.current) {
      if (commit) {
        completeMarqueeSelection(canvas);
      } else {
        marqueeSelectionRef.current = null;
        setMarqueeSelection(null);
      }
      return;
    }
    if (checkpointDrawRef.current) {
      const draw = checkpointDrawRef.current;
      checkpointDrawRef.current = null;
      setCheckpointDraw(null);
      // 3D checkpoints can be drawn up a wall, where the ends share X/Z: measure with height too.
      const dy = trackRef.current?.kmp?.checkpoints3D ? draw.current.y - draw.start.y : 0;
      if (commit && Math.hypot(draw.current.x - draw.start.x, dy, draw.current.z - draw.start.z) >= MIN_CHECKPOINT_DRAW_WIDTH) {
        onDrawCheckpoint?.(draw.start, draw.current);
        onDrawToolFinished?.();
      }
      return;
    }
    if (pathLinkDragRef.current) {
      const drag = pathLinkDragRef.current;
      pathLinkDragRef.current = null;
      setPathLinkDrag(null);
      if (commit && drag.hoverGroup !== null && drag.hoverGroup !== drag.fromGroup) {
        const [from, to] = drag.fromSide === 'end' ? [drag.fromGroup, drag.hoverGroup] : [drag.hoverGroup, drag.fromGroup];
        // Dragging onto a group that is already connected takes the connection away again, so
        // the same gesture both wires and unwires.
        if (isPathGroupLinked(drag.section, from, to)) onUnlinkPathGroups?.(drag.section, from, to);
        else onLinkPathGroups?.(drag.section, from, to);
      }
      return;
    }
    const pendingEntityDrag = pendingEntityDragRef.current;
    if (pendingEntityDrag) {
      pendingEntityDragRef.current = null;
      // Pressing an entity and letting go without moving is how you select it.
      if (commit) {
        const { id, additive, surface } = pendingEntityDrag;
        selectEntity(id, additive);
        if (surface) surfacePickingRef.current?.onPick(surface, { additive });
      }
    }
    const hadDrag = draggingEntityRef.current !== null;
    if (commit) {
      flushPendingInteractionCommit();
    } else {
      cancelPendingInteractionCommit();
      dragRevertRef.current?.();
    }
    dragRevertRef.current = null;
    draggingEntityRef.current = null;
    setActiveGizmoHandle(null);
    setDragPreview(null);
    if (hadDrag) onInteractionEnd?.();
  }

  function cancelPendingInteractionCommit() {
    if (interactionCommitFrameRef.current !== null) {
      cancelAnimationFrame(interactionCommitFrameRef.current);
      interactionCommitFrameRef.current = null;
    }
    pendingInteractionCommitRef.current = null;
  }

  /** Escape during a gizmo drag: redraw the thing where the document still has it. */
  function revertTransformSelection(target: TransformSelectionTarget, selection: ViewportTransformSelection) {
    if (target.kind === 'kmp' && target.entity) {
      revertEntityTransform(target.entity);
      return;
    }
    syncRenderedTransformSelection(selection, selection.position, selection.rotation, selection.scale);
  }

  function revertEntityTransform(entity: KmpEntity) {
    const current = trackRef.current?.kmp?.entities.find((candidate) => candidate.id === entity.id) ?? entity;
    syncRenderedGobjTransform(current, current.position, current.rotation, current.scale);
  }

  /** Checkpoint ends and camera view points only live in the overlay, so redrawing it is enough. */
  function revertOverlayDrag() {
    syncSceneOverlay(trackRef.current, selectedIdRef.current);
  }

  /** A left press that never travelled: pick whatever sits under it. */
  function performSelectionClick(gesture: ViewportGesture, canvas: HTMLCanvasElement | null) {
    if (!canvas) return;
    selectAtClient(gesture.startX, gesture.startY, gesture.modifiers, canvas);
  }

  /**
   * One click, one pick, in priority order: a gizmo handle (never a selection change), a marker,
   * an object's model, then the track surface. A track hit selects that mesh piece through
   * `onSelectMesh` and also reports the surface through `surfacePicking.onPick`.
   */
  function selectAtClient(clientX: number, clientY: number, modifiers: PointerModifiers, canvas: HTMLCanvasElement) {
    const additive = isAdditiveSelectionModifier(modifiers);
    if (modifiers.altKey) {
      const candidate = onInsertRoutePoint ? resolveRouteInsertCandidate(clientX, clientY, isCollisionSnapModifier(modifiers)) : null;
      if (candidate) onInsertRoutePoint?.(candidate.target, candidate.position);
      else if (canPlaceObject() && !additive) {
        const hit = objectPlacement(clientX, clientY, isCollisionSnapModifier(modifiers));
        if (!hit) return;
        const tools = objectTools.current;
        if (tools.placementObjectId === null) tools.onPickPlacementObject?.(hit.position);
        else tools.onAddObject?.(tools.placementObjectId, hit.position, hit.normal);
      }
      return;
    }
    const scene = sceneRef.current as SceneGfx & {
      pickEditorHandle?: (normalizedX: number, normalizedY: number) => SceneOverlayPick | null;
    } | null;
    const scenePick = pickSceneHandle(scene, clientX, clientY, canvas);
    if (isGizmoPick(scenePick)) return;
    if (drawToolRef.current === 'path' && onDrawPathPointRef.current && !additive) {
      const position = placeFromScreen(clientX, clientY, 0, isCollisionSnapModifier(modifiers));
      if (position) onDrawPathPointRef.current(position);
      return;
    }
    const pickedTransformSelection = pickTransformSelectionFromPick(scenePick);
    if (pickedTransformSelection?.kind === 'external') {
      onSelectTransformSelectionRef.current?.(pickedTransformSelection.selection.id);
      return;
    }
    const marker = pickedTransformSelection?.entity ?? pickEntityFromPick(scenePick);
    if (marker) {
      selectEntity(marker.id, additive);
      return;
    }
    const hit = pickWorldAtClient(clientX, clientY);
    if (hit.kind === 'object') {
      selectEntity(hit.entity.id, additive);
      surfacePickingRef.current?.onPick(hit.surface, { additive });
      return;
    }
    if (hit.kind === 'mesh') {
      const meshHandled = selectMeshFromPick(hit.pick, additive);
      surfacePickingRef.current?.onPick(hit.surface, { additive, meshHandled });
      return;
    }
    if (!additive) {
      onSelect(null);
      if (meshSelectionsRef.current.length > 0) applyMeshSelection([], true);
    }
    surfacePickingRef.current?.onPick(hit.kind === 'surface' ? hit.surface : null, { additive });
  }

  /** Selects a KMP entity; a plain click also drops the mesh selection. */
  function selectEntity(id: string, additive: boolean) {
    if (!additive && meshSelectionsRef.current.length > 0) applyMeshSelection([], true);
    onSelect(id, { additive });
  }

  /** What a plain right-click landed on, for `onContextMenu`. Picking only; nothing is selected. */
  function openContextMenu(clientX: number, clientY: number) {
    const callback = onContextMenuRef.current;
    const canvas = canvasRef.current;
    if (!callback || !canvas || playtestSessionRef.current) return;
    const scene = sceneRef.current as SceneGfx & {
      pickEditorHandle?: (normalizedX: number, normalizedY: number) => SceneOverlayPick | null;
    } | null;
    const scenePick = pickSceneHandle(scene, clientX, clientY, canvas);
    const picked = pickTransformSelectionFromPick(scenePick);
    const markerId = picked?.entity?.id ?? pickEntityFromPick(scenePick)?.id ?? null;
    let hit: ViewportContextHit;
    if (picked?.selection.rendererTarget?.kind === 'editorMesh') {
      hit = { kind: 'mesh', target: picked.selection.rendererTarget.target, position: placeFromScreen(clientX, clientY) ?? picked.selection.position };
    } else if (picked?.selection.rendererTarget?.kind === 'placed') {
      hit = { kind: 'placed', id: picked.selection.rendererTarget.id, position: placeFromScreen(clientX, clientY) ?? picked.selection.position };
    } else if (markerId) {
      hit = { kind: 'entity', id: markerId };
    } else {
      const world = pickWorldAtClient(clientX, clientY);
      if (world.kind === 'object') hit = { kind: 'surface', pick: world.surface };
      else if (world.kind === 'mesh') {
        hit = { kind: 'mesh', target: world.target, position: world.pick.hitPoint };
      }
      else if (world.kind === 'surface') hit = { kind: 'surface', pick: world.surface };
      else {
        const position = placeFromScreen(clientX, clientY, 0, false);
        hit = position ? { kind: 'none', position } : { kind: 'none' };
      }
    }
    callback(hit, { clientX, clientY });
  }

  function handleCanvasPointerLeave(event?: PointerEvent<HTMLCanvasElement>) {
    // A gesture owns the pointer until the button comes up; leaving the canvas must not end it.
    if (pointerGestureRef.current) return;
    setHoveredGizmoHandle(null);
    if (hoveredIdRef.current !== null) setHoveredId(null);
    lastPointerRef.current = null;
    showPlacement(null);
    setRouteInsertPreview(null);
    clearSurfaceHover();
  }

  //#endregion

function handleGizmoPointerMove(clientX: number, clientY: number, drag: GizmoDragState, snapToFeatures = false) {
  const target = findTransformSelectionById(drag.id);
  const viewer = viewerRef.current;
  const canvas = canvasRef.current;
  if (!target || !viewer || !canvas) return;
  const selection = target.selection;
  if (drag.mode === 'angular') {
    const hit = intersectScreenWithPlane(clientX, clientY, canvas, viewer, drag.center, drag.planeNormal);
    if (!hit) return;
    const angle = ringAngleForHit(hit, drag.center, drag.angleBasisX, drag.angleBasisY);
    if (angle === null) return;
    const rawDegrees = -normalizeAngle(angle - drag.startAngle) * (180 / Math.PI);
    const deltaDegrees = snapRef.current !== null ? snapValue(rawDegrees, ROTATION_SNAP_DEGREES) : rawDegrees;
    const rotation = addAxisDelta(drag.rotation, drag.axis, deltaDegrees);
    setDragPreview({ id: selection.id, position: selection.position, rotation, scale: selection.scale });
    if (target.kind === 'kmp' && target.entity) {
      syncRenderedGobjTransform(target.entity, selection.position, rotation, selection.scale);
      scheduleInteractionCommit({ kind: 'rotateEntity', entity: target.entity, rotation });
    } else {
      syncRenderedTransformSelection(selection, selection.position, rotation, selection.scale);
      scheduleInteractionCommit({ kind: 'rotateTransformSelection', selection, rotation });
    }
    return;
  }
  if (drag.mode === 'planar') {
    const hit = intersectScreenWithPlane(clientX, clientY, canvas, viewer, drag.planePoint, drag.planeNormal);
    if (!hit) return;
    let position = {
      x: drag.position.x + (hit.x - drag.startHit.x) / MKW_RENDER_SCALE,
      y: drag.position.y + (hit.y - drag.startHit.y) / MKW_RENDER_SCALE,
      z: drag.position.z + (hit.z - drag.startHit.z) / MKW_RENDER_SCALE,
    };
    if (snapToFeatures) position = snapDraggedPositionToCollision(position);
    else if (snapRef.current !== null) position = snapChangedAxes(position, drag.position, snapRef.current);
    setDragPreview({ id: selection.id, position, rotation: selection.rotation, scale: selection.scale });
    if (target.kind === 'kmp' && target.entity) {
      syncRenderedGobjTransform(target.entity, position, selection.rotation, selection.scale);
      scheduleInteractionCommit({ kind: 'moveEntity', entity: target.entity, position });
    } else {
      syncRenderedTransformSelection(selection, position, selection.rotation, selection.scale);
      scheduleInteractionCommit({ kind: 'moveTransformSelection', selection, position });
    }
    return;
  }
  if (drag.mode === 'uniformScale') {
    const hit = intersectScreenWithPlane(clientX, clientY, canvas, viewer, scaleVec3(drag.center, MKW_RENDER_SCALE), drag.planeNormal);
    if (!hit) return;
    const center = scaleVec3(drag.center, MKW_RENDER_SCALE);
    const radius = Math.hypot(hit.x - center.x, hit.y - center.y, hit.z - center.z);
    const factor = Math.max(0.05, Math.min(20, radius / drag.startRadius));
    const scale = {
      x: drag.scale.x * factor,
      y: drag.scale.y * factor,
      z: drag.scale.z * factor,
    };
    setDragPreview({ id: selection.id, position: selection.position, rotation: selection.rotation, scale });
    if (target.kind === 'kmp' && target.entity) {
      syncRenderedGobjTransform(target.entity, selection.position, selection.rotation, scale);
      scheduleInteractionCommit({ kind: 'scaleEntity', entity: target.entity, scale });
    } else {
      syncRenderedTransformSelection(selection, selection.position, selection.rotation, scale);
      scheduleInteractionCommit({ kind: 'scaleTransformSelection', selection, scale });
    }
    return;
  }
  if (drag.mode === 'planarScale') {
    const hit = intersectScreenWithPlane(clientX, clientY, canvas, viewer, drag.planePoint, drag.planeNormal);
    if (!hit) return;
    const local = {
      x: (hit.x - drag.planePoint.x) / MKW_RENDER_SCALE,
      y: (hit.y - drag.planePoint.y) / MKW_RENDER_SCALE,
      z: (hit.z - drag.planePoint.z) / MKW_RENDER_SCALE,
    };
    const currentU = drag.plane === 'xy' || drag.plane === 'xz' ? local.x : local.y;
    const currentV = drag.plane === 'xy' ? local.y : local.z;
    const factorU = Math.max(0.05, Math.min(20, Math.abs(currentU) / Math.max(0.1, Math.abs(drag.startU))));
    const factorV = Math.max(0.05, Math.min(20, Math.abs(currentV) / Math.max(0.1, Math.abs(drag.startV))));
    const scale =
      drag.plane === 'xy'
        ? { x: drag.scale.x * factorU, y: drag.scale.y * factorV, z: drag.scale.z }
        : drag.plane === 'xz'
          ? { x: drag.scale.x * factorU, y: drag.scale.y, z: drag.scale.z * factorV }
          : { x: drag.scale.x, y: drag.scale.y * factorU, z: drag.scale.z * factorV };
    setDragPreview({ id: selection.id, position: selection.position, rotation: selection.rotation, scale });
    if (target.kind === 'kmp' && target.entity) {
      syncRenderedGobjTransform(target.entity, selection.position, selection.rotation, scale);
      scheduleInteractionCommit({ kind: 'scaleEntity', entity: target.entity, scale });
    } else {
      syncRenderedTransformSelection(selection, selection.position, selection.rotation, scale);
      scheduleInteractionCommit({ kind: 'scaleTransformSelection', selection, scale });
    }
    return;
  }
  const hit = intersectScreenWithPlane(clientX, clientY, canvas, viewer, drag.planePoint, drag.planeNormal);
  if (!hit) return;
  const worldDelta = (dot(subVec3(hit, drag.axisOrigin), drag.axisDirection) - drag.startAxisOffset) / MKW_RENDER_SCALE;
  if (toolRef.current === 'translate') {
    let position = addAxisDelta(drag.position, drag.axis, worldDelta);
    if (snapToFeatures) position = snapDraggedPositionToCollision(position);
    else if (snapRef.current !== null) position = snapChangedAxes(position, drag.position, snapRef.current);
    setDragPreview({ id: selection.id, position, rotation: selection.rotation, scale: selection.scale });
    if (target.kind === 'kmp' && target.entity) {
      syncRenderedGobjTransform(target.entity, position, selection.rotation, selection.scale);
      scheduleInteractionCommit({ kind: 'moveEntity', entity: target.entity, position });
    } else {
      syncRenderedTransformSelection(selection, position, selection.rotation, selection.scale);
      scheduleInteractionCommit({ kind: 'moveTransformSelection', selection, position });
    }
    return;
  }
  if (toolRef.current === 'scale' && drag.scale) {
    const factor = Math.max(0.05, 1 + worldDelta / 350);
    const scale = multiplyAxis(drag.scale, drag.axis, factor);
    setDragPreview({ id: selection.id, position: selection.position, rotation: selection.rotation, scale });
    if (target.kind === 'kmp' && target.entity) {
      syncRenderedGobjTransform(target.entity, selection.position, selection.rotation, scale);
      scheduleInteractionCommit({ kind: 'scaleEntity', entity: target.entity, scale });
    } else {
      syncRenderedTransformSelection(selection, selection.position, selection.rotation, scale);
      scheduleInteractionCommit({ kind: 'scaleTransformSelection', selection, scale });
    }
  }
}

function snapDraggedPositionToCollision(position: Vec3): Vec3 {
  const kcl = trackRef.current?.kcl;
  if (!kcl) return position;
  const hit = nearestSurface(kcl, position);
  if (!hit) return position;
  return snapPointToTriangleFeature(hit.position, hit.triangle).position;
}

  function handleCheckpointEndpointPointerMove(clientX: number, clientY: number, drag: CheckpointDragState, snapToFeatures = false) {
    const entity = trackRef.current?.kmp?.entities.find((candidate) => candidate.id === drag.id);
    if (!entity?.checkpoint) return;
    const current = entity.checkpoint[drag.side];
    const next = placeFromScreen(clientX, clientY, current.y, snapToFeatures);
    if (next) scheduleInteractionCommit({ kind: 'moveCheckpointEndpoint', entity, side: drag.side, position: next });
  }

  function handleCameraViewPointPointerMove(clientX: number, clientY: number, drag: CameraViewPointDragState, snapToFeatures = false) {
    const entity = trackRef.current?.kmp?.entities.find((candidate) => candidate.id === drag.id);
    if (!entity?.cameraView) return;
    const current = drag.which === 'start' ? entity.cameraView.start : entity.cameraView.end;
    const next = placeFromScreen(clientX, clientY, current.y, snapToFeatures);
    if (next) scheduleInteractionCommit({ kind: 'moveCameraViewPoint', entity, which: drag.which, position: next });
  }

  /** Whether a drag carries a material or texture, which lands on a surface rather than a point. */
  function isSurfaceDrag(event: DragEvent<HTMLElement>): boolean {
    const types = event.dataTransfer.types;
    return types.includes(MATERIAL_DRAG_TYPE) || types.includes(TEXTURE_DRAG_TYPE);
  }

  function handleDragOver(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    if (playtestSessionRef.current) return;
    const preview = event.dataTransfer.types.find(t => t.startsWith('application/mkw-preview-'));
    if (preview && canPlaceObject()) {
      event.dataTransfer.dropEffect = 'copy';
      showPlacement(Number(preview.slice('application/mkw-preview-'.length)), objectPlacement(event.clientX, event.clientY, isCollisionSnapModifier(event)));
      return;
    }
    if (!isSurfaceDrag(event)) return;
    event.dataTransfer.dropEffect = 'copy';
    surfaceHoverPointRef.current = { x: event.clientX, y: event.clientY };
    if (surfaceHoverFrameRef.current !== null) return;
    surfaceHoverFrameRef.current = requestAnimationFrame(() => {
      surfaceHoverFrameRef.current = null;
      const point = surfaceHoverPointRef.current;
      if (point) setHoveredSurface(pickSurfaceAtClient(point.x, point.y));
    });
  }

  function handleDragLeave(event: DragEvent<HTMLElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    showPlacement(null);
    clearSurfaceHover();
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    if (playtestSessionRef.current) return;
    showPlacement(null);
    const surfaceDrag = event.dataTransfer.getData(MATERIAL_DRAG_TYPE) || event.dataTransfer.getData(TEXTURE_DRAG_TYPE);
    if (surfaceDrag) {
      const kind = event.dataTransfer.getData(MATERIAL_DRAG_TYPE) ? 'material' : 'texture';
      const pick = pickSurfaceAtClient(event.clientX, event.clientY);
      clearSurfaceHover();
      if (pick) onDropOnSurface?.({ kind, payload: surfaceDrag, pick });
      return;
    }
    const rawObjectId = event.dataTransfer.getData('application/mkw-object-id');
    const rawKmpSection = event.dataTransfer.getData('application/mkw-point-section') as AppendableKmpSection | '';
    const rawLibraryAsset = event.dataTransfer.getData(LIBRARY_ASSET_DRAG_TYPE);
    if (!rawObjectId && !rawKmpSection && !rawLibraryAsset) return;
    const placement = rawObjectId || rawLibraryAsset ? objectPlacement(event.clientX, event.clientY, isCollisionSnapModifier(event))
      : placeFromScreenDetailed(event.clientX, event.clientY, 0, isCollisionSnapModifier(event));
    if (!placement) return;
    const { position, normal } = placement;
    if (rawKmpSection) {
      onAddKmpPoint?.(rawKmpSection, position);
      return;
    }
    if (rawLibraryAsset) {
      onPlaceLibraryAsset?.(rawLibraryAsset, position);
      return;
    }
    const objectId = Number(rawObjectId);
    if (Number.isFinite(objectId)) onAddObject?.(objectId, position, normal);
  }

  function handleCanvasContextMenu(event: MouseEvent<HTMLCanvasElement>) {
    event.preventDefault();
  }

  /** Gives the pointer lock back and stops feeding the camera. Safe to call when idle. */
  function releaseCameraLook(canvas: HTMLCanvasElement | null = canvasRef.current) {
    const drag = cameraLookDragRef.current;
    if (!drag) return;
    cameraLookDragRef.current = null;
    viewerRef.current?.inputManager.onGrabReleased();
    setViewportCameraLookActive(false);
    if (canvas && typeof document !== 'undefined' && document.pointerLockElement === canvas && document.exitPointerLock) {
      document.exitPointerLock();
    }
  }

  function completeMarqueeSelection(canvas: HTMLCanvasElement | null) {
    const marquee = marqueeSelectionRef.current;
    marqueeSelectionRef.current = null;
    setMarqueeSelection(null);
    if (!canvas || !marquee) return;
    // A Ctrl+click that never became a rectangle is an additive click.
    if (Math.abs(marquee.currentX - marquee.startX) < 4 && Math.abs(marquee.currentY - marquee.startY) < 4) {
      selectAtClient(marquee.startX, marquee.startY, { altKey: false, shiftKey: false, ctrlKey: true, metaKey: false }, canvas);
      return;
    }
    const scene = sceneRef.current as SceneGfx & {
      pickEditorPointsInRect?: (normalizedX0: number, normalizedY0: number, normalizedX1: number, normalizedY1: number) => string[];
    } | null;
    // Markers first; a rectangle with no marker in it selects the track meshes inside it.
    const selectedIds = pickScenePointsInRect(scene, marquee, canvas).filter((id) => isEntityPickable(id));
    if (selectedIds.length > 0 || marquee.additive) {
      if (selectedIds.length > 0 && meshSelectionsRef.current.length > 0 && !marquee.additive) applyMeshSelection([], true);
      onSelectMany?.(selectedIds, { additive: marquee.additive });
      if (selectedIds.length > 0) return;
    }
    if (!marquee.additive && (selectedIdRef.current || selectedIdsRef.current.length > 0)) onSelect(null);
    selectMeshesInMarquee(marquee, canvas);
  }

  /** Model mode marquee: every mesh whose centre falls inside the rectangle. */
  function selectMeshesInMarquee(marquee: MarqueeSelectionState, canvas: HTMLCanvasElement) {
    const scene = getMeshScene();
    if (!scene?.pickEditorMeshesInRect) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const picks = scene.pickEditorMeshesInRect(
      clamp01((marquee.startX - rect.left) / rect.width),
      clamp01((marquee.startY - rect.top) / rect.height),
      clamp01((marquee.currentX - rect.left) / rect.width),
      clamp01((marquee.currentY - rect.top) / rect.height),
      meshGranularityRef.current,
    );
    const entries: MeshSelectionEntry[] = [];
    const placedIds = new Set<string>();
    for (const pick of picks) {
      if (pick.placedInstanceId) {
        const id = placedMeshIdForInstance(pick.placedInstanceId);
        if (id) placedIds.add(id);
        continue;
      }
      const entry = makeMeshEntryFromTarget(toMeshTarget(pick, meshGranularityRef.current), describeMeshPick(pick));
      if (entry && !entries.some((candidate) => candidate.key === entry.key)) entries.push(entry);
    }
    const next = marquee.additive
      ? [...meshSelectionsRef.current, ...entries.filter((entry) => !meshSelectionsRef.current.some((candidate) => candidate.key === entry.key))]
      : entries;
    applyMeshSelection(next, true, marquee.additive, [...placedIds]);
  }

  function pickEntityFromPick(pick: SceneOverlayPick | null): KmpEntity | null {
    if (!pick || !isEntityPickable(pick.id)) return null;
    const kmp = trackRef.current?.kmp ?? null;
    return getVisibleEntitiesForRouteFilter(kmp?.entities ?? [], routeVisibilityRef.current, kmp)
      .find((entity) => entity.id === pick.id) ?? null;
  }

  function toEntityTransformSelection(entity: KmpEntity): ViewportTransformSelection {
    return {
      id: entity.id,
      label: getEntityLabel(entity),
      position: entity.position,
      rotation: entity.rotation,
      scale: entity.scale,
    };
  }

  function pickTransformSelectionFromPick(pick: SceneOverlayPick | null): TransformSelectionTarget | null {
    if (!pick) return null;
    const meshTarget = findMeshTransformSelection(pick.id);
    if (meshTarget) return meshTarget;
    if (transformSelectionRef.current && pick.id === transformSelectionRef.current.id) {
      return { kind: 'external', selection: transformSelectionRef.current };
    }
    const external = transformSelectionsRef.current.find((candidate) => candidate.id === pick.id);
    if (external) return { kind: 'external', selection: external };
    const entity = pickEntityFromPick(pick);
    if (!entity) return null;
    return { kind: 'kmp', entity, selection: toEntityTransformSelection(entity) };
  }

  function findTransformSelectionById(id: string): TransformSelectionTarget | null {
    const meshTarget = findMeshTransformSelection(id);
    if (meshTarget) return meshTarget;
    if (transformSelectionRef.current?.id === id) return { kind: 'external', selection: transformSelectionRef.current };
    const external = transformSelectionsRef.current.find((candidate) => candidate.id === id);
    if (external) return { kind: 'external', selection: external };
    const kmp = trackRef.current?.kmp ?? null;
    const entity = getVisibleEntitiesForRouteFilter(kmp?.entities ?? [], routeVisibilityRef.current, kmp)
      .find((candidate) => candidate.id === id);
    if (!entity) return null;
    return { kind: 'kmp', entity, selection: toEntityTransformSelection(entity) };
  }

  function syncRenderedGobjTransforms(nextTrack: TrackDocument | null) {
    if (!nextTrack?.kmp || !sceneRef.current) return;
    for (const entity of nextTrack.kmp.entities) syncRenderedGobjTransform(entity, entity.position, entity.rotation, entity.scale);
  }

  function syncRenderedGobjTransform(entity: KmpEntity, position: Vec3, rotation?: Vec3, scale?: Vec3) {
    if (entity.section !== 'GOBJ' || !rotation || !scale) return;
    const scene = sceneRef.current as SceneGfx & {
      updateEditorGobjTransform?: (index: number, translation: Vec3, rotation: Vec3, scale: Vec3) => boolean;
    } | null;
    scene?.updateEditorGobjTransform?.(entity.index, position, rotation, scale);
  }

  function syncRenderedTransformSelection(selection: ViewportTransformSelection, position: Vec3, rotation?: Vec3, scale?: Vec3) {
    const scene = sceneRef.current as SceneGfx & EditorMeshRendererScene | null;
    const target = selection.rendererTarget;
    if (target?.kind === 'placed') {
      const pose = meshTransformFromGizmoPose(target.baseCenter, position, rotation, scale);
      const instance = importedMeshInstancesRef.current.get(target.id);
      if (instance) scene?.updateEditorModelInstance?.(instance.instanceId, importedMeshMatrix(pose));
      else {
        const meshes = importedMeshesRef.current ?? [];
        const source = meshes.find((mesh) => mesh.id === target.id)?.sourceShape;
        if (!source) return;
        const key = meshTargetKey(source);
        const copies = meshes.filter((mesh) => mesh.visible && mesh.sourceShape && meshTargetKey(mesh.sourceShape) === key);
        scene?.setEditorMeshCopies?.(source, copies.map((mesh) => ({ kind: 'trs' as const, ...(mesh.id === target.id ? pose : mesh.transform) })));
      }
      return;
    }
    syncBrresViewportTransformSelectionPreview(scene, selection, position, rotation, scale);
  }

  //#region Model mode: mesh picking / transforming

  function getMeshScene(): (SceneGfx & EditorMeshRendererScene) | null {
    return sceneRef.current as (SceneGfx & EditorMeshRendererScene) | null;
  }

  function pickMeshAtClient(clientX: number, clientY: number): EditorMeshPickPayload | null {
    const canvas = canvasRef.current;
    const scene = getMeshScene();
    if (!canvas || !scene?.pickEditorMesh) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const pick = scene.pickEditorMesh((clientX - rect.left) / rect.width, (clientY - rect.top) / rect.height, meshGranularityRef.current);
    return pick?.placedInstanceId ? null : pick;
  }

  function getMeshBounds(target: EditorMeshTarget): EditorMeshBoundsPayload | null {
    return getMeshScene()?.getEditorMeshComponentBounds?.(target) ?? null;
  }

  function makeMeshEntryFromTarget(target: EditorMeshTarget, label: string, transform?: MeshTransform): MeshSelectionEntry | null {
    const bounds = getMeshBounds(target);
    if (!bounds) return null;
    const current = transform ?? createIdentityMeshTransform();
    // `getEditorMeshComponentBounds` reports the *current* box, so back out the live offset.
    const baseCenter = {
      x: bounds.center.x - current.translation.x,
      y: bounds.center.y - current.translation.y,
      z: bounds.center.z - current.translation.z,
    };
    return makeMeshSelectionEntry(target, label, baseCenter, current);
  }

  function applyMeshSelection(next: MeshSelectionEntry[], notify: boolean, additive = false, placedIds?: string[]) {
    setMeshSelections(next);
    meshSelectionsRef.current = next;
    updateMeshHighlight();
    if (notify) {
      onSelectMeshRef.current?.(next.length > 0 ? next[next.length - 1].target : null, {
        additive,
        targets: next.map((entry) => entry.target),
        placedIds,
      });
    }
  }

  function updateMeshHighlight() {
    const scene = getMeshScene();
    if (!scene?.setEditorMeshHighlight) return;
    if (gameViewRef.current) {
      scene.setEditorMeshHighlight([]);
      return;
    }
    const targets: Array<{ target: EditorMeshTarget; selected: boolean }> = meshSelectionsRef.current.map((entry) => ({
      target: entry.target,
      selected: true,
    }));
    const hovered = hoveredMeshRef.current;
    if (hovered && !meshSelectionsRef.current.some((entry) => entry.key === hovered.key))
      targets.push({ target: hovered.target, selected: false });
    scene.setEditorMeshHighlight(targets);
  }

  //#region Surface picking (`surfacePicking` prop)

  function getSurfaceScene() {
    return sceneRef.current as (SceneGfx & SurfaceRendererScene) | null;
  }

  function placedMeshIdForInstance(instanceId: string): string | undefined {
    for (const [meshId, entry] of importedMeshInstancesRef.current) if (entry.instanceId === instanceId) return meshId;
    return undefined;
  }

  function pickSurfaceAtClient(clientX: number, clientY: number): SurfacePick | null {
    const canvas = canvasRef.current;
    const scene = getSurfaceScene() as (SceneGfx & {
      pickEditorSurface?: (normalizedX: number, normalizedY: number, options?: { includeSkybox?: boolean; skipObject?: (objectIndex: number) => boolean }) => RendererSurfacePick | null;
    }) | null;
    if (!canvas || !scene?.pickEditorSurface) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const raw = scene.pickEditorSurface((clientX - rect.left) / rect.width, (clientY - rect.top) / rect.height, {
      includeSkybox: surfacePickingRef.current?.includeSkybox ?? false,
      // Objects that are hidden (layer, Outliner eye, game view) are looked through.
      skipObject: (index: number) => !isObjectPickable(index),
    });
    return raw ? toSurfacePick(raw, trackRef.current, placedMeshIdForInstance) : null;
  }

  /** Sends the mode's highlight plus the hovered surface to the renderer. */
  function pushSurfaceHighlight() {
    const scene = getSurfaceScene();
    if (!scene?.setEditorSurfaceHighlight) return;
    const options = surfacePickingRef.current;
    if (!options || gameViewRef.current) {
      scene.setEditorSurfaceHighlight([]);
      return;
    }
    const hovered = options.hoverHighlight === false ? null : hoveredSurfaceRef.current;
    scene.setEditorSurfaceHighlight(toRendererHighlightRequests(options.highlight, hovered));
  }

  function setHoveredSurface(next: SurfacePick | null) {
    if (sameSurface(next, hoveredSurfaceRef.current)) {
      hoveredSurfaceRef.current = next;
      return;
    }
    hoveredSurfaceRef.current = next;
    surfacePickingRef.current?.onHover?.(next);
    pushSurfaceHighlight();
  }

  /**
   * Hovering an object model or a track mesh: at most once per frame, since it is a CPU ray test.
   * Markers and gizmo handles are hovered straight away in `updateHoveredEntity`.
   */
  function scheduleSurfaceHover(clientX: number, clientY: number) {
    surfaceHoverPointRef.current = { x: clientX, y: clientY };
    if (surfaceHoverFrameRef.current !== null) return;
    surfaceHoverFrameRef.current = requestAnimationFrame(() => {
      surfaceHoverFrameRef.current = null;
      const point = surfaceHoverPointRef.current;
      if (!point || pointerGestureRef.current) return;
      const hit = pickWorldAtClient(point.x, point.y);
      const nextHoveredId = hit.kind === 'object' ? hit.entity.id : null;
      if (nextHoveredId !== hoveredIdRef.current) setHoveredId(nextHoveredId);
      setHoveredMeshTarget(hit.kind === 'mesh' ? hit.target : null);
      const options = surfacePickingRef.current;
      if (options && (options.onHover || options.hoverHighlight !== false)) {
        setHoveredSurface(hit.kind === 'object' || hit.kind === 'surface' ? hit.surface : hit.kind === 'mesh' ? hit.surface : null);
      }
    });
  }

  function clearSurfaceHover() {
    surfaceHoverPointRef.current = null;
    if (surfaceHoverFrameRef.current !== null) {
      cancelAnimationFrame(surfaceHoverFrameRef.current);
      surfaceHoverFrameRef.current = null;
    }
    if (hoveredSurfaceRef.current !== null) setHoveredSurface(null);
    setHoveredMeshTarget(null);
  }

  /** Whether a KMP entity may be drawn and picked: its layer is on and the Outliner eye is open. */
  function isEntityPickable(id: string): boolean {
    if (gameViewRef.current || !showKmpEditorOverlayRef.current) return false;
    return !hiddenEntityIdsRef.current?.has(id);
  }

  function isObjectPickable(index: number): boolean {
    return routeVisibilityRef.current.GOBJ !== false && isEntityPickable(`GOBJ-${index}`);
  }

  /** The GOBJ entity whose model a surface pick hit, when that object can be picked. */
  function objectEntityForSurface(surface: SurfacePick | null): KmpEntity | null {
    if (!surface?.objectEntityId || !isEntityPickable(surface.objectEntityId)) return null;
    return trackRef.current?.kmp?.entities.find((entity) => entity.id === surface.objectEntityId) ?? null;
  }

  /**
   * Whatever geometry is under the cursor, nearest first: an object's model, a piece of the track
   * (or a placed model) the mesh picker can select, another surface (skybox), or nothing.
   */
  function pickWorldAtClient(clientX: number, clientY: number): WorldHit {
    const surface = pickSurfaceAtClient(clientX, clientY);
    const object = objectEntityForSurface(surface);
    if (object && surface) return { kind: 'object', entity: object, surface };
    const meshSurface = surface && surface.kind !== 'object' ? surface : null;
    if (meshSurface?.kind === 'placed') return { kind: 'surface', surface: meshSurface };
    const pick = pickMeshAtClient(clientX, clientY);
    if (pick) return { kind: 'mesh', pick, target: toMeshTarget(pick, meshGranularityRef.current), surface: meshSurface };
    if (meshSurface) return { kind: 'surface', surface: meshSurface };
    return { kind: 'none' };
  }

  //#endregion

  function selectMeshFromClient(clientX: number, clientY: number, additive: boolean): boolean {
    const pick = pickMeshAtClient(clientX, clientY);
    if (!pick) {
      if (!additive) applyMeshSelection([], true, additive);
      return false;
    }
    return selectMeshFromPick(pick, additive);
  }

  function selectMeshFromPick(pick: EditorMeshPickPayload, additive: boolean): boolean {
    const target = toMeshTarget(pick, meshGranularityRef.current);
    const entry = makeMeshEntryFromTarget(target, describeMeshPick(pick));
    if (!entry) return false;
    applyMeshSelection(applyMeshSelectionClick(meshSelectionsRef.current, entry, additive), true, additive);
    return true;
  }

  function setHoveredMeshTarget(target: EditorMeshTarget | null) {
    const key = target ? meshTargetKey(target) : null;
    if (key === (hoveredMeshRef.current?.key ?? null)) return;
    hoveredMeshRef.current = target && key ? { key, target } : null;
    setHoveredMeshKey(key);
    updateMeshHighlight();
  }

  function changeMeshGranularity(next: MeshSelectionGranularity) {
    if (next === meshGranularityRef.current) return;
    meshGranularityRef.current = next;
    if (meshGranularity === undefined) setInternalMeshGranularity(next);
    onChangeMeshGranularityRef.current?.(next);
    const retargeted = meshSelectionsRef.current
      .map((entry) => makeMeshEntryFromTarget(retargetMeshGranularity(entry.target, next), entry.label, entry.transform))
      .filter((entry): entry is MeshSelectionEntry => entry !== null);
    // De-duplicate: widening can collapse several components onto one shape.
    const unique: MeshSelectionEntry[] = [];
    for (const entry of retargeted) if (!unique.some((candidate) => candidate.key === entry.key)) unique.push(entry);
    applyMeshSelection(unique, true);
  }

  /** Frames the free camera on the current mesh selection. */
  function frameMeshSelection(): boolean {
    return frameTargets({ meshes: meshSelectionsRef.current.map((entry) => entry.target) });
  }

  /**
   * Adds an object BRRES to the scene as course geometry. `matrix` is optional; when it is
   * omitted the model is placed at `position` (game units) with `scale` applied.
   */
  function addImportedMeshInstance(
    brres: ArrayBuffer | Uint8Array,
    modelName: string | null,
    placement: { position?: Vec3; rotation?: Vec3; scale?: Vec3 } = {},
  ): string | null {
    const viewer = viewerRef.current;
    const scene = getMeshScene();
    if (!viewer || !scene?.addEditorModelInstance) return null;
    const bytes = brres instanceof Uint8Array ? brres : new Uint8Array(brres);
    const slice = new ArrayBufferSlice(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const matrix = mat4.create();
    const position = placement.position ?? { x: 0, y: 0, z: 0 };
    const rotation = placement.rotation ?? { x: 0, y: 0, z: 0 };
    const scale = placement.scale ?? { x: 1, y: 1, z: 1 };
    const deg = Math.PI / 180;
    mat4.fromTranslation(matrix, [position.x * MKW_RENDER_SCALE, position.y * MKW_RENDER_SCALE, position.z * MKW_RENDER_SCALE]);
    mat4.rotateY(matrix, matrix, rotation.y * deg);
    mat4.rotateX(matrix, matrix, rotation.x * deg);
    mat4.rotateZ(matrix, matrix, rotation.z * deg);
    mat4.scale(matrix, matrix, [scale.x * MKW_RENDER_SCALE, scale.y * MKW_RENDER_SCALE, scale.z * MKW_RENDER_SCALE]);
    return scene.addEditorModelInstance(viewer.gfxDevice, slice, modelName, matrix);
  }

  /** Scene-space placement matrix for an imported mesh, in the renderer's units. */
  function importedMeshMatrix(transform: MeshTransform): mat4 {
    const matrix = mat4.create();
    const deg = Math.PI / 180;
    mat4.fromTranslation(matrix, [
      transform.translation.x * MKW_RENDER_SCALE,
      transform.translation.y * MKW_RENDER_SCALE,
      transform.translation.z * MKW_RENDER_SCALE,
    ]);
    mat4.rotateY(matrix, matrix, transform.rotation.y * deg);
    mat4.rotateX(matrix, matrix, transform.rotation.x * deg);
    mat4.rotateZ(matrix, matrix, transform.rotation.z * deg);
    mat4.scale(matrix, matrix, [
      transform.scale.x * MKW_RENDER_SCALE,
      transform.scale.y * MKW_RENDER_SCALE,
      transform.scale.z * MKW_RENDER_SCALE,
    ]);
    return matrix;
  }

  /** Fallback label for a target that came from the outliner rather than from a pick. */
  function describeMeshTarget(target: EditorMeshTarget): string {
    const listed = getMeshScene()?.listEditorMeshes?.() ?? [];
    const match = listed.find(
      (entry: { drawOpIndex?: number; shapeName?: string; nodeName?: string }) => entry.drawOpIndex === target.drawOpIndex,
    );
    if (target.granularity === 'node') return match?.nodeName || `Bone ${target.nodeId}`;
    return match?.shapeName || `Mesh ${target.drawOpIndex + 1}`;
  }

  function removeImportedMeshInstance(id: string): boolean {
    const viewer = viewerRef.current;
    const scene = getMeshScene();
    if (!viewer || !scene?.removeEditorModelInstance) return false;
    return scene.removeEditorModelInstance(viewer.gfxDevice, id);
  }

  function applyMeshTransform(key: string, transform: MeshTransform) {
    const next = updateMeshSelectionTransform(meshSelectionsRef.current, key, transform);
    setMeshSelections(next);
    meshSelectionsRef.current = next;
  }

  function getMeshTransformSelections(): ViewportTransformSelection[] {
    return meshSelectionsRef.current.map((entry) =>
      toMeshViewportTransformSelection(entry.target, entry.baseCenter, entry.transform, entry.label, meshSelectionGizmoId(entry)),
    );
  }

  function findMeshTransformSelection(id: string): TransformSelectionTarget | null {
    if (!id.startsWith('editor-mesh::')) return null;
    const key = meshSelectionKeyFromGizmoId(id);
    const entry = meshSelectionsRef.current.find((candidate) => candidate.key === key);
    if (!entry) return null;
    return {
      kind: 'external',
      selection: toMeshViewportTransformSelection(entry.target, entry.baseCenter, entry.transform, entry.label, id),
    };
  }

  //#endregion

  //#region Playtest

  /**
   * Runs the session's runtime for this animation frame and points the camera at the kart.
   * Returns true while a session is active, so the caller can skip the CAME preview clock.
   */
  function stepPlaytest(timeMs: number): boolean {
    const viewer = viewerRef.current;
    const session = playtestSessionRef.current;
    const state = playtestStateRef.current;
    if (!viewer) return false;
    if (!session) {
      if (state.active) endPlaytest(viewer);
      return false;
    }

    if (!state.active) beginPlaytest(viewer, session);
    else if (state.resetKey !== session.resetKey) {
      // A restart: drop the accumulated time and snap the camera back behind the start line.
      state.resetKey = session.resetKey;
      state.accumulatorMs = 0;
      state.lastTimeMs = null;
      if (state.controller) state.controller.chase.initialized = false;
      state.animator?.reset();
    }

    const runtime = session.runtime;
    if (runtime.disposed) {
      session.onError(new Error('The playtest physics runtime stopped unexpectedly.'));
      return true;
    }

    const elapsedMs = state.lastTimeMs === null ? 0 : timeMs - state.lastTimeMs;
    state.lastTimeMs = timeMs;
    const plan = session.clock.plan(state.accumulatorMs, elapsedMs);
    state.accumulatorMs = plan.carryMs;

    try {
      // sample quick gamepad taps even between physics steps at reduced speed.
      if (plan.steps || !session.clock.paused) {
        const input = session.getInput();
        if (plan.steps) runtime.setInput(input);
      }
      const animator = state.animator;
      const scene = getPlaytestScene();
      for (let i = 0; i < plan.steps; i++) {
        runtime.step();
        runtime.readKartState(state.kart);
        runtime.readRaceState(state.race);
        const visual = runtime.readKartVisualState(state.visual);
        if (session.conditionalObjects) scene?.updatePlaytestConditions?.(runtime.objectActive);
        scene?.stepPlaytestMotion?.(state.race.frame, state.kart, session.vehicle, visual.scale.x, runtime.probeFloor, runtime.collectItemBox);
        if (animator)
          animator.tick(visual, state.kart, state.race.stage);
      }
      if (!plan.steps) {
        runtime.readKartState(state.kart);
        runtime.readRaceState(state.race);
        if (session.conditionalObjects) scene?.updatePlaytestConditions?.(runtime.objectActive);
        scene?.stepPlaytestMotion?.(state.race.frame, state.kart, session.vehicle, state.visual.scale.x, runtime.probeFloor);
      }
      const controller = state.controller;
      if (controller) {
        controller.aspect = getViewerAspect(viewer);
        const runtimeCamera = runtime.readCameraState(state.camera);
        if (runtimeCamera) controller.applyRuntimeCamera(runtimeCamera);
        else controller.followKart(state.kart, plan.steps);
      }
    } catch (error) {
      session.onError(error);
      return true;
    }

    session.onFrame(state.kart, state.race);
    getPlaytestScene()?.setPlaytestKart?.({ raceFrame: state.race.frame, position: state.kart.position, rotation: state.kart.rotation, pose: state.animator?.pose ?? null, readObjectPose: runtime.readObjectPose, inventory: state.kart });
    return true;
  }

  function getPlaytestScene(): (SceneGfx & PlaytestRendererScene) | null {
    return sceneRef.current as (SceneGfx & PlaytestRendererScene) | null;
  }

  function beginPlaytest(viewer: Viewer, session: PlaytestViewportSession): void {
    const state = playtestStateRef.current;
    if (state.active) return;
    endCameraPreview(viewer, true);
    endPointerGesture('teardown');
    draggingEntityRef.current = null;
    pendingEntityDragRef.current = null;
    setViewportCameraLookActive(false);
    state.active = true;
    state.accumulatorMs = 0;
    state.lastTimeMs = null;
    state.resetKey = session.resetKey;
    state.savedCameraMatrix = mat4.clone(viewer.camera.worldMatrix);
    state.savedFovY = viewer.camera.fovY;
    state.previousController = viewer.cameraController;
    const controller = new PlaytestCameraController();
    controller.aspect = getViewerAspect(viewer);
    state.controller = controller;
    viewer.setCameraController(controller);

    // The animated driver + vehicle; without it the scene falls back to the static preview dummy.
    state.animator = null;
    const kartModel = session.kartModel;
    const durations = kartModel ? getPlaytestScene()?.setPlaytestKartModel?.(kartModel.archive) ?? null : null;
    if (kartModel && durations) {
      const animator = new PlaytestKartAnimator({ display: kartModel.display, vehicle: kartModel.vehicle });
      animator.setClipDurations(durations);
      state.animator = animator;
    }
  }

  /** Puts the kart away, restores the free camera and brings the editor overlays back. */
  function endPlaytest(viewer: Viewer | null): void {
    const state = playtestStateRef.current;
    if (!state.active) return;
    state.active = false;
    state.controller = null;
    state.lastTimeMs = null;
    state.accumulatorMs = 0;
    state.animator = null;
    getPlaytestScene()?.setPlaytestKart?.(null);
    getPlaytestScene()?.setPlaytestKartModel?.(null);
    if (viewer) {
      const previous = state.previousController;
      viewer.setCameraController(previous ?? new FPSCameraController());
      if (state.savedCameraMatrix) {
        mat4.copy(viewer.camera.worldMatrix, state.savedCameraMatrix);
        if (state.savedFovY !== null) viewer.camera.setPerspective(state.savedFovY, getViewerAspect(viewer), 4, 500000);
        viewer.camera.worldMatrixUpdated();
        viewer.cameraController?.cameraUpdateForced();
      }
    }
    state.previousController = null;
    state.savedCameraMatrix = null;
    state.savedFovY = null;
    syncSceneOverlay(trackRef.current, selectedIdRef.current);
  }

  //#endregion

  //#region Camera preview playback

  function getCameraPreviewDef(request: CameraPreviewRequest | null): CameraPreviewDef | null {
    if (!request) return null;
    return findCameraPreviewDef(cameraPreviewDefsRef.current, request.cameraId);
  }

  function beginCameraPreview(viewer: Viewer): void {
    const state = cameraPreviewStateRef.current;
    if (state.active) return;
    state.active = true;
    state.frames = 0;
    state.lastTimeMs = null;
    state.savedCameraMatrix = mat4.clone(viewer.camera.worldMatrix);
    state.savedFovY = viewer.camera.fovY;
    previousCameraControllerRef.current = viewer.cameraController;
    viewer.setCameraController(new PreviewCameraController());
    setViewportCameraLookActive(false);
  }

  function endCameraPreview(viewer: Viewer | null, restore: boolean): void {
    const state = cameraPreviewStateRef.current;
    if (!state.active) return;
    state.active = false;
    state.sequence = null;
    state.lastTimeMs = null;
    setCameraPreviewLabel(null);
    if (!viewer) return;
    const previous = previousCameraControllerRef.current;
    previousCameraControllerRef.current = null;
    if (previous) viewer.setCameraController(previous);
    else viewer.setCameraController(new FPSCameraController());
    if (restore && state.savedCameraMatrix) {
      mat4.copy(viewer.camera.worldMatrix, state.savedCameraMatrix);
      if (state.savedFovY !== null) viewer.camera.setPerspective(state.savedFovY, getViewerAspect(viewer), 4, 500000);
      viewer.camera.worldMatrixUpdated();
      viewer.cameraController?.cameraUpdateForced();
    }
    state.savedCameraMatrix = null;
    state.savedFovY = null;
  }

  function stepCameraPreview(timeMs: number): void {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const request = cameraPreviewRef.current;
    const state = cameraPreviewStateRef.current;
    if (!request) {
      endCameraPreview(viewer, true);
      return;
    }
    const startDef = getCameraPreviewDef(request);
    if (!startDef) {
      endCameraPreview(viewer, true);
      return;
    }
    if (!state.active || state.startIndex !== startDef.index) {
      if (state.active && state.startIndex !== startDef.index) {
        state.frames = 0;
        state.lastTimeMs = null;
      }
      state.startIndex = startDef.index;
      state.seek = request.seek;
      beginCameraPreview(viewer);
      state.sequence = request.sequence ? buildOpeningCameraChain(cameraPreviewDefsRef.current, startDef.index) : null;
    }

    // A bumped `seek` restarts the clock at `request.time` without leaving preview mode.
    if (request.seek !== state.seek) {
      state.seek = request.seek;
      state.frames = Math.max(0, request.time);
      state.lastTimeMs = null;
    }

    if (request.playing) {
      const delta = state.lastTimeMs === null ? 0 : timeMs - state.lastTimeMs;
      state.lastTimeMs = timeMs;
      state.frames = advancePreviewFrames(state.frames, delta);
    } else {
      state.lastTimeMs = null;
      state.frames = Math.max(0, request.time);
    }

    let def = startDef;
    let localFrames = state.frames;
    if (state.sequence && state.sequence.length > 0) {
      const sample = sampleOpeningSequence(state.sequence, state.frames);
      if (!sample) {
        onCameraPreviewEndRef.current?.();
        endCameraPreview(viewer, true);
        return;
      }
      def = cameraPreviewDefsRef.current.find((candidate) => candidate.index === sample.cameraIndex) ?? startDef;
      localFrames = sample.localFrame;
    } else if (def.time > 0 && state.frames > def.time && request.playing) {
      onCameraPreviewEndRef.current?.();
      endCameraPreview(viewer, true);
      return;
    }

    const pose = sampleCameraPose(def, localFrames);
    computePreviewCameraMatrix(cameraPreviewMatrixRef.current, pose, MKW_RENDER_SCALE);
    mat4.copy(viewer.camera.worldMatrix, cameraPreviewMatrixRef.current);
    viewer.camera.setPerspective(toCameraFovY(pose.fovDegrees), getViewerAspect(viewer), 4, 500000);
    viewer.camera.worldMatrixUpdated();
    viewer.cameraController?.cameraUpdateForced();
    const label = `Camera ${def.index} - ${Math.round(localFrames)}f`;
    if (label !== cameraPreviewLabelRef.current) {
      cameraPreviewLabelRef.current = label;
      setCameraPreviewLabel(label);
    }
    onCameraPreviewProgressRef.current?.({
      frames: state.frames,
      cameraIndex: def.index,
      localFrames,
      totalFrames: state.sequence ? getOpeningSequenceDuration(state.sequence) : Math.max(0, startDef.time),
    });
  }

  /** Chains through the opening cameras starting at the CAME header's intro camera. */
  function playOpeningSequence(): boolean {
    const kmp = trackRef.current?.kmp;
    if (!kmp) return false;
    const overlay = buildCameraOverlay(kmp);
    if (overlay.openingChain.length === 0) return false;
    const first = overlay.openingChain[0];
    const state = cameraPreviewStateRef.current;
    state.frames = 0;
    state.lastTimeMs = null;
    cameraPreviewRef.current = { cameraId: `CAME-${first.cameraIndex}`, playing: true, time: 0, sequence: true };
    return true;
  }

  /**
   * The free camera's world matrix. While a preview is playing the live matrix belongs to the
   * CAME pose, so the saved pre-preview matrix is used instead: the "from viewport" buttons
   * always mean the camera the user was flying.
   */
  function getFreeCameraMatrix(): mat4 | null {
    const viewer = viewerRef.current;
    if (!viewer) return null;
    const state = cameraPreviewStateRef.current;
    return state.active && state.savedCameraMatrix ? state.savedCameraMatrix : viewer.camera.worldMatrix;
  }

  function getFreeCameraController(viewer: Viewer): FPSCameraController {
    syncNavigationController(viewer);
    if (viewer.cameraController instanceof FPSCameraController) return viewer.cameraController;
    const controller = new FPSCameraController();
    viewer.setCameraController(controller);
    return controller;
  }

  const cameraViewportApi: CameraViewportApi = {
    getFreeCameraPose() {
      const world = getFreeCameraMatrix();
      if (!world) return null;
      const position = { x: world[12] / MKW_RENDER_SCALE, y: world[13] / MKW_RENDER_SCALE, z: world[14] / MKW_RENDER_SCALE };
      // gl-matrix `targetTo` puts `eye - target` in the third column, so forward is its negation.
      const forward = { x: -world[8], y: -world[9], z: -world[10] };
      const length = Math.hypot(forward.x, forward.y, forward.z) || 1;
      const unit = { x: forward.x / length, y: forward.y / length, z: forward.z / length };
      const reach = 2000;
      return {
        position,
        target: { x: position.x + unit.x * reach, y: position.y + unit.y * reach, z: position.z + unit.z * reach },
        rotation: eulerFromLookDirection(unit),
        fovDegrees: viewerRef.current!.camera.fovY * 180 / Math.PI,
      };
    },
    lookFrom(position, target) {
      const viewer = viewerRef.current;
      if (!viewer) return false;
      const controller = getFreeCameraController(viewer);
      applyFPSCameraFrame(controller, {
        eye: vec3.fromValues(position.x * MKW_RENDER_SCALE, position.y * MKW_RENDER_SCALE, position.z * MKW_RENDER_SCALE),
        target: vec3.fromValues(target.x * MKW_RENDER_SCALE, target.y * MKW_RENDER_SCALE, target.z * MKW_RENDER_SCALE),
      });
      controller.update(viewer.inputManager, 0);
      viewer.camera.worldMatrixUpdated();
      return true;
    },
    frameCamera(position, target) {
      const viewer = viewerRef.current;
      const box = boxAround([position, target]);
      return viewer && box ? frameBox(viewer, box) : false;
    },
    pickCenterPoint() {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      return placeFromScreen(rect.left + rect.width / 2, rect.top + rect.height / 2);
    },
  };
  if (cameraViewportApiRef) cameraViewportApiRef.current = cameraViewportApi;
  useEffect(() => {
    if (!cameraViewportApiRef) return;
    return () => {
      cameraViewportApiRef.current = null;
    };
  }, [cameraViewportApiRef]);

  //#endregion

  /** The overlay the scene should be drawing right now. Shared by the renderer and the dev hook. */
  function currentSceneOverlayData(nextTrack: TrackDocument | null, nextSelectedId: string | null): SceneOverlayData {
    if (gameViewRef.current) return emptySceneOverlayData(toolRef.current);
    const cameraOverlay = routeVisibilityRef.current.CAME !== false
      ? buildCameraOverlay(nextTrack?.kmp ?? null, {
          hiddenIds: hiddenEntityIdsRef.current,
          labelFor: getEntityLabel,
          selectedIds: new Set([...(selectedIdsRef.current ?? []), ...(nextSelectedId ? [nextSelectedId] : [])]),
          hoveredId: hoveredIdRef.current,
        })
      : { cameraGizmos: [], cameraChainLinks: [] };
    return buildSceneOverlayData(
        nextTrack,
        nextSelectedId,
        selectedIdsRef.current,
        transformSelectionRef.current,
        transformSelectionsRef.current,
        showKmpEditorOverlayRef.current,
        fillBetweenPreviewPositions,
        previewTransform,
        hoveredIdRef.current,
        hoveredHandleRef.current,
        activeHandleRef.current,
        collisionVisibleRef.current,
        toolRef.current,
        routeVisibilityRef.current,
        sceneViewMode(viewModeRef.current, litModeRef.current),
        getViewerCameraPosition(viewerRef.current),
        routeInsertPreview,
        cameraOverlay.cameraGizmos,
        cameraOverlay.cameraChainLinks,
        getMeshTransformSelections(),
        {
          rrFeatures: rrFeaturesRef.current,
          pathGroupColors,
          showCheckpointQuads,
          pathLinkSection,
          pathLinkDrag: pathLinkDragRef.current,
          checkpointDraw: checkpointDrawRef.current,
          hiddenIds: hiddenEntityIdsRef.current,
        },
    );
  }

  // The dev hook is installed once per scene, so it has to reach the newest builder through a
  // ref; calling the one it captured would report the overlay as it looked on first render.
  currentSceneOverlayDataRef.current = currentSceneOverlayData;

  function syncSceneOverlay(nextTrack: TrackDocument | null, nextSelectedId: string | null) {
    const scene = sceneRef.current as SceneGfx & {
      setEditorOverlayData?: (data: SceneOverlayData) => void;
    } | null;
    overlayCameraPositionRef.current = getViewerCameraPosition(viewerRef.current);
    scene?.setEditorOverlayData?.(currentSceneOverlayDataRef.current!(nextTrack, nextSelectedId));
  }

  function updateHoveredEntity(clientX: number, clientY: number, canvas: HTMLCanvasElement) {
    const scene = sceneRef.current as SceneGfx & {
      pickEditorHandle?: (normalizedX: number, normalizedY: number) => SceneOverlayPick | null;
    } | null;
    const scenePick = pickSceneHandle(scene, clientX, clientY, canvas);
    setHoveredGizmoHandle(pickToGizmoHandle(scenePick));
    const hoveredTransformSelection = pickTransformSelectionFromPick(scenePick);
    const nextHoveredId = scenePick?.kind === 'point' && scenePick.id.startsWith('spline-')
      ? scenePick.id : hoveredTransformSelection?.selection.id ?? pickEntityFromPick(scenePick)?.id ?? null;
    if (scenePick) {
      // A marker or a gizmo handle is under the cursor: nothing behind it is hovered.
      surfaceHoverPointRef.current = null;
      if (nextHoveredId !== hoveredIdRef.current) setHoveredId(nextHoveredId);
      setHoveredMeshTarget(null);
      if (hoveredSurfaceRef.current !== null) setHoveredSurface(null);
      return;
    }
    scheduleSurfaceHover(clientX, clientY);
  }

  function updateRouteInsertPreview(clientX: number, clientY: number, altKey: boolean, snapToFeatures: boolean) {
    if (!copyDrag.current) showPlacement(null);
    if (!altKey || pointerGestureRef.current || draggingEntityRef.current || pendingEntityDragRef.current || marqueeSelectionRef.current || cameraLookDragRef.current) {
      setRouteInsertPreview(null);
      return;
    }
    const next = resolveRouteInsertCandidate(clientX, clientY, snapToFeatures);
    const id = objectTools.current.placementObjectId;
    if (!next && id !== null && canPlaceObject()) showPlacement(id, objectPlacement(clientX, clientY, snapToFeatures));
    setRouteInsertPreview((current) => (routeInsertPreviewEquals(current, next) ? current : next));
  }

  function resolveRouteInsertCandidate(clientX: number, clientY: number, snapToFeatures: boolean): RouteInsertCandidate | null {
    const track = trackRef.current;
    const canvas = canvasRef.current;
    const viewer = viewerRef.current;
    if (!track?.kmp || !canvas || !viewer) return null;
    if (selectedIdRef.current?.startsWith('GOBJ-') && !snapToFeatures) return null;
    const cursorPosition = placeFromScreen(clientX, clientY, 0, snapToFeatures);
    if (!cursorPosition) return null;
    const candidate = getRouteInsertCandidate(track.kmp, selectedIdRef.current, cursorPosition, clientX, clientY, canvas, viewer);
    return candidate;
  }

  function changeLitMode(next: LitMode) {
    onChangeLitMode?.(next);
    if (litModeProp === undefined) setInternalLitMode(next);
  }

  function changeNavigationPreset(preset: NavigationPreset) {
    endPointerGesture('blur');
    navigationPresetRef.current = preset;
    setNavigationPreset(preset);
    saveNavigationPreset(preset);
    if (viewerRef.current) syncNavigationController(viewerRef.current);
  }

  function applyViewMode(nextTrack: TrackDocument | null, resetFrame: boolean) {
    const viewer = viewerRef.current;
    const scene = sceneRef.current as SceneGfx & {
      setEditorViewMode?: (mode: SceneViewMode) => void;
    } | null;
    if (!viewer || !nextTrack || !scene) return;

    const nextMode = viewModeRef.current;
    scene.setEditorViewMode?.(sceneViewMode(nextMode, litModeRef.current));
    if (nextMode === 'normal') {
      const shouldResetCamera = resetFrame || !(viewer.cameraController instanceof FPSCameraController);
      const controller = viewer.cameraController instanceof FPSCameraController ? viewer.cameraController : new FPSCameraController();
      if (!(viewer.cameraController instanceof FPSCameraController)) viewer.setCameraController(controller);
      if (controller instanceof BlenderCameraController) controller.orthographic = false;
      viewer.camera.setPerspective(Math.PI / 3, getViewerAspect(viewer), 4, 500000);
      if (shouldResetCamera) {
        applyFPSCameraFrame(controller, getInitialCameraFrame(nextTrack));
        controller.update(viewer.inputManager, 0);
      }
      viewer.camera.worldMatrixUpdated();
      return;
    }

    const bounds = getTrackViewBounds(nextTrack) ?? {
      center: vec3.fromValues(0, 0, 0),
      radius: 480,
    };
    const controller = viewer.cameraController instanceof OrthoCameraController ? viewer.cameraController : new OrthoCameraController();
    if (!(viewer.cameraController instanceof OrthoCameraController)) viewer.setCameraController(controller);
    vec3.copy(controller.translation, bounds.center);
    controller.txVel = 0;
    controller.tyVel = 0;
    controller.shouldOrbit = false;
    const [orbitX, orbitY] = ORTHO_VIEW_ANGLES[nextMode] ?? ORTHO_VIEW_ANGLES.ortho;
    controller.x = orbitX;
    controller.xTarget = orbitX;
    controller.y = orbitY;
    controller.yTarget = orbitY;
    // The ortho scale is `-z` times a multiplier the scene sets, so measure what z = -1 shows and
    // scale it until the track's bounding sphere fits.
    controller.z = controller.zTarget = -1;
    controller.forceUpdate = true;
    controller.update(viewer.inputManager, 0);
    const halfHeightPerUnit = 1 / Math.max(1e-9, Math.abs(viewer.camera.projectionMatrix[5]));
    const aspect = Math.max(0.1, getViewerAspect(viewer));
    const fit = (bounds.radius * 1.1) / Math.min(1, aspect);
    controller.z = controller.zTarget = Math.min(-10, -fit / halfHeightPerUnit);
    controller.forceUpdate = true;
    controller.update(viewer.inputManager, 0);
  }

  // One bar for the whole job. The reading phase (in the worker) owns the first 45 %, the scene
  // build the rest; `settledScene` covers the handover, where the document exists but the scene
  // effect has not run yet, so the overlay never blinks out mid-load.
  const sceneOutstanding = !viewerFailed && sceneBuildKey !== null && settledScene !== sceneBuildKey;
  const overlayProgress: TrackLoadProgress | null =
    loadProgress ??
    sceneProgress ??
    (sceneOutstanding ? { stage: 'scene-start', label: 'Building the track', fraction: sceneFraction(0) } : null);

  return (
    <section
      ref={viewportRef}
      className={playtestActive ? 'viewport isPlaytesting' : 'viewport'}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div ref={uiContainerRef} className="noclipUiHost" />
      {!playtestActive && (
        <ViewportToolbar
          projection={viewMode}
          onChangeProjection={(next) => onChangeViewMode?.(next)}
          navigationPreset={navigationPreset}
          onChangeNavigationPreset={changeNavigationPreset}
          litMode={litMode}
          onChangeLitMode={changeLitMode}
          layers={routeItems.map((item) => ({ key: item.key, label: item.label, visible: routeVisibility[item.key] ?? true }))}
          onToggleLayer={(key) => setLayerVisible(key as RouteVisibilityKey, !(routeVisibility[key as RouteVisibilityKey] ?? true))}
          collisionVisible={collisionVisible}
          onChangeCollisionVisible={(visible) => onChangeCollisionVisible?.(visible)}
          skyboxVisible={skyboxVisible}
          onChangeSkyboxVisible={setSkyboxVisible}
          fogEnabled={fogEnabled}
          onChangeFogEnabled={setFogEnabled}
          fogAvailable={fogAvailable}
          dofAvailable={dofAvailable}
          dofMode={dofMode}
          onChangeDofMode={setDofMode}
          selecting={drawTool === 'none'}
          onSelectTool={() => (onSelectTool ?? onDrawToolFinished)?.()}
          tool={tool}
          onChangeTool={(next) => onChangeTool?.(next)}
          surfaceSnap={surfaceSnap}
          onChangeSurfaceSnap={onChangeSurfaceSnap}
          snapEnabled={snapEnabled}
          onChangeSnapEnabled={(enabled) => {
            setSnapEnabled(enabled);
            saveViewportSetting('snap', enabled ? 'on' : 'off');
          }}
          snapGrid={snapGrid}
          onChangeSnapGrid={(size) => {
            setSnapGrid(size);
            saveViewportSetting('snapGrid', String(size));
          }}
          cameraSpeed={cameraSpeed}
          onChangeCameraSpeed={(level) => {
            setCameraSpeed(level);
            saveViewportSetting('cameraSpeed', String(level));
          }}
        />
      )}
      {!playtestActive && topRightOverlay && <div className="viewportTopRightStack">{topRightOverlay}</div>}
      <canvas
        ref={canvasRef}
        className="noclipCanvas"
        onContextMenu={handleCanvasContextMenu}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerLeave={handleCanvasPointerLeave}
        onPointerUp={(event) => endPointerGesture('pointerup', event)}
        onPointerCancel={(event) => endPointerGesture('pointercancel', event)}
        onLostPointerCapture={handleCanvasLostPointerCapture}
      />
      {marqueeSelection && <div className="marqueeSelection" style={getMarqueeStyle(marqueeSelection, canvasRef.current)} />}
      {smokeMode && (
        <div
          hidden
          data-viewport-sample={smokeViewportSample}
          data-smoke-selected-gobj-rendered={smokeSelectedGobjRendered}
          data-smoke-selected-gobj-snapped={smokeSelectedGobjSnapped}
          data-smoke-mouselook={smokeMouseLookWorked}
        />
      )}
      {!playtestActive && <div className="rendererStatus" data-ready={!!sceneRef.current && !overlayProgress} hidden={!!overlayProgress || !!sceneRef.current || (!track && !viewerFailed)}>{status}</div>}
      {!playtestActive && !gameView && selectionHudLabel && <div className="selectionHud">{selectionHudLabel}</div>}
      {!playtestActive && gameView && <div className="viewportGameViewBadge">Game view</div>}
      {overlay}
      {!playtestActive && overlayProgress && (
        <LoadingOverlay title={overlayProgress.label} detail={overlayProgress.detail} progress={overlayProgress.fraction} />
      )}
    </section>
  );
}

/** The scene methods a playtest session drives. */
interface PlaytestRendererScene {
  updatePlaytestConditions?: (active: PlaytestRuntime['objectActive']) => void;
  objectEffects?: { getDrawCounts: () => Record<string, number> };
  stepPlaytestMotion?: (frame: number, kart: PlaytestKartState, vehicle: number, scale: number, floor?: FloorProbe, collect?: PlaytestRuntime['collectItemBox']) => void;
  setPlaytestKart?: (
    kart: { raceFrame: number; position: Vec3; rotation: { x: number; y: number; z: number; w: number }; pose?: PlaytestKartPose | null; readObjectPose?: PlaytestRuntime['readObjectPose']; inventory: PlaytestKartState } | null,
  ) => void;
  /** Loads the animated kart archive; returns its driver clip lengths, or null to use the static dummy. */
  setPlaytestKartModel?: (archive: Uint8Array | null) => Record<string, number> | null;
}

interface PlaytestFrameState {
  active: boolean;
  /** Timestamp of the previous animation frame, or null when the clock has just been reset. */
  lastTimeMs: number | null;
  accumulatorMs: number;
  resetKey: number;
  controller: PlaytestCameraController | null;
  previousController: CameraController | null;
  savedCameraMatrix: mat4 | null;
  savedFovY: number | null;
  /** Drives the animated kart model; null when the session has none (static dummy). */
  animator: PlaytestKartAnimator | null;
  /** Reused every frame so reading the runtime allocates nothing. */
  visual: PlaytestKartVisualState;
  kart: PlaytestKartState;
  race: PlaytestRaceState;
  camera: PlaytestCameraState;
}

function createPlaytestFrameState(): PlaytestFrameState {
  return {
    active: false,
    lastTimeMs: null,
    accumulatorMs: 0,
    resetKey: 0,
    controller: null,
    previousController: null,
    savedCameraMatrix: null,
    savedFovY: null,
    animator: null,
    visual: createPlaytestKartVisualState(),
    kart: {
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      mainRotation: { x: 0, y: 0, z: 0, w: 1 },
      speed: 0,
      velocity: { x: 0, y: 0, z: 0 },
      wheelPositions: [],
      airborne: false,
      drifting: false,
      boosting: false,
      miniTurbo: { kind: 'none', level: 0, charge: 0 },
      mushrooms: 0,
    },
    race: {
      stage: 'intro',
      frame: 0,
      timeMs: 0,
      lap: 1,
      maxLap: 3,
      lapCompletion: 0,
      checkpointId: 0,
      respawnId: 0,
      lapSplitsMs: [],
    },
    camera: {
      position: { x: 0, y: 0, z: 0 },
      target: { x: 0, y: 0, z: 0 },
      fovY: 60,
    },
  };
}

function getSceneKey(track: TrackDocument): string {
  return track.sourceId ?? `${track.fileName}:${track.brresFiles.join('|')}:${track.kcl?.triangles.length ?? 0}`;
}

function getGobjSignature(track: TrackDocument): string {
  if (!track.kmp) return 'nogobj';
  const gobjSignature = track.kmp.entities
    .filter((entity) => entity.section === 'GOBJ')
    .map((entity) =>
      [
        entity.index,
        entity.objectId ?? -1,
        entity.routeIndex ?? -1,
        entity.presenceFlags ?? -1,
        ...(entity.objectSettings ?? []),
      ].join(':'),
    )
    .join('|');
  const potiSignature = track.kmp.routes
    .map((route) =>
      [
        route.index,
        route.setting1,
        route.setting2,
        ...route.points.flatMap((point) => [
          point.pointIndex,
          point.position.x,
          point.position.y,
          point.position.z,
          point.setting1,
          point.setting2,
        ]),
      ].join(':'),
    )
    .join('|');
  return `${gobjSignature}#${potiSignature}`;
}

function buildSceneOverlayData(
  track: TrackDocument | null,
  selectedId: string | null,
  selectedIds: string[],
  transformSelection: ViewportTransformSelection | null,
  transformSelections: ViewportTransformSelection[],
  showKmpEditorOverlay: boolean,
  fillBetweenPreviewPositions: Vec3[],
  previewTransform: EntityTransformPreview | null,
  hoveredId: string | null,
  hoveredHandle: GizmoHandleKey | null,
  activeHandle: GizmoHandleKey | null,
  collisionVisible: boolean,
  tool: TransformTool,
  routeVisibility: Record<string, boolean>,
  viewMode: SceneViewMode,
  cameraPosition: Vec3 | null,
  routeInsertPreview: RouteInsertPreview | null,
  cameraGizmos: SceneOverlayCameraGizmo[] = [],
  cameraChainLinks: SceneOverlayCameraChainLink[] = [],
  meshTransformSelections: ViewportTransformSelection[] = [],
  kmpOptions: KmpOverlayOptions = {},
): SceneOverlayData {
  const activeMeshSelection = meshTransformSelections.length > 0 ? meshTransformSelections[meshTransformSelections.length - 1] : null;
  if (activeMeshSelection) transformSelection = activeMeshSelection;
  if (!track?.kmp && !transformSelection) return { ...emptySceneOverlayData(tool), cameraGizmos, cameraChainLinks };
  const kmp = track?.kmp ?? null;
  const showCollision = collisionVisible || viewMode === 'dev';
  const showKmpData = !!kmp && showKmpEditorOverlay;
  const hiddenIds = kmpOptions.hiddenIds ?? null;
  const selectedSet = new Set(showKmpData ? selectedIds : []);
  if (showKmpData && selectedId) selectedSet.add(selectedId);
  const routeUsage = getPotiRouteUsage(kmp);
  const visibleEntities = showKmpData && kmp
    ? getVisibleEntitiesForRouteFilter(kmp.entities, routeVisibility, kmp, routeUsage)
        .filter((entity) => !hiddenIds?.has(entity.id))
    : [];
  const visibleIds = new Set(visibleEntities.map((entity) => entity.id));
  const invalidIds = showKmpData && track ? collectInvalidEntityIds(track) : new Set<string>();
  const selectedEntity = showKmpData && kmp && selectedId ? kmp.entities.find((entity) => entity.id === selectedId) ?? null : null;
  const checkpointGround = track ? getCheckpointGround(track) : null;
  const displayPosition = (entity: KmpEntity): Vec3 => {
    const position = previewTransform && previewTransform.id === entity.id ? previewTransform.position : entity.position;
    return entity.section === 'CKPT' ? checkpointGround?.lift(entity, position) ?? position : position;
  };
  const activeSelection = transformSelection ?? (selectedEntity ? {
    id: selectedEntity.id,
    label: selectedEntity.id,
    position: displayPosition(selectedEntity),
    rotation: selectedEntity.rotation,
    scale: selectedEntity.scale,
  } : null);
  const selectedPreview = previewTransform && previewTransform.id === activeSelection?.id ? previewTransform : null;
  const selectedPosition = selectedEntity && activeSelection?.id === selectedEntity.id
    ? displayPosition(selectedEntity)
    : selectedPreview?.position ?? activeSelection?.position ?? null;

  // Which path group (or POTI route) each point belongs to, for the optional group colours.
  const groupIndexByEntityId = new Map<string, number>();
  for (const graph of showKmpData ? kmp?.pathGraphs ?? [] : []) {
    for (const group of graph.groups) {
      for (let index = group.startIndex; index < group.startIndex + group.pointCount; index++) {
        groupIndexByEntityId.set(`${graph.pointSection}-${index}`, group.index);
      }
    }
  }
  const useGroupColors = !!kmpOptions.pathGroupColors && showKmpData;
  const groupColorFor = (entityId: string, section: string, routeIndex?: number): [number, number, number] | undefined => {
    if (!useGroupColors) return undefined;
    if (section === 'POTI') return routeIndex === undefined ? undefined : pathGroupColorRgb(routeIndex);
    if (section !== 'ENPT' && section !== 'ITPT' && section !== 'CKPT') return undefined;
    const groupIndex = groupIndexByEntityId.get(entityId);
    return groupIndex === undefined ? undefined : pathGroupColorRgb(groupIndex);
  };

  const points: SceneOverlayPoint[] = visibleEntities
    .filter((entity) => entity.section !== 'STGI')
    .map((entity): SceneOverlayPoint => ({
      id: entity.id,
      section: String(entity.section),
      kind: overlayMarkerKind(entity, routeUsage),
      position: displayPosition(entity),
      facing: overlayFacing(entity, previewTransform),
      objectIndex: entity.section === 'GOBJ' ? entity.index : undefined,
      color: kmpOptions.rrFeatures && entity.area?.type === GRAVITY_AREA_TYPE
        ? gravityModeColors[getGravityMode(entity.area)]
        : groupColorFor(entity.id, String(entity.section), entity.routePoint?.routeIndex),
      specialColor:
        entity.section === 'ITPT' && (entity.pointSettings?.[1] === 1 || entity.pointSettings?.[1] === 0x0b)
          ? 'bulletBillCantStop'
          : undefined,
      selected: selectedSet.has(entity.id),
      hovered: entity.id === hoveredId && !selectedSet.has(entity.id),
      invalid: invalidIds.has(entity.id),
    }));
  for (const external of transformSelections) {
    points.push({
      id: external.id,
      section: 'MODEL_NODE',
      kind: 'node',
      position: previewTransform && previewTransform.id === external.id ? previewTransform.position : external.position,
      selected: transformSelection?.id === external.id,
      hovered: hoveredId === external.id && transformSelection?.id !== external.id,
      invalid: false,
    });
  }
  if (routeInsertPreview) {
    points.push({
      id: '__route-insert-preview__',
      section: 'ROUTE_INSERT_PREVIEW',
      kind: 'insertPreview',
      position: routeInsertPreview.position,
      selected: false,
      hovered: false,
      invalid: false,
    });
  }

  // The width band of a selected enemy/item route: only for the route kind being edited.
  const selectedDeviationSections = new Set<'ENPT' | 'ITPT'>();
  for (const entity of visibleEntities) {
    if (!selectedSet.has(entity.id)) continue;
    if (entity.section === 'ENPT' || entity.section === 'ITPT') selectedDeviationSections.add(entity.section);
  }
  const routeDeviationSegments: SceneOverlayRouteDeviationSegment[] = [];
  const lines: SceneOverlayLine[] = [];
  const lineSelected = (a: KmpEntity, b: KmpEntity) => selectedSet.has(a.id) || selectedSet.has(b.id);
  for (const graph of showKmpData ? kmp?.pathGraphs ?? [] : []) {
    if (routeVisibility[graph.pointSection] === false) continue;
    const graphPoints = (kmp?.entities ?? []).filter((entity) => entity.section === graph.pointSection);
    const shown = (entity: KmpEntity | null | undefined): entity is KmpEntity => !!entity && visibleIds.has(entity.id);
    for (const group of graph.groups) {
      const routeKey = graph.pointSection;
      for (let pointIndex = group.startIndex; pointIndex < group.startIndex + group.pointCount - 1; pointIndex++) {
        const a = graphPoints[pointIndex];
        const b = graphPoints[pointIndex + 1];
        if (!shown(a) || !shown(b)) continue;
        lines.push({ id: `${routeKey}-seq-${pointIndex}`, routeKey, section: graph.pointSection, color: groupColorFor(a.id, graph.pointSection), selected: lineSelected(a, b), a: displayPosition(a), b: displayPosition(b) });
        if ((graph.pointSection === 'ENPT' || graph.pointSection === 'ITPT') && selectedDeviationSections.has(graph.pointSection)) {
          const segment = buildRouteDeviationSegment(`${routeKey}-deviation-seq-${pointIndex}`, graph.pointSection, a, b, displayPosition, selectedSet, hoveredId, selectedId);
          if (segment) routeDeviationSegments.push(segment);
        }
      }
      for (const nextGroupIndex of group.nextGroups) {
        const a = graphPoints[group.startIndex + group.pointCount - 1];
        const nextGroup = graph.groups.find((candidate) => candidate.index === nextGroupIndex);
        const b = nextGroup ? graphPoints[nextGroup.startIndex] : null;
        if (!shown(a) || !shown(b)) continue;
        lines.push({
          id: `${routeKey}-next-${group.index}-${nextGroupIndex}`,
          routeKey,
          section: graph.pointSection,
          color: useGroupColors ? pathGroupColorRgb(group.index) : undefined,
          alpha: 0.55,
          selected: lineSelected(a, b),
          a: displayPosition(a),
          b: displayPosition(b),
        });
        if ((graph.pointSection === 'ENPT' || graph.pointSection === 'ITPT') && selectedDeviationSections.has(graph.pointSection)) {
          const segment = buildRouteDeviationSegment(`${routeKey}-deviation-next-${group.index}-${nextGroupIndex}`, graph.pointSection, a, b, displayPosition, selectedSet, hoveredId, selectedId);
          if (segment) routeDeviationSegments.push(segment);
        }
      }
    }
  }
  for (const source of showKmpData ? kmp?.routes ?? [] : []) {
    const routeKey = getPotiRouteVisibilityKey(source.index, routeUsage);
    if (!isPotiRouteVisible(source.index, routeVisibility, routeUsage)) continue;
    const prefix = 'POTI-' + source.index + '-';
    const route = previewTransform?.id.startsWith(prefix)
      ? { ...source, points: source.points.map(p => prefix + p.pointIndex === previewTransform.id ? { ...p, position: previewTransform.position } : p) }
      : source;
    const segments = previewGeometry(route);
    const kind = routeKey === 'POTI_CAMERA' ? 'cameraRoute' : 'objectRoute';
    const active = selectedEntity?.routePoint?.routeIndex === route.index && visibleIds.has(selectedEntity.id);
    const speeds = active && kmp ? routeSpeeds(route, kmp.entities) : null;
    const groupColor = useGroupColors ? pathGroupColorRgb(route.index) : undefined;
    for (let i = 0; i < segments.length; i++) {
      const aId = prefix + i, bId = prefix + ((i + 1) % route.points.length);
      if (hiddenIds?.has(aId) || hiddenIds?.has(bId)) continue;
      const { samples } = segments[i];
      for (let j = 1; j < samples.length; j++) {
        lines.push({
          id: 'POTI-line-' + route.index + '-' + i + '-' + j,
          routeKey, section: 'POTI', kind,
          color: speeds?.[i]?.color ?? groupColor,
          selected: selectedSet.has(aId) || selectedSet.has(bId),
          arrow: samples.length === 2 || (j === Math.floor(samples.length / 2) && 'curve'),
          a: samples[j - 1], b: samples[j],
        });
      }
    }
    if (!active || selectedSet.size !== 1 || !selectedEntity?.routePoint) continue;
    const index = selectedEntity.routePoint.pointIndex;
    for (const handle of splineHandles(route, index, segments)) {
      if (hiddenIds?.has(prefix + handle.target)) continue;
      const id = 'spline-' + handle.side;
      const color: [number, number, number] = [1, 0.7, 0.12];
      lines.push({ id, section: 'POTI', kind, color, arrow: false, a: route.points[index].position, b: handle.position });
      points.push({ id, section: 'POTI', kind, color, position: handle.position, selected: false, hovered: hoveredId === id, invalid: false });
    }
  }

  // Checkpoints are gates. The span line is the gate's bottom edge; a short arrow from the
  // centre shows which way the game counts it as passed.
  const checkpointWalls: SceneOverlayCheckpointWall[] = [];
  if (showKmpData && kmp && routeVisibility.CKPT !== false) {
    const checkpointLinks = buildCheckpointLinkLookup(kmp);
    for (const entity of visibleEntities) {
      if (entity.section !== 'CKPT' || !entity.checkpoint) continue;
      const gate = checkpointGateFor(entity, checkpointGround);
      if (!gate) continue;
      const selected = selectedSet.has(entity.id);
      checkpointWalls.push({
        id: entity.id,
        left: gate.left,
        right: gate.right,
        topY: 0,
        corners: gate.corners,
        variant: entity.checkpoint.type === 0 ? 'lap' : entity.checkpoint.type === 0xff ? 'normal' : 'key',
        selected,
        hovered: hoveredId === entity.id && !selected,
        invalid: invalidIds.has(entity.id),
      });
      const neighbours = checkpointLinks(entity);
      const forward = checkpointGateForward(entity.checkpoint.left, entity.checkpoint.right, entity.checkpoint.up ?? { x: 0, y: 1, z: 0 }, neighbours.next, neighbours.prev);
      if (forward) {
        const from = gate.center;
        lines.push({
          id: `CKPT-forward-${entity.id}`,
          routeKey: 'CKPT',
          section: 'CKPT',
          color: groupColorFor(entity.id, 'CKPT'),
          alpha: selected ? 1 : 0.7,
          arrow: true,
          selected,
          a: from,
          b: { x: from.x + forward.x * CHECKPOINT_FORWARD_ARROW, y: from.y + forward.y * CHECKPOINT_FORWARD_ARROW, z: from.z + forward.z * CHECKPOINT_FORWARD_ARROW },
        });
      }
    }
  }

  // The quad between two consecutive checkpoints: the strip of track the game counts as
  // "between these two checkpoints". Makes gaps and crossed checkpoints obvious.
  if (kmpOptions.showCheckpointQuads && showKmpData && routeVisibility.CKPT !== false) {
    const checkpointGraph = kmp?.pathGraphs.find((graph) => graph.pointSection === 'CKPT');
    const checkpointEntities = (kmp?.entities ?? []).filter((entity) => entity.section === 'CKPT');
    const lifted = (entity: KmpEntity, side: 'left' | 'right') => checkpointGateFor(entity, checkpointGround)?.[side] ?? entity.checkpoint![side];
    for (const group of checkpointGraph?.groups ?? []) {
      const pairs: Array<[KmpEntity, KmpEntity, number]> = [];
      for (let index = group.startIndex; index < group.startIndex + group.pointCount - 1; index++) {
        const a = checkpointEntities[index];
        const b = checkpointEntities[index + 1];
        if (a?.checkpoint && b?.checkpoint) pairs.push([a, b, group.index]);
      }
      for (const nextGroupIndex of group.nextGroups) {
        const a = checkpointEntities[group.startIndex + group.pointCount - 1];
        const nextGroup = checkpointGraph?.groups.find((candidate) => candidate.index === nextGroupIndex);
        const b = nextGroup ? checkpointEntities[nextGroup.startIndex] : null;
        if (a?.checkpoint && b?.checkpoint) pairs.push([a, b, group.index]);
      }
      for (const [a, b, groupIndex] of pairs) {
        if (!visibleIds.has(a.id) || !visibleIds.has(b.id)) continue;
        routeDeviationSegments.push({
          id: `CKPT-quad-${a.id}-${b.id}`,
          section: 'CKPT',
          color: useGroupColors ? pathGroupColorRgb(groupIndex) : undefined,
          aLeft: lifted(a, 'left'),
          aRight: lifted(a, 'right'),
          bLeft: lifted(b, 'left'),
          bRight: lifted(b, 'right'),
          selected: selectedSet.has(a.id) || selectedSet.has(b.id),
          hovered: hoveredId === a.id || hoveredId === b.id,
        });
      }
    }
  }

  // Group connection handles: one at each group's first and last point. Dragging from one onto
  // another is how paths get wired together in the viewport.
  const linkSection = kmpOptions.pathLinkSection ?? null;
  if (linkSection && showKmpData && routeVisibility[linkSection] !== false) {
    const graph = kmp?.pathGraphs.find((candidate) => candidate.pointSection === linkSection);
    const graphPoints = (kmp?.entities ?? []).filter((entity) => entity.section === linkSection);
    for (const group of graph?.groups ?? []) {
      const first = graphPoints[group.startIndex];
      const last = graphPoints[group.startIndex + group.pointCount - 1];
      const color = pathGroupColorRgb(group.index);
      if (first && visibleIds.has(first.id)) {
        points.push({
          id: pathLinkHandleId(linkSection, group.index, 'start'),
          section: 'PATH_LINK_HANDLE',
          kind: 'linkHandle',
          position: displayPosition(first),
          color,
          selected: false,
          hovered: kmpOptions.pathLinkDrag?.hoverGroup === group.index,
          invalid: false,
        });
      }
      if (last && visibleIds.has(last.id)) {
        points.push({
          id: pathLinkHandleId(linkSection, group.index, 'end'),
          section: 'PATH_LINK_HANDLE',
          kind: 'linkHandle',
          position: displayPosition(last),
          color,
          selected: kmpOptions.pathLinkDrag?.fromGroup === group.index,
          hovered: false,
          invalid: false,
        });
      }
    }
  }
  if (kmpOptions.pathLinkDrag) {
    lines.push({
      id: '__path-link-drag__',
      section: 'PATH_LINK_DRAG',
      kind: 'link',
      a: kmpOptions.pathLinkDrag.anchor,
      b: kmpOptions.pathLinkDrag.cursor,
    });
  }
  if (kmpOptions.checkpointDraw) {
    lines.push({
      id: '__checkpoint-draw__',
      section: 'CHECKPOINT_DRAW',
      kind: 'draw',
      a: kmpOptions.checkpointDraw.start,
      b: kmpOptions.checkpointDraw.current,
    });
    points.push(
      { id: '__checkpoint-draw-start__', section: 'CHECKPOINT_DRAW', kind: 'drawHandle', position: kmpOptions.checkpointDraw.start, selected: false, hovered: false, invalid: false },
      { id: '__checkpoint-draw-end__', section: 'CHECKPOINT_DRAW', kind: 'drawHandle', position: kmpOptions.checkpointDraw.current, selected: false, hovered: false, invalid: false },
    );
  }

  let centerHandle: SceneOverlayCenterHandle | null = null;
  const axes: SceneOverlayAxis[] = [];
  const planes: SceneOverlayPlane[] = [];
  const checkpointEndpoints: SceneOverlayCheckpointEndpoint[] = [];
  const collisionTriangles: SceneOverlayCollisionTriangle[] =
    showCollision && track?.kcl
      ? track.kcl.triangles.map((triangle) => ({
          a: triangle.a,
          b: triangle.b,
          c: triangle.c,
          typeIndex: triangle.flag & 0x1f,
        }))
      : [];
  const startSlots = showKmpData && kmp && routeVisibility.KTPT !== false && !hiddenIds?.has(kmp.entities.find((entity) => entity.section === 'KTPT')?.id ?? '')
    ? buildRaceStartSlots(kmp, visibleEntities, selectedSet, hoveredId)
    : [];
  const fillBetweenPreview = fillBetweenPreviewPositions.map((position, index) => ({ position, index }));
  const areaVolumes: SceneOverlayAreaVolume[] = visibleEntities
    .filter((entity): entity is KmpEntity & { section: 'AREA'; area: NonNullable<KmpEntity['area']>; rotation: Vec3; scale: Vec3 } => (
      entity.section === 'AREA' &&
      !!entity.area &&
      // Gravity fields draw their real volume (sphere, gate chain) in the gravity overlay.
      (!kmpOptions.rrFeatures || entity.area.type !== GRAVITY_AREA_TYPE) &&
      !!entity.rotation &&
      !!entity.scale
    ))
    .map((entity) => ({
      id: entity.id,
      shape: entity.area.shape,
      position: previewTransform && previewTransform.id === entity.id ? previewTransform.position : entity.position,
      rotation: previewTransform?.id === entity.id && previewTransform.rotation ? previewTransform.rotation : entity.rotation,
      scale: previewTransform?.id === entity.id && previewTransform.scale ? previewTransform.scale : entity.scale,
      selected: selectedSet.has(entity.id),
      hovered: entity.id === hoveredId && !selectedSet.has(entity.id),
      invalid: invalidIds.has(entity.id),
    }));
  const objectBounds: SceneOverlayObjectBounds[] = visibleEntities
    .filter((entity): entity is KmpEntity & { section: 'GOBJ'; objectId: number; rotation: Vec3; scale: Vec3 } => (
      entity.section === 'GOBJ' &&
      entity.objectId !== undefined &&
      !!entity.rotation &&
      !!entity.scale &&
      selectedSet.has(entity.id)
    ))
    .map((entity) => ({
      id: entity.id,
      objectIndex: entity.index,
      objectId: entity.objectId,
      position: previewTransform?.id === entity.id ? previewTransform.position : entity.position,
      rotation: previewTransform?.id === entity.id && previewTransform.rotation ? previewTransform.rotation : entity.rotation,
      scale: previewTransform?.id === entity.id && previewTransform.scale ? previewTransform.scale : entity.scale,
    }));
  const selectedHiddenByRouteFilter = !!selectedEntity && !visibleIds.has(selectedEntity.id);
  if (activeSelection && selectedPosition && !selectedHiddenByRouteFilter) {
    const length = getGizmoLength(selectedPosition, cameraPosition, activeSelection.scale);
    const planeSize = length * 0.28;
    const owner = activeSelection.id;
    const handle = (key: GizmoHandleKey) => ({ hovered: gizmoHandleEquals(hoveredHandle, key), active: gizmoHandleEquals(activeHandle, key) });
    const p = selectedPosition;
    centerHandle = { ownerId: owner, position: p, ...handle({ kind: 'center', id: owner }) };
    axes.push(
      { ownerId: owner, axis: 'x', a: p, b: { x: p.x + length, y: p.y, z: p.z }, ...handle({ kind: 'axis', id: owner, axis: 'x' }) },
      { ownerId: owner, axis: 'y', a: p, b: { x: p.x, y: p.y + length, z: p.z }, ...handle({ kind: 'axis', id: owner, axis: 'y' }) },
      { ownerId: owner, axis: 'z', a: p, b: { x: p.x, y: p.y, z: p.z + length }, ...handle({ kind: 'axis', id: owner, axis: 'z' }) },
    );
    if (tool === 'translate' || tool === 'scale') {
      planes.push(
        { ownerId: owner, plane: 'xy', a: p, b: { x: p.x + planeSize, y: p.y, z: p.z }, c: { x: p.x + planeSize, y: p.y + planeSize, z: p.z }, d: { x: p.x, y: p.y + planeSize, z: p.z }, ...handle({ kind: 'plane', id: owner, plane: 'xy' }) },
        { ownerId: owner, plane: 'xz', a: p, b: { x: p.x + planeSize, y: p.y, z: p.z }, c: { x: p.x + planeSize, y: p.y, z: p.z + planeSize }, d: { x: p.x, y: p.y, z: p.z + planeSize }, ...handle({ kind: 'plane', id: owner, plane: 'xz' }) },
        { ownerId: owner, plane: 'yz', a: p, b: { x: p.x, y: p.y + planeSize, z: p.z }, c: { x: p.x, y: p.y + planeSize, z: p.z + planeSize }, d: { x: p.x, y: p.y, z: p.z + planeSize }, ...handle({ kind: 'plane', id: owner, plane: 'yz' }) },
      );
    }
    if (selectedEntity?.checkpoint) {
      const gate = checkpointGateFor(selectedEntity, checkpointGround);
      checkpointEndpoints.push(
        { id: selectedEntity.id, side: 'left', position: gate?.left ?? selectedEntity.checkpoint.left },
        { id: selectedEntity.id, side: 'right', position: gate?.right ?? selectedEntity.checkpoint.right },
      );
    }
  }

  const gravity = kmpOptions.rrFeatures && showKmpData && kmp && routeVisibility.AREA !== false ? buildViewportGravityOverlay(kmp, previewTransform, selectedSet, hoveredId, hiddenIds) : emptyGravityOverlay;
  const shownCameraGizmos = showKmpData && routeVisibility.CAME !== false
    ? cameraGizmos.filter((gizmo) => visibleIds.has(gizmo.id))
    : [];

  return { tool, points, lines, centerHandle, axes, planes, checkpointEndpoints, collisionTriangles, checkpointWalls, areaVolumes, objectBounds, startSlots, fillBetweenPreview, routeDeviationSegments, cameraGizmos: shownCameraGizmos, cameraChainLinks: shownCameraGizmos.length > 0 ? cameraChainLinks : [], gravity };
}

/** Which marker a KMP entity gets. */
function overlayMarkerKind(entity: KmpEntity, routeUsage: PotiRouteUsage): EditorMarkerKind {
  if (entity.section === 'POTI' && entity.routePoint) {
    return getPotiRouteVisibilityKey(entity.routePoint.routeIndex, routeUsage) === 'POTI_CAMERA' ? 'cameraRoute' : 'objectRoute';
  }
  return markerKindForSection(String(entity.section));
}

/** Facing for the directional markers (start, respawn, cannon, camera), in game space. */
function overlayFacing(entity: KmpEntity, previewTransform: EntityTransformPreview | null): Vec3 | undefined {
  if (entity.section === 'CAME') {
    const position = previewTransform?.id === entity.id ? previewTransform.position : entity.position;
    const target = entity.cameraView?.start;
    if (!target) return undefined;
    const direction = subVec3(target, position);
    return Math.hypot(direction.x, direction.y, direction.z) > 1e-3 ? direction : undefined;
  }
  if (entity.section !== 'KTPT' && entity.section !== 'JGPT' && entity.section !== 'CNPT') return undefined;
  const rotation = previewTransform?.id === entity.id && previewTransform.rotation ? previewTransform.rotation : entity.rotation;
  if (!rotation) return undefined;
  // KMP points face local +Z, the same convention the start grid slots use.
  return transformLocalOffset({ x: 0, y: 0, z: 0 }, rotation, 0, 0, 1);
}

/** How tall a vanilla (2D) checkpoint's gate is drawn above the ground under it. */
const CHECKPOINT_2D_GATE_HEIGHT = 500;

interface CheckpointGround {
  /** A 2D checkpoint's point lifted onto the track (its stored height is always 0). */
  lift(entity: KmpEntity, position: Vec3): Vec3;
  /** Ground height under one end of a 2D checkpoint, or null when there is no collision. */
  groundY(entity: KmpEntity, side: 'left' | 'right'): number | null;
}

const checkpointGroundCache = new WeakMap<TrackDocument, { kmp: KmpDocument | null; kcl: TrackDocument['kcl']; ground: CheckpointGround }>();

/**
 * Vanilla checkpoints are 2D lines with no height. To draw them as gates on the track, each end
 * is dropped onto the collision under it, starting just above the checkpoint's respawn point
 * so a road that passes under another one picks the right floor. Cached per track document.
 */
function getCheckpointGround(track: TrackDocument): CheckpointGround | null {
  const kmp = track.kmp ?? null;
  const kcl = track.kcl ?? null;
  if (!kmp || kmp.checkpoints3D || !kcl) return null;
  const cached = checkpointGroundCache.get(track);
  if (cached && cached.kmp === kmp && cached.kcl === kcl) return cached.ground;
  const respawns = new Map<number, number>();
  for (const entity of kmp.entities) if (entity.section === 'JGPT') respawns.set(entity.index, entity.position.y);
  const heights = new WeakMap<object, { left: number | null; right: number | null }>();
  const resolve = (entity: KmpEntity) => {
    const checkpoint = entity.checkpoint!;
    let found = heights.get(checkpoint);
    if (!found) {
      found = checkpointRoadHeights(kcl, checkpoint.left, checkpoint.right, respawns.get(checkpoint.respawnIndex));
      heights.set(checkpoint, found);
    }
    return found;
  };
  const ground: CheckpointGround = {
    groundY: (entity, side) => (entity.checkpoint ? resolve(entity)[side] : null),
    lift: (entity, position) => {
      if (!entity.checkpoint) return position;
      const { left, right } = resolve(entity);
      if (left === null && right === null) return position;
      return { x: position.x, y: ((left ?? right)! + (right ?? left)!) / 2, z: position.z };
    },
  };
  checkpointGroundCache.set(track, { kmp, kcl, ground });
  return ground;
}

/** A checkpoint's gate in game units: 3D gates as stored, 2D ones stood on the track. */
function checkpointGateFor(entity: KmpEntity, ground: CheckpointGround | null): { left: Vec3; right: Vec3; center: Vec3; corners: [Vec3, Vec3, Vec3, Vec3] } | null {
  const checkpoint = entity.checkpoint;
  if (!checkpoint) return null;
  if (checkpoint.up) {
    const { left, right, up, heightAbove = 0, heightBelow = 0 } = checkpoint;
    const corners = checkpointGateCorners(left, right, { up, heightAbove, heightBelow }, CHECKPOINT_GATE_DISPLAY_EXTENT);
    if (!corners) return null;
    return { left, right, center: entity.position, corners };
  }
  const leftY = ground?.groundY(entity, 'left') ?? null;
  const rightY = ground?.groundY(entity, 'right') ?? null;
  const baseLeft = leftY ?? rightY ?? checkpoint.left.y;
  const baseRight = rightY ?? leftY ?? checkpoint.right.y;
  const left = { x: checkpoint.left.x, y: baseLeft, z: checkpoint.left.z };
  const right = { x: checkpoint.right.x, y: baseRight, z: checkpoint.right.z };
  return {
    left,
    right,
    center: { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2, z: (left.z + right.z) / 2 },
    corners: [left, right, { ...right, y: right.y + CHECKPOINT_2D_GATE_HEIGHT }, { ...left, y: left.y + CHECKPOINT_2D_GATE_HEIGHT }],
  };
}

/**
 * Centres of the checkpoints the game links each checkpoint to first (raw CKPT next/prev byte,
 * else the CKPH group links), which decide which way its gate faces. Built once per overlay.
 */
function buildCheckpointLinkLookup(kmp: KmpDocument): (entity: KmpEntity) => { next: Vec3 | null; prev: Vec3 | null } {
  const checkpoints = kmp.entities.filter((candidate) => candidate.section === 'CKPT' && candidate.checkpoint);
  const byIndex = new Map<number, Vec3>();
  for (const checkpoint of checkpoints) byIndex.set(checkpoint.index, checkpoint.position);
  const groups = (kmp.pathGraphs.find((candidate) => candidate.pointSection === 'CKPT')?.groups ?? []).map((group) => ({
    start: group.startIndex,
    count: group.pointCount,
    prev: group.prevGroups,
    next: group.nextGroups,
  }));
  return (entity) => {
    const links = resolveCheckpointLinks(entity.index, entity.checkpoint!, checkpoints.length, groups);
    return { next: links.next === null ? null : byIndex.get(links.next) ?? null, prev: links.prev === null ? null : byIndex.get(links.prev) ?? null };
  };
}

export function getRouteInsertCandidate(
  kmp: KmpDocument | null,
  selectedId: string | null,
  cursorPosition: Vec3,
  clientX: number,
  clientY: number,
  canvas: HTMLCanvasElement,
  viewer: Viewer,
): RouteInsertCandidate | null {
  if (!kmp || !selectedId) return null;
  const selected = kmp.entities.find((entity) => entity.id === selectedId);
  if (!selected) return null;
  const selectedPotiRouteIndex = getSelectedPotiRouteIndex(selected);
  if (selectedPotiRouteIndex !== null) {
    const route = kmp.routes[selectedPotiRouteIndex];
    if (!route || route.points.length === 0) return null;
    const placement = getNearestPotiRouteInsertPlacement(route, cursorPosition);
    if (!placement) return null;
    return {
      position: placement.position,
      target: {
        section: 'POTI',
        routeIndex: route.index,
        afterPointIndex: placement.afterPointIndex,
      },
    };
  }
  if (selected.section !== 'ENPT' && selected.section !== 'ITPT' && selected.section !== 'CKPT') return null;
  const graph = kmp.pathGraphs.find((candidate) => candidate.pointSection === selected.section);
  const group = graph?.groups.find((candidate) => selected.index >= candidate.startIndex && selected.index < candidate.startIndex + candidate.pointCount);
  if (!graph || !group) return null;
  const groupPoints = kmp.entities
    .filter((entity) => entity.section === selected.section)
    .slice(group.startIndex, group.startIndex + group.pointCount)
    .map((entity) => entity.position);
  if (groupPoints.length === 0) return null;
  // Checkpoints: the links the game follows (an insert splices exactly these), not file order.
  const links =
    selected.section === 'CKPT'
      ? checkpointInsertLinks(kmp, group.startIndex, group.pointCount).map((link) => ({ from: link.from - group.startIndex, to: link.to - group.startIndex }))
      : undefined;
  const segment = getNearestRouteInsertSegment(groupPoints, cursorPosition, links);
  // Every checkpoint link leaves the group, so there is nothing to insert into, but the group
  // can still fork off the selected checkpoint.
  const forkOnly = !segment && links?.length === 0 && groupPoints.length > 1;
  if (!segment && !forkOnly) return null;
  return {
    position: segment?.snapped ? segment.position : cursorPosition,
    target: segment?.snapped
      ? {
          section: selected.section,
          groupIndex: group.index,
          afterPointIndex: segment.afterPointIndex,
          mode: 'insert',
        }
      : {
          section: selected.section,
          groupIndex: group.index,
          localPointIndex: selected.index - group.startIndex,
          mode: 'fork',
        },
  };
}

function getSelectedPotiRouteIndex(selected: KmpEntity): number | null {
  if (selected.routePoint) return selected.routePoint.routeIndex;
  if (selected.routeIndex !== undefined && selected.routeIndex !== 0xffff) return selected.routeIndex;
  return null;
}

function getNearestPotiRouteInsertPlacement(
  route: KmpRoute,
  cursorPosition: Vec3,
): { afterPointIndex: number; position: Vec3 } | null {
  const points = route.points.map(p => p.position);
  if (points.length === 0) return null;
  if (points.length === 1) return { afterPointIndex: 0, position: cursorPosition };
  const segments = previewGeometry(route);
  const samples = segments.flatMap(segment => segment.samples.slice(0, -1));
  samples.push(route.setting2 === 1 ? points[points.length - 1] : points[0]);
  const segment = getNearestRouteInsertSegment(samples, cursorPosition);
  if (segment?.snapped) {
    const steps = (samples.length - 1) / segments.length;
    return { afterPointIndex: Math.floor(segment.afterPointIndex / steps), position: segment.position };
  }

  const nearestPointIndex = getNearestRoutePointIndex(points, cursorPosition);
  if (nearestPointIndex === null) {
    return {
      afterPointIndex: points.length - 1,
      position: cursorPosition,
    };
  }

  return {
    afterPointIndex: getNearestPointInsertAfterIndex(points, nearestPointIndex, cursorPosition),
    position: cursorPosition,
  };
}

function getNearestRoutePointIndex(
  points: readonly Vec3[],
  cursorPosition: Vec3,
): number | null {
  let bestIndex: number | null = null;
  let bestDistanceSq = Number.POSITIVE_INFINITY;
  for (let i = 0; i < points.length; i++) {
    const offset = subVec3(points[i], cursorPosition);
    const distanceSq = dot(offset, offset);
    if (distanceSq < bestDistanceSq) {
      bestDistanceSq = distanceSq;
      bestIndex = i;
    }
  }
  return bestIndex;
}

function getNearestPointInsertAfterIndex(
  points: readonly Vec3[],
  pointIndex: number,
  cursorPosition: Vec3,
): number {
  if (points.length <= 1) return 0;
  if (pointIndex <= 0) {
    return dot(subVec3(cursorPosition, points[0]), subVec3(points[1], points[0])) < 0 ? -1 : 0;
  }
  if (pointIndex >= points.length - 1) {
    const lastIndex = points.length - 1;
    return dot(subVec3(cursorPosition, points[lastIndex]), subVec3(points[lastIndex], points[lastIndex - 1])) > 0 ? lastIndex : lastIndex - 1;
  }

  const previousProjection = projectPointOntoSegment(points[pointIndex - 1], points[pointIndex], cursorPosition);
  const nextProjection = projectPointOntoSegment(points[pointIndex], points[pointIndex + 1], cursorPosition);
  const previousOffset = subVec3(previousProjection, cursorPosition);
  const nextOffset = subVec3(nextProjection, cursorPosition);
  if (dot(previousOffset, previousOffset) <= dot(nextOffset, nextOffset)) return pointIndex - 1;
  return pointIndex;
}

/** Nearest segment between consecutive `points`, or between the `links` pairs (local indices) when given. */
function getNearestRouteInsertSegment(
  points: readonly Vec3[],
  cursorPosition: Vec3,
  links?: readonly { from: number; to: number }[],
): { afterPointIndex: number; position: Vec3; snapped: boolean } | null {
  if (points.length <= 1) return null;
  let best: { afterPointIndex: number; position: Vec3; distanceSq: number } | null = null;
  const pairs = links ?? points.slice(1).map((_, i) => ({ from: i, to: i + 1 }));
  for (const { from: i, to } of pairs) {
    const projected = projectPointOntoSegment(points[i], points[to], cursorPosition);
    const offset = subVec3(projected, cursorPosition);
    const distanceSq = dot(offset, offset);
    if (!best || distanceSq < best.distanceSq) {
      best = { afterPointIndex: i, position: projected, distanceSq };
    }
  }
  if (!best) return null;
  return {
    afterPointIndex: best.afterPointIndex,
    position: best.position,
    snapped: best.distanceSq <= ROUTE_INSERT_SNAP_MAX_DISTANCE * ROUTE_INSERT_SNAP_MAX_DISTANCE,
  };
}

function projectPointOntoSegment(a: Vec3, b: Vec3, point: Vec3): Vec3 {
  const ab = subVec3(b, a);
  const lengthSq = dot(ab, ab);
  if (lengthSq <= 0.000001) return a;
  const t = Math.min(1, Math.max(0, dot(subVec3(point, a), ab) / lengthSq));
  return {
    x: a.x + ab.x * t,
    y: a.y + ab.y * t,
    z: a.z + ab.z * t,
  };
}

function routeInsertPreviewEquals(a: RouteInsertPreview | null, b: RouteInsertPreview | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.position.x === b.position.x &&
    a.position.y === b.position.y &&
    a.position.z === b.position.z &&
    a.target.section === b.target.section &&
    ('routeIndex' in a.target ? a.target.routeIndex : a.target.groupIndex) === ('routeIndex' in b.target ? b.target.routeIndex : b.target.groupIndex) &&
    routeInsertPointIndex(a.target) === routeInsertPointIndex(b.target)
  );
}

function routeInsertPointIndex(target: KmpRouteInsertTarget): number {
  return 'afterPointIndex' in target ? target.afterPointIndex : target.localPointIndex;
}

function buildRouteDeviationSegment(
  id: string,
  section: 'ENPT' | 'ITPT',
  a: KmpEntity,
  b: KmpEntity,
  getPosition: (entity: KmpEntity) => Vec3,
  selectedSet: ReadonlySet<string>,
  hoveredId: string | null,
  selectedId: string | null,
): SceneOverlayRouteDeviationSegment | null {
  const radiusA = Math.max(0, (a.pointDeviation ?? 0) * 50);
  const radiusB = Math.max(0, (b.pointDeviation ?? 0) * 50);
  if (radiusA <= 0 && radiusB <= 0) return null;
  const positionA = getPosition(a);
  const positionB = getPosition(b);
  const dx = positionB.x - positionA.x;
  const dz = positionB.z - positionA.z;
  const length = Math.hypot(dx, dz);
  if (length < 0.001) return null;
  const offsetX = (-dz / length);
  const offsetZ = (dx / length);
  return {
    id,
    section,
    aLeft: { x: positionA.x + offsetX * radiusA, y: positionA.y, z: positionA.z + offsetZ * radiusA },
    aRight: { x: positionA.x - offsetX * radiusA, y: positionA.y, z: positionA.z - offsetZ * radiusA },
    bLeft: { x: positionB.x + offsetX * radiusB, y: positionB.y, z: positionB.z + offsetZ * radiusB },
    bRight: { x: positionB.x - offsetX * radiusB, y: positionB.y, z: positionB.z - offsetZ * radiusB },
    selected: selectedSet.has(a.id) || selectedSet.has(b.id),
    hovered: (a.id === hoveredId || b.id === hoveredId) && hoveredId !== selectedId,
  };
}

function buildRaceStartSlots(
  kmp: KmpDocument,
  visibleEntities: readonly KmpEntity[],
  selectedSet: ReadonlySet<string>,
  hoveredId: string | null,
): SceneOverlayStartSlot[] {
  const ktptEntities = kmp.entities.filter((entity): entity is KmpEntity & { section: 'KTPT'; rotation: Vec3 } => entity.section === 'KTPT' && !!entity.rotation);
  if (ktptEntities.length === 0) return [];
  const hasBattlePlayerAssignments = ktptEntities.filter((entity) => (entity.ktptPlayerIndex ?? -1) >= 0).length >= 12;
  if (hasBattlePlayerAssignments) return [];
  const startEntity = ktptEntities[0] ?? visibleEntities.find((entity) => isRaceStartPointEntity(entity)) ?? null;
  if (!startEntity?.rotation) return [];
  const poleRight = kmp.entities.find((entity) => entity.section === 'STGI')?.stage?.polePosition === 1;
  const narrow = kmp.entities.find((entity) => entity.section === 'STGI')?.stage?.driverDistance === 1;
  const lengthScale = narrow ? 4800 / startSlotNarrowPixelDepth : 5300 / startSlotWidePixelDepth;
  const widthScale = 1000 / startSlotWidePixelWidth;
  const slots: SceneOverlayStartSlot[] = [];
  for (let slotIndex = 0; slotIndex < startSlotPixelOffsets.length; slotIndex++) {
    const slot = startSlotPixelOffsets[slotIndex];
    const localX = (slot.x - startSlotPixelCenterX) * widthScale * (poleRight ? -1 : 1);
    const localZ = -((slot.y - startSlotPixelOffsets[0].y) * lengthScale);
    slots.push({
      ownerId: startEntity.id,
      slotIndex,
      position: transformLocalOffset(startEntity.position, startEntity.rotation, localX, 0, localZ),
      rotation: startEntity.rotation,
      selected: selectedSet.has(startEntity.id),
      hovered: hoveredId === startEntity.id && !selectedSet.has(startEntity.id),
    });
  }
  return slots;
}

function isRaceStartPointEntity(entity: KmpEntity): entity is KmpEntity & { section: 'KTPT'; rotation: Vec3 } {
  return entity.section === 'KTPT' && !!entity.rotation && (entity.ktptPlayerIndex === undefined || entity.ktptPlayerIndex < 0);
}

function transformLocalOffset(origin: Vec3, rotation: Vec3, x: number, y: number, z: number): Vec3 {
  const matrix = mat4.create();
  const point = vec4.fromValues(x, y, z, 1);
  mat4.identity(matrix);
  mat4.translate(matrix, matrix, [origin.x, origin.y, origin.z]);
  mat4.rotateX(matrix, matrix, rotation.x * Math.PI / 180);
  mat4.rotateY(matrix, matrix, rotation.y * Math.PI / 180);
  mat4.rotateZ(matrix, matrix, rotation.z * Math.PI / 180);
  vec4.transformMat4(point, point, matrix);
  return { x: point[0], y: point[1], z: point[2] };
}

/** How far an unlimited (<= 0) 3D gate height is drawn, and the length of the forward arrow. */
const CHECKPOINT_GATE_DISPLAY_EXTENT = 5000;
const CHECKPOINT_FORWARD_ARROW = 600;

function isEntityVisibleForRouteFilter(
  entity: KmpEntity,
  routeVisibility: Record<string, boolean>,
  kmp: KmpDocument | null,
  routeUsage?: PotiRouteUsage,
): boolean {
  if (entity.section === 'STGI') return false;
  if (entity.section === 'KTPT') return routeVisibility.KTPT !== false;
  if (entity.section === 'ENPT') return routeVisibility.ENPT !== false;
  if (entity.section === 'ITPT') return routeVisibility.ITPT !== false;
  if (entity.section === 'CKPT') return routeVisibility.CKPT !== false;
  if (entity.section === 'GOBJ') return routeVisibility.GOBJ !== false;
  if (entity.section === 'JGPT') return routeVisibility.JGPT !== false;
  if (entity.section === 'AREA') return routeVisibility.AREA !== false;
  if (entity.section === 'CAME') return routeVisibility.CAME !== false;
  if (entity.section === 'CNPT') return routeVisibility.CNPT !== false;
  if (entity.section === 'MSPT') return routeVisibility.MSPT !== false;
  if (entity.section === 'POTI' && entity.routePoint) {
    return isPotiRouteVisible(entity.routePoint.routeIndex, routeVisibility, routeUsage ?? getPotiRouteUsage(kmp));
  }
  return true;
}

export function getVisibleEntitiesForRouteFilter(
  entities: readonly KmpEntity[],
  routeVisibility: Record<string, boolean>,
  kmp: KmpDocument | null,
  routeUsage?: PotiRouteUsage,
  cameraOnly = false,
): KmpEntity[] {
  const usage = routeUsage ?? getPotiRouteUsage(kmp);
  return entities.filter((entity) => (!cameraOnly || entity.section === 'CAME'
    || (entity.section === 'POTI' && entity.routePoint && getPotiRouteVisibilityKey(entity.routePoint.routeIndex, usage) === 'POTI_CAMERA'))
    && isEntityVisibleForRouteFilter(entity, routeVisibility, kmp, usage));
}

function getViewerAspect(viewer: Viewer): number {
  if (viewer.canvas.width > 0 && viewer.canvas.height > 0) return viewer.canvas.width / viewer.canvas.height;
  return viewer.camera.aspect || 1;
}

function getRouteVisibilityItems(track: TrackDocument): RouteVisibilityItem[] {
  if (!track.kmp) return [];
  const items: RouteVisibilityItem[] = [];
  const routeUsage = getPotiRouteUsage(track.kmp);
  const hasSection = (section: string) => track.kmp!.entities.some((entity) => entity.section === section);
  if (hasSection('KTPT')) items.push({ key: 'KTPT', label: 'Start Points' });
  if (track.kmp.pathGraphs.some((graph) => graph.pointSection === 'ENPT')) items.push({ key: 'ENPT', label: 'Enemy Routes' });
  if (track.kmp.pathGraphs.some((graph) => graph.pointSection === 'ITPT')) items.push({ key: 'ITPT', label: 'Item Routes' });
  if (track.kmp.pathGraphs.some((graph) => graph.pointSection === 'CKPT')) items.push({ key: 'CKPT', label: 'Checkpoint Routes' });
  if (hasSection('GOBJ')) items.push({ key: 'GOBJ', label: 'Objects' });
  if (track.kmp.routes.length > 0 && (routeUsage.objectRoutes.size > 0 || routeUsage.unusedRoutes.size > 0)) items.push({ key: 'POTI_OBJECT', label: 'Object Routes' });
  if (track.kmp.routes.length > 0 && routeUsage.cameraRoutes.size > 0) items.push({ key: 'POTI_CAMERA', label: 'Camera Routes' });
  if (hasSection('JGPT')) items.push({ key: 'JGPT', label: 'Respawn Points' });
  if (hasSection('AREA')) items.push({ key: 'AREA', label: 'Area Triggers' });
  if (hasSection('CAME')) items.push({ key: 'CAME', label: 'Cameras' });
  if (hasSection('CNPT')) items.push({ key: 'CNPT', label: 'Cannon Points' });
  if (hasSection('MSPT')) items.push({ key: 'MSPT', label: 'Battle Finish Points' });
  return items;
}

interface PotiRouteUsage {
  objectRoutes: Set<number>;
  cameraRoutes: Set<number>;
  unusedRoutes: Set<number>;
}

function getPotiRouteUsage(kmp: KmpDocument | null): PotiRouteUsage {
  const objectRoutes = new Set<number>();
  const cameraRoutes = new Set<number>();
  const unusedRoutes = new Set<number>();
  if (!kmp) return { objectRoutes, cameraRoutes, unusedRoutes };
  for (const route of kmp.routes) unusedRoutes.add(route.index);
  for (const entity of kmp.entities) {
    if (entity.camera && entity.camera.routeIndex !== 0xff) {
      cameraRoutes.add(entity.camera.routeIndex);
      unusedRoutes.delete(entity.camera.routeIndex);
    }
    if (entity.area && entity.area.routeIndex !== 0xff) {
      objectRoutes.add(entity.area.routeIndex);
      unusedRoutes.delete(entity.area.routeIndex);
    }
    if (entity.routeIndex === undefined || entity.routeIndex === 0xffff) continue;
    unusedRoutes.delete(entity.routeIndex);
    if (entity.section === 'GOBJ') objectRoutes.add(entity.routeIndex);
  }
  return { objectRoutes, cameraRoutes, unusedRoutes };
}

function getPotiRouteVisibilityKey(routeIndex: number, routeUsage: PotiRouteUsage): RouteVisibilityKey {
  if (routeUsage.cameraRoutes.has(routeIndex) && !routeUsage.objectRoutes.has(routeIndex)) return 'POTI_CAMERA';
  return 'POTI_OBJECT';
}

function isPotiRouteVisible(
  routeIndex: number,
  routeVisibility: Record<string, boolean>,
  routeUsage: PotiRouteUsage,
): boolean {
  const objectVisible = routeVisibility.POTI_OBJECT !== false;
  const cameraVisible = routeVisibility.POTI_CAMERA !== false;
  if (!objectVisible && !cameraVisible) return false;
  const usedByObject = routeUsage.objectRoutes.has(routeIndex) || routeUsage.unusedRoutes.has(routeIndex);
  const usedByCamera = routeUsage.cameraRoutes.has(routeIndex);
  if (usedByObject && usedByCamera) return objectVisible || cameraVisible;
  if (usedByCamera) return cameraVisible;
  return objectVisible;
}

function collectInvalidEntityIds(track: TrackDocument): Set<string> {
  const invalidIds = new Set<string>();
  if (!track.kmp) return invalidIds;
  const count = (section: string) => track.kmp?.sections.find((candidate) => candidate.name === section)?.count ?? 0;
  const potiCount = track.kmp.routes.length || count('POTI');
  const cameraCount = count('CAME');
  const enemyPointCount = count('ENPT');
  const checkpointCount = count('CKPT');
  const respawnCount = count('JGPT');

  for (const entity of track.kmp.entities) {
    if (entity.checkpoint) {
      if (
        (entity.checkpoint.respawnIndex !== 0xff && entity.checkpoint.respawnIndex >= respawnCount) ||
        (entity.checkpoint.prev !== 0xff && entity.checkpoint.prev >= checkpointCount) ||
        (entity.checkpoint.next !== 0xff && entity.checkpoint.next >= checkpointCount)
      ) {
        invalidIds.add(entity.id);
      }
    }
    if (entity.section === 'GOBJ' && entity.routeIndex !== undefined && entity.routeIndex !== 0xffff && entity.routeIndex >= potiCount) {
      invalidIds.add(entity.id);
    }
    if (entity.area) {
      if (
        (entity.area.routeIndex !== 0xff && entity.area.routeIndex >= potiCount) ||
        (entity.area.cameraIndex !== 0xff && entity.area.cameraIndex >= cameraCount) ||
        (entity.area.enemyIndex !== 0xff && entity.area.enemyIndex >= enemyPointCount)
      ) {
        invalidIds.add(entity.id);
      }
    }
    if (entity.camera) {
      if (
        (entity.camera.routeIndex !== 0xff && entity.camera.routeIndex >= potiCount) ||
        (entity.camera.nextCam !== 0xff && entity.camera.nextCam >= cameraCount)
      ) {
        invalidIds.add(entity.id);
      }
    }
  }

  return invalidIds;
}

function createGizmoDragState(
  selection: ViewportTransformSelection,
  axis: GizmoAxis,
  tool: TransformTool,
  clientX: number,
  clientY: number,
  canvas: HTMLCanvasElement,
  viewer: Viewer,
): GizmoDragState | null {
  if (tool === 'rotate' && selection.rotation) return createAngularGizmoDragState(selection, axis, clientX, clientY, canvas, viewer);
  const axisDirection = axisDirectionFor(axis);
  const planePoint = scaleVec3(selection.position, MKW_RENDER_SCALE);
  const cameraForward = getCameraForward(canvas, viewer);
  const planeNormal = getAxisDragPlaneNormal(axisDirection, cameraForward);
  if (!planeNormal) return null;
  const hit = intersectScreenWithPlane(clientX, clientY, canvas, viewer, planePoint, planeNormal);
  if (!hit) return null;
  return {
    kind: 'gizmo',
    mode: 'linear',
    id: selection.id,
    axis,
    position: selection.position,
    axisOrigin: planePoint,
    axisDirection,
    planePoint,
    planeNormal,
    startAxisOffset: dot(subVec3(hit, planePoint), axisDirection),
    rotation: selection.rotation,
    scale: selection.scale,
  };
}

function createCenterGizmoDragState(
  selection: ViewportTransformSelection,
  tool: TransformTool,
  clientX: number,
  clientY: number,
  canvas: HTMLCanvasElement,
  viewer: Viewer,
): GizmoDragState | null {
  const planePoint = scaleVec3(selection.position, MKW_RENDER_SCALE);
  const planeNormal = getCameraForward(canvas, viewer);
  const hit = intersectScreenWithPlane(clientX, clientY, canvas, viewer, planePoint, planeNormal);
  if (!hit) return null;
  if (tool === 'scale' && selection.scale) {
    const startRadius = Math.max(1, Math.hypot(hit.x - planePoint.x, hit.y - planePoint.y, hit.z - planePoint.z));
    return {
      kind: 'gizmo',
      mode: 'uniformScale',
      id: selection.id,
      center: selection.position,
      planeNormal,
      startHit: hit,
      startRadius,
      scale: selection.scale,
    };
  }
  return {
    kind: 'gizmo',
    mode: 'planar',
    id: selection.id,
    position: selection.position,
    planePoint,
    planeNormal,
    startHit: hit,
    rotation: selection.rotation,
    scale: selection.scale,
  };
}

function createPlaneGizmoDragState(
  selection: ViewportTransformSelection,
  plane: GizmoPlane,
  tool: TransformTool,
  clientX: number,
  clientY: number,
  canvas: HTMLCanvasElement,
  viewer: Viewer,
): GizmoDragState | null {
  const planePoint = scaleVec3(selection.position, MKW_RENDER_SCALE);
  const planeNormal = plane === 'xy' ? { x: 0, y: 0, z: 1 } : plane === 'xz' ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const hit = intersectScreenWithPlane(clientX, clientY, canvas, viewer, planePoint, planeNormal);
  if (!hit) return null;
  if (tool === 'scale' && selection.scale) {
    const local = {
      x: (hit.x - planePoint.x) / MKW_RENDER_SCALE,
      y: (hit.y - planePoint.y) / MKW_RENDER_SCALE,
      z: (hit.z - planePoint.z) / MKW_RENDER_SCALE,
    };
    return {
      kind: 'gizmo',
      mode: 'planarScale',
      id: selection.id,
      plane,
      center: selection.position,
      planePoint,
      planeNormal,
      startU: plane === 'xy' || plane === 'xz' ? local.x : local.y,
      startV: plane === 'xy' ? local.y : local.z,
      scale: selection.scale,
    };
  }
  return {
    kind: 'gizmo',
    mode: 'planar',
    id: selection.id,
    position: selection.position,
    planePoint,
    planeNormal,
    startHit: hit,
    rotation: selection.rotation,
    scale: selection.scale,
  };
}

function createAngularGizmoDragState(
  selection: ViewportTransformSelection,
  axis: GizmoAxis,
  clientX: number,
  clientY: number,
  canvas: HTMLCanvasElement,
  viewer: Viewer,
): GizmoDragState | null {
  const center = scaleVec3(selection.position, MKW_RENDER_SCALE);
  const planeNormal = axisDirectionFor(axis);
  const hit = intersectScreenWithPlane(clientX, clientY, canvas, viewer, center, planeNormal);
  if (!hit || !selection.rotation) return null;
  const { x: angleBasisX, y: angleBasisY } = getRotateRingBasis(axis);
  const startAngle = ringAngleForHit(hit, center, angleBasisX, angleBasisY);
  if (startAngle === null) return null;
  return {
    kind: 'gizmo',
    mode: 'angular',
    id: selection.id,
    axis,
    center,
    planeNormal,
    angleBasisX,
    angleBasisY,
    startAngle,
    rotation: selection.rotation,
  };
}

function pickSceneHandle(
  scene: (SceneGfx & { pickEditorHandle?: (normalizedX: number, normalizedY: number) => SceneOverlayPick | null }) | null,
  clientX: number,
  clientY: number,
  canvas: HTMLCanvasElement,
): SceneOverlayPick | null {
  if (!scene?.pickEditorHandle) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const normalizedX = (clientX - rect.left) / rect.width;
  const normalizedY = (clientY - rect.top) / rect.height;
  if (normalizedX < 0 || normalizedX > 1 || normalizedY < 0 || normalizedY > 1) return null;
  return scene.pickEditorHandle(normalizedX, normalizedY);
}

function pickScenePointsInRect(
  scene: (SceneGfx & { pickEditorPointsInRect?: (normalizedX0: number, normalizedY0: number, normalizedX1: number, normalizedY1: number) => string[] }) | null,
  marquee: MarqueeSelectionState,
  canvas: HTMLCanvasElement,
): string[] {
  if (!scene?.pickEditorPointsInRect) return [];
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return [];
  const normalizedX0 = clamp01((marquee.startX - rect.left) / rect.width);
  const normalizedY0 = clamp01((marquee.startY - rect.top) / rect.height);
  const normalizedX1 = clamp01((marquee.currentX - rect.left) / rect.width);
  const normalizedY1 = clamp01((marquee.currentY - rect.top) / rect.height);
  return scene.pickEditorPointsInRect(normalizedX0, normalizedY0, normalizedX1, normalizedY1);
}

function getMarqueeStyle(marquee: MarqueeSelectionState, canvas: HTMLCanvasElement | null) {
  const rect = canvas?.getBoundingClientRect();
  const offsetLeft = rect?.left ?? 0;
  const offsetTop = rect?.top ?? 0;
  const left = Math.min(marquee.startX, marquee.currentX) - offsetLeft;
  const top = Math.min(marquee.startY, marquee.currentY) - offsetTop;
  const width = Math.abs(marquee.currentX - marquee.startX);
  const height = Math.abs(marquee.currentY - marquee.startY);
  return {
    left,
    top,
    width,
    height,
  };
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function pickToGizmoHandle(pick: SceneOverlayPick | null): GizmoHandleKey | null {
  if (!pick) return null;
  if (pick.kind === 'center') return { kind: 'center', id: pick.id };
  if (pick.kind === 'plane') return { kind: 'plane', id: pick.id, plane: pick.plane };
  if (pick.kind === 'axis') return { kind: 'axis', id: pick.id, axis: pick.axis };
  return null;
}

function gizmoHandleEquals(a: GizmoHandleKey | null, b: GizmoHandleKey | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind || a.id !== b.id) return false;
  if (a.kind === 'center') return true;
  if (a.kind === 'plane' && b.kind === 'plane') return a.plane === b.plane;
  if (a.kind === 'axis' && b.kind === 'axis') return a.axis === b.axis;
  return false;
}

function getGizmoLength(position: Vec3, cameraPosition: Vec3 | null, scale?: Vec3): number {
  const scaleLength = scale ? Math.max(scale.x, scale.y, scale.z) * 1.1 : 0;
  const baseLength = Math.max(180, Math.min(900, scaleLength || 260));
  if (!cameraPosition) return baseLength;
  const dx = position.x - cameraPosition.x;
  const dy = position.y - cameraPosition.y;
  const dz = position.z - cameraPosition.z;
  const distance = Math.hypot(dx, dy, dz);
  const distanceLength = Math.max(30, distance * 0.08);
  return Math.max(600, Math.min(1800, Math.max(baseLength, distanceLength)));
}

function getViewerCameraPosition(viewer: Viewer | null): Vec3 | null {
  if (!viewer) return null;
  const world = viewer.camera.worldMatrix;
  return {
    x: world[12] / MKW_RENDER_SCALE,
    y: world[13] / MKW_RENDER_SCALE,
    z: world[14] / MKW_RENDER_SCALE,
  };
}

function hasCameraPositionChanged(next: Vec3 | null, previous: Vec3 | null): boolean {
  if (!next || !previous) return true;
  return Math.hypot(next.x - previous.x, next.y - previous.y, next.z - previous.z) >= 1;
}

function addAxisDelta(vector: Vec3, axis: GizmoAxis, delta: number): Vec3 {
  return {
    x: axis === 'x' ? vector.x + delta : vector.x,
    y: axis === 'y' ? vector.y + delta : vector.y,
    z: axis === 'z' ? vector.z + delta : vector.z,
  };
}

function multiplyAxis(vector: Vec3, axis: GizmoAxis, factor: number): Vec3 {
  return {
    x: axis === 'x' ? vector.x * factor : vector.x,
    y: axis === 'y' ? vector.y * factor : vector.y,
    z: axis === 'z' ? vector.z * factor : vector.z,
  };
}

function axisDirectionFor(axis: GizmoAxis): Vec3 {
  if (axis === 'x') return { x: 1, y: 0, z: 0 };
  if (axis === 'y') return { x: 0, y: 1, z: 0 };
  return { x: 0, y: 0, z: 1 };
}

function getRotateRingBasis(axis: GizmoAxis): { x: Vec3; y: Vec3 } {
  if (axis === 'x') return { x: { x: 0, y: 1, z: 0 }, y: { x: 0, y: 0, z: 1 } };
  if (axis === 'y') return { x: { x: 1, y: 0, z: 0 }, y: { x: 0, y: 0, z: 1 } };
  return { x: { x: 1, y: 0, z: 0 }, y: { x: 0, y: 1, z: 0 } };
}

function scaleVec3(vector: Vec3, scale: number): Vec3 {
  return { x: vector.x * scale, y: vector.y * scale, z: vector.z * scale };
}

function subVec3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function addVec3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function scaleDirection(direction: Vec3, amount: number): Vec3 {
  return { x: direction.x * amount, y: direction.y * amount, z: direction.z * amount };
}

function normalize(vector: Vec3): Vec3 | null {
  const length = Math.hypot(vector.x, vector.y, vector.z);
  if (length < 0.000001) return null;
  return { x: vector.x / length, y: vector.y / length, z: vector.z / length };
}

function ringAngleForHit(hit: Vec3, center: Vec3, basisX: Vec3, basisY: Vec3): number | null {
  const offset = subVec3(hit, center);
  const x = dot(offset, basisX);
  const y = dot(offset, basisY);
  if (Math.hypot(x, y) < 0.0001) return null;
  return Math.atan2(y, x);
}

function normalizeAngle(angle: number): number {
  while (angle <= -Math.PI) angle += Math.PI * 2;
  while (angle > Math.PI) angle -= Math.PI * 2;
  return angle;
}

export function screenToWorldRay(clientX: number, clientY: number, canvas: HTMLCanvasElement, viewer: Viewer): { origin: Vec3; direction: Vec3 } | null {
  const rect = canvas.getBoundingClientRect();
  const inv = mat4.invert(mat4.create(), viewer.camera.clipFromWorldMatrix);
  if (!inv) return null;
  const ray = pickRay(inv, (clientX - rect.left) / rect.width, (clientY - rect.top) / rect.height);
  if (!ray) return null;
  const { origin, direction } = ray;
  return {
    origin: { x: origin[0], y: origin[1], z: origin[2] },
    direction: { x: direction[0], y: direction[1], z: direction[2] },
  };
}

function projectWorldToClient(position: Vec3, canvas: HTMLCanvasElement, viewer: Viewer): { x: number; y: number } | null {
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const clip = vec4.transformMat4(
    vec4.create(),
    vec4.fromValues(position.x * MKW_RENDER_SCALE, position.y * MKW_RENDER_SCALE, position.z * MKW_RENDER_SCALE, 1),
    viewer.camera.clipFromWorldMatrix,
  );
  if (!Number.isFinite(clip[3]) || Math.abs(clip[3]) < 0.00001) return null;
  const ndcX = clip[0] / clip[3];
  const ndcY = clip[1] / clip[3];
  if (!Number.isFinite(ndcX) || !Number.isFinite(ndcY)) return null;
  return {
    x: rect.left + (ndcX * 0.5 + 0.5) * rect.width,
    y: rect.top + (0.5 - ndcY * 0.5) * rect.height,
  };
}

function screenToWorldOnPlane(clientX: number, clientY: number, canvas: HTMLCanvasElement, viewer: Viewer, planeY: number): Vec3 | null {
  const ray = screenToWorldRay(clientX, clientY, canvas, viewer);
  if (!ray || Math.abs(ray.direction.y) < 0.00001) return null;
  const t = (planeY - ray.origin.y) / ray.direction.y;
  if (t < 0) return null;
  return {
    x: ray.origin.x + ray.direction.x * t,
    y: planeY,
    z: ray.origin.z + ray.direction.z * t,
  };
}

function intersectScreenWithPlane(
  clientX: number,
  clientY: number,
  canvas: HTMLCanvasElement,
  viewer: Viewer,
  planePoint: Vec3,
  planeNormal: Vec3,
): Vec3 | null {
  const ray = screenToWorldRay(clientX, clientY, canvas, viewer);
  if (!ray) return null;
  const denominator = dot(ray.direction, planeNormal);
  if (Math.abs(denominator) < 0.00001) return null;
  const distance = dot(subVec3(planePoint, ray.origin), planeNormal) / denominator;
  if (!Number.isFinite(distance) || distance < 0) return null;
  return addVec3(ray.origin, scaleDirection(ray.direction, distance));
}

function getCameraForward(canvas: HTMLCanvasElement, viewer: Viewer): Vec3 {
  const rect = canvas.getBoundingClientRect();
  const centerX = rect.left + rect.width * 0.5;
  const centerY = rect.top + rect.height * 0.5;
  return screenToWorldRay(centerX, centerY, canvas, viewer)?.direction ?? { x: 0, y: 0, z: -1 };
}

function getAxisDragPlaneNormal(axisDirection: Vec3, cameraForward: Vec3): Vec3 | null {
  const forwardComponent = subVec3(cameraForward, scaleDirection(axisDirection, dot(cameraForward, axisDirection)));
  const primary = normalize(forwardComponent);
  if (primary) return primary;

  const up = { x: 0, y: 1, z: 0 };
  const upComponent = subVec3(up, scaleDirection(axisDirection, dot(up, axisDirection)));
  const fallback = normalize(upComponent);
  if (fallback) return fallback;

  return normalize(cross(axisDirection, { x: 0, y: 0, z: 1 })) ?? normalize(cross(axisDirection, { x: 1, y: 0, z: 0 }));
}

/**
 * One mouse delta, applied to whichever camera controller is installed.
 *
 * noclip normally does this by letting `GrabManager` push deltas into `InputManager`, which the
 * controllers read during `update`. The editor turns that off (it also grabbed pointer lock on
 * every click), so the deltas are applied here instead, using the controllers' own formulas.
 */
function applyCameraGesture(viewer: Viewer, mode: CameraGestureMode, dx: number, dy: number, pivot: vec3 | null = null) {
  const controller = viewer.cameraController;
  if (controller instanceof OrthoCameraController) {
    const invertXMult = viewer.inputManager.invertX ? -1 : 1;
    const invertYMult = viewer.inputManager.invertY ? -1 : 1;
    if (mode === 'pan') {
      controller.txVel += (dx * (-10 - Math.min(-controller.z, 0.01))) / -5000;
      controller.tyVel += (dy * (-10 - Math.min(-controller.z, 0.01))) / 5000;
    } else {
      controller.xTarget += (dx / 200) * invertXMult;
      controller.yTarget += (dy / 200) * invertYMult;
    }
    controller.forceUpdate = true;
    return;
  }
  const world = viewer.camera.worldMatrix;
  // Movement per mouse pixel follows the camera speed setting.
  const speed = controller instanceof FPSCameraController ? (controller.getKeyMoveSpeed() ?? 60) * controller.sceneMoveSpeedMult : 24;
  if (mode === 'drive') {
    // Unreal's left-drag: turn about the world up axis and move along the ground.
    const yaw = dx * (-1 / 500) * (viewer.inputManager.invertX ? -1 : 1);
    const eye = vec3.fromValues(world[12], world[13], world[14]);
    const rotation = mat4.fromYRotation(mat4.create(), yaw);
    mat4.multiply(world, rotation, world);
    const forward = vec3.fromValues(-world[8], 0, -world[10]);
    if (vec3.length(forward) > 1e-5) vec3.normalize(forward, forward);
    vec3.scaleAndAdd(eye, eye, forward, -dy * speed * 0.08);
    world[12] = eye[0];
    world[13] = eye[1];
    world[14] = eye[2];
  } else if (mode === 'pan') {
    mat4.translate(world, world, vec3.fromValues(-dx * speed * 0.04, dy * speed * 0.04, 0));
  } else if (mode === 'dolly') {
    mat4.translate(world, world, vec3.fromValues(0, 0, dy * speed * 0.08));
  } else if (mode === 'orbit' && pivot) {
    orbitCameraAround(world, pivot, dx * (-1 / 300), dy * (-1 / 300));
  } else {
    applyDirectCameraLook(viewer, dx, dy);
    return;
  }
  viewer.camera.worldMatrixUpdated();
  if (controller instanceof FPSCameraController) controller.cameraUpdateForced();
}

/** Swings a camera world matrix around `pivot` (scene units): yaw about world up, then pitch. */
function orbitCameraAround(world: mat4, pivot: vec3, yaw: number, pitch: number) {
  const eye = vec3.fromValues(world[12], world[13], world[14]);
  const offset = vec3.sub(vec3.create(), eye, pivot);
  const right = vec3.fromValues(world[0], world[1], world[2]);
  // Pitch is clamped so the camera never flips over the top or under the bottom.
  const currentPitch = Math.asin(Math.max(-1, Math.min(1, -world[9])));
  const pitchDelta = Math.max(-1.45, Math.min(1.45, currentPitch + pitch)) - currentPitch;
  const rotation = mat4.create();
  mat4.rotateY(rotation, rotation, yaw);
  mat4.rotate(rotation, rotation, pitchDelta, right);
  vec3.transformMat4(offset, offset, rotation);
  const orientation = mat4.clone(world);
  orientation[12] = 0;
  orientation[13] = 0;
  orientation[14] = 0;
  mat4.multiply(orientation, rotation, orientation);
  mat4.copy(world, orientation);
  world[12] = pivot[0] + offset[0];
  world[13] = pivot[1] + offset[1];
  world[14] = pivot[2] + offset[2];
}

/** One wheel notch of forward/back movement, scaled to the free camera's own move speed. */
const WHEEL_DOLLY_STEPS_PER_NOTCH = 12;

function dollyFreeCamera(viewer: Viewer, steps: number, fast: boolean) {
  const controller = viewer.cameraController;
  if (!(controller instanceof FPSCameraController)) return;
  const speed = controller.getKeyMoveSpeed() ?? 60;
  const amount = steps * speed * WHEEL_DOLLY_STEPS_PER_NOTCH * (fast ? 4 : 1) * controller.sceneMoveSpeedMult;
  mat4.translate(viewer.camera.worldMatrix, viewer.camera.worldMatrix, vec3.fromValues(0, 0, -amount));
  viewer.camera.worldMatrixUpdated();
  controller.cameraUpdateForced();
}

function applyDirectCameraLook(viewer: Viewer, dx: number, dy: number) {
  const invertXMult = viewer.inputManager.invertX ? -1 : 1;
  const invertYMult = viewer.inputManager.invertY ? -1 : 1;
  const yaw = dx * (-1 / 500) * invertXMult;
  const pitch = dy * (-1 / 500) * invertYMult;
  const viewUp = vec3.create();
  getMatrixAxisY(viewUp, viewer.camera.viewMatrix);
  mat4.rotate(viewer.camera.worldMatrix, viewer.camera.worldMatrix, yaw, viewUp);
  mat4.rotate(viewer.camera.worldMatrix, viewer.camera.worldMatrix, pitch, vec3.fromValues(1, 0, 0));
  viewer.camera.worldMatrixUpdated();
}

function getCameraSmokeSignature(viewer: Viewer): string {
  const matrix = viewer.camera.worldMatrix;
  return [matrix[0], matrix[1], matrix[2], matrix[4], matrix[5], matrix[6], matrix[8], matrix[9], matrix[10], matrix[12], matrix[13], matrix[14]]
    .map((value) => value.toFixed(4))
    .join(',');
}

function sampleViewportState(canvas: HTMLCanvasElement): 'blank' | 'nonblank' | null {
  const gl = canvas.getContext('webgl2');
  if (!gl) return null;
  const width = gl.drawingBufferWidth;
  const height = gl.drawingBufferHeight;
  if (width < 32 || height < 32) return null;

  const x0 = Math.max(0, Math.floor(width * 0.12));
  const x1 = Math.min(width, Math.floor(width * 0.7));
  const y0 = Math.max(0, Math.floor(height * 0.22));
  const y1 = Math.min(height, Math.floor(height * 0.78));
  const sampleWidth = Math.max(1, x1 - x0);
  const sampleHeight = Math.max(1, y1 - y0);
  const rgba = new Uint8Array(sampleWidth * sampleHeight * 4);
  gl.readPixels(x0, y0, sampleWidth, sampleHeight, gl.RGBA, gl.UNSIGNED_BYTE, rgba);

  let count = 0;
  let sum = 0;
  let sumSq = 0;
  let nonDark = 0;
  const colors = new Set<string>();
  for (let y = 0; y < sampleHeight; y += 4) {
    for (let x = 0; x < sampleWidth; x += 4) {
      const offset = (y * sampleWidth + x) * 4;
      const r = rgba[offset];
      const g = rgba[offset + 1];
      const b = rgba[offset + 2];
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sum += luma;
      sumSq += luma * luma;
      count++;
      if (luma > 28) nonDark++;
      if (colors.size < 4096) colors.add(`${r >> 3},${g >> 3},${b >> 3}`);
    }
  }

  const mean = sum / Math.max(1, count);
  const variance = sumSq / Math.max(1, count) - mean * mean;
  const channelStdDev = Math.sqrt(Math.max(0, variance));
  const nonDarkRatio = nonDark / Math.max(1, count);
  return colors.size >= 64 && channelStdDev >= 8 && nonDarkRatio >= 0.005 ? 'nonblank' : 'blank';
}

function makeLocalDataFetcher(commonArchiveUrl?: string | null): DataFetcher {
  return {
    fetchData: async (path: string) => {
      const url = commonArchiveUrl && path === 'MarioKartWii/Race/Common.szs' ? commonArchiveUrl : buildPublicAssetUrl(`data/${path}`);
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Failed to load renderer data ${path}: ${response.status}`);
      return new ArrayBufferSlice(await response.arrayBuffer()) as never;
    },
  } as unknown as DataFetcher;
}
