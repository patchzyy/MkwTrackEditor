
// Mario Kart Wii

import * as Viewer from '../viewer.js';
import * as UI from '../ui.js';
import * as BRRES from '../rres/brres.js';
import { ArchivePlayback } from './ArchivePlayback.js';
import * as U8 from '../rres/u8.js';
import * as GX_Texture from '../gx/gx_texture.js';
import * as Yaz0 from '../Common/Compression/Yaz0.js';

import { assert, readString, hexzero, assertExists } from '../util.js';
import ArrayBufferSlice from '../ArrayBufferSlice.js';
import { mat4, quat, vec3, vec4, type ReadonlyVec3 } from 'gl-matrix';
import { RRESTextureHolder, MDL0Model, MDL0ModelInstance, RRESFogSettings, editorFrameClock, type EditorMaterialAnimationBinding } from '../rres/render.js';
import {
    EditorSurfacePicker,
    normalizeEditorArchivePath,
    type EditorSurfaceHighlightDraw,
    type EditorSurfaceHighlightRequest,
    type EditorSurfaceInstance,
    type EditorSurfacePickResult,
} from './EditorSurfacePicker.js';
import { EditorOverlayRenderer, type ProjectedPoint } from './EditorOverlayRenderer.js';
import {
    brightenOverlayColor,
    editorInvalidColor,
    editorLineStyles,
    editorMarkerStyles,
    editorSelectionColor,
    editorWarningColor,
    lineKindForSection,
    markerDistanceScale,
    markerKindForSection,
    type EditorLineKind,
    type EditorMarkerKind,
    type OverlayRgba,
} from './EditorOverlayStyle.js';
import AnimationController from '../AnimationController.js';
import { ColorKind, fillSceneParamsDataOnTemplate, GXRenderHelperGfx } from '../gx/gx_render.js';
import { setAttachmentStateSimple } from '../gfx/helpers/GfxMegaStateDescriptorHelpers.js';
import { GfxDevice, GfxFrontFaceMode, GfxBlendMode, GfxBlendFactor } from '../gfx/platform/GfxPlatform.js';
import { computeModelMatrixSRT, computeModelMatrixS, MathConstants } from '../MathHelpers.js';
import { SceneContext, GraphObjBase, SceneLoadProgress } from '../SceneBase.js';
import { EggLightManager, parseBLIGHT } from '../rres/Egg.js';
import { GfxRendererLayer, GfxRenderInstList, GfxRenderInstManager } from '../gfx/render/GfxRenderInstManager.js';
import { CameraController } from '../Camera.js';
import { makeBackbufferDescSimple, standardFullClearRenderPassDescriptor } from '../gfx/helpers/RenderGraphHelpers.js';
import { GfxrAttachmentSlot } from '../gfx/render/GfxRenderGraph.js';
import { BFG, EggDrawPathBloom, EggDrawPathDOF, getBFGFogSettings, parseBBLM, parseBDOF, parseBFG } from './PostEffect.js';
import { BTI, BTIData } from '../Common/JSYSTEM/JUTTexture.js';
import { GXMaterialHacks } from '../gx/gx_material.js';
import { Cyan, Green, Magenta, Red, White, Yellow, colorNewFromRGBA, type Color } from '../Color.js';
import { DebugDrawFlags } from '../gfx/helpers/DebugDraw.js';
import { PlaytestKartRenderer } from './PlaytestKart.js';
import { ObjectEffects } from './ObjectEffects.js';
import { pickRay } from '../../../../src/lib/pickRay.js';
import { parseKcl } from '../../../../src/lib/kcl.js';
import { yieldToHost } from '../../../../src/lib/trackLoadProgress.js';
import {
    CarAController, CarTgeController, CrabController, DossunNormalController, DossunSyuukaiController, DossunTsuibiController,
    DossunYokoMoveController, ITEMBOX_HEIGHT, ITEMBOX_SCALE, ItemboxController, ItemboxFController, ItemboxLineController, ItemboxSinController,
    ItemboxWController, KuriboController, PenguinController, SanboController, WoodboxController, FloatingController, HeyhoShipController,
    Ship64Controller, type FloatingKind, type HeyhoBallController, type AnimState, type Basis as RouteBasis, type FloorProbe, type RoutedPose,
    type MotionController, type MotionKart,
} from '../../../../src/lib/routeMotion/objects.js';
import choropuClips from '../../../../src/lib/routeMotion/choropu.brres?url&inline';
import type { PlaytestKartState, PlaytestObjectPose, PlaytestRuntime } from '../../../../src/lib/playtest/types.js';
import { createKclFloorProbe, MotionTimeline, poseMatrix, railFromRoute } from '../../../../src/lib/routeMotion/preview.js';
import { motionKart } from '../../../../src/lib/routeMotion/kart.js';
import { PAKKUN_RANGE, PAKKUN_RECOVERY, pakkunClip, pakkunHead } from '../../../../src/lib/routeMotion/pakkun.js';
import { MushroomController } from '../../../../src/lib/routeMotion/mushroom.js';
import { auroraHeight, fireballCount, FireSnakeController, RotorController } from '../../../../src/lib/routeMotion/factory.js';
import { PressController } from '../../../../src/lib/routeMotion/press.js';
import { CataquackController, ChompController } from '../../../../src/lib/routeMotion/pursuit.js';
import { placePreviewBikePart } from '../../../../src/lib/playtest/previewBike.js';
import { MineCartController, WigglerController, wigglerModels, type MovingGroup } from '../../../../src/lib/routeMotion/groups.js';
import { BatController, FlockController, HerdController, LiftController, MotionRandom } from '../../../../src/lib/routeMotion/flocks.js';
import { HoppingChompController, RollingChompController, RollingController, VolcanoController } from '../../../../src/lib/routeMotion/hazards.js';
import { BackgroundBooController, CruiserController, MoleController, MonteController, RingController, SkierController, SunController, SwimController } from '../../../../src/lib/routeMotion/scenery.js';
import { s16, v3 as routeVec, type Rail, type V3 as RouteV3 } from '../../../../src/lib/routeMotion/rail.js';
import type { PlaytestKartPose } from '../../../../src/lib/playtest/kartAnimation.js';
import { AABB } from '../Geometry.js';
import {
    EditorMeshPicker,
    type EditorMeshBounds,
    type EditorMeshGranularity,
    type EditorMeshHighlightOutline,
    type EditorMeshPickResult,
    type EditorMeshSource,
    type EditorMeshTargetRef,
    type EditorMeshTransformInput,
} from './EditorMeshPicker.js';
import { collectOutlineEdges, type OutlineMesh } from '../../../../src/lib/meshPick.js';

/** One BRRES the scene renders as course geometry. Reported to the editor's Visual mode. */
export interface EditorSceneModelInfo {
    archivePath: string;
    modelName: string;
    kind: 'course' | 'skybox' | 'imported';
    visible: boolean;
    materialCount: number;
    shapeCount: number;
    nodeCount: number;
}

/** One animation inside a loaded BRRES, and whether the renderer is currently playing it. */
export interface EditorAnimationInfo {
    kind: 'srt0' | 'pat0' | 'clr0' | 'chr0' | 'vis0' | 'shp0' | 'scn0';
    name: string;
    duration: number;
    loopMode: number;
    enabled: boolean;
    supported: boolean;
}

interface ObjFlowObj {
    name: string;
    resources: string;
    collisionRadius: number;
    collisionHeight: number;
}

interface EditorOverlayPoint {
    id: string;
    section: string;
    position: { x: number; y: number; z: number; };
    markerText?: string;
    specialColor?: 'bulletBillCantStop';
    /** Per-item RGB override (0..1). Used to colour path points by their group. */
    color?: [number, number, number];
    /** Marker kind; decides shape, size and colour. Defaults from `section`. */
    kind?: EditorMarkerKind;
    /** Facing (game space, any length) for directional markers: start, respawn, camera. */
    facing?: { x: number; y: number; z: number; };
    /** KMP GOBJ index. An object whose model is on screen shows the model, not a marker. */
    objectIndex?: number;
    selected: boolean;
    hovered: boolean;
    invalid: boolean;
}

interface EditorOverlayLine {
    id: string;
    section: string;
    /** Per-line RGB override (0..1). Used to colour path segments by their group. */
    color?: [number, number, number];
    /** Alpha for the colour override; defaults to the line kind's. */
    alpha?: number;
    /** Line style; defaults from `section`. */
    kind?: EditorLineKind;
    /** Overrides the line kind's mid-segment direction arrow. */
    arrow?: boolean | 'curve';
    /** Part of the selection's route: drawn a little stronger. */
    selected?: boolean;
    a: { x: number; y: number; z: number; };
    b: { x: number; y: number; z: number; };
}

interface EditorOverlayAxis {
    ownerId: string;
    axis: 'x' | 'y' | 'z';
    a: { x: number; y: number; z: number; };
    b: { x: number; y: number; z: number; };
    hovered: boolean;
    active: boolean;
}

interface EditorOverlayPlane {
    ownerId: string;
    plane: 'xy' | 'xz' | 'yz';
    a: { x: number; y: number; z: number; };
    b: { x: number; y: number; z: number; };
    c: { x: number; y: number; z: number; };
    d: { x: number; y: number; z: number; };
    hovered: boolean;
    active: boolean;
}

interface EditorOverlayCenterHandle {
    ownerId: string;
    position: { x: number; y: number; z: number; };
    hovered: boolean;
    active: boolean;
}

interface EditorOverlayCheckpointEndpoint {
    id: string;
    side: 'left' | 'right';
    position: { x: number; y: number; z: number; };
}

interface EditorOverlayCollisionTriangle {
    a: { x: number; y: number; z: number; };
    b: { x: number; y: number; z: number; };
    c: { x: number; y: number; z: number; };
    typeIndex: number;
}

interface EditorOverlayCheckpointWall {
    id: string;
    left: { x: number; y: number; z: number; };
    right: { x: number; y: number; z: number; };
    topY: number;
    /** 3D checkpoint gate (left-bottom, right-bottom, right-top, left-top); replaces the wall. */
    corners?: { x: number; y: number; z: number; }[];
    /** Lap line (type 0) or key checkpoint (type > 0) draw stronger than plain ones. */
    variant?: 'normal' | 'key' | 'lap';
    hovered?: boolean;
    selected: boolean;
    invalid: boolean;
}

interface EditorOverlayAreaVolume {
    id: string;
    shape: number;
    position: { x: number; y: number; z: number; };
    rotation: { x: number; y: number; z: number; };
    scale: { x: number; y: number; z: number; };
    selected: boolean;
    hovered: boolean;
    invalid: boolean;
}

interface EditorOverlayObjectBounds {
    id: string;
    objectIndex: number;
    objectId: number;
    position: { x: number; y: number; z: number; };
    rotation: { x: number; y: number; z: number; };
    scale: { x: number; y: number; z: number; };
}

interface EditorOverlayStartSlot {
    ownerId: string;
    slotIndex: number;
    position: { x: number; y: number; z: number; };
    rotation: { x: number; y: number; z: number; };
    selected: boolean;
    hovered: boolean;
}

/**
 * The player kart during a playtest session. Position is in game units (the scene applies its
 * own 0.1 scale); rotation is the unit quaternion the physics runtime reports.
 */
export interface EditorPlaytestKart {
    inventory?: PlaytestKartState;
    readObjectPose?: PlaytestRuntime['readObjectPose'];
    raceFrame: number;
    position: { x: number; y: number; z: number; };
    rotation: { x: number; y: number; z: number; w: number; };
    /** The animated pose, when {@link MarioKartWiiRenderer.setPlaytestKartModel} loaded a kart. */
    pose?: PlaytestKartPose | null;
}

interface EditorOverlayFillBetweenPreview {
    position: { x: number; y: number; z: number; };
    index: number;
}

interface EditorOverlayRouteDeviationSegment {
    id: string;
    /** `ENPT`/`ITPT` for route width, `CKPT` for the quad between two checkpoints. */
    section: string;
    /** Per-quad RGB override (0..1), so path groups keep their colour. */
    color?: [number, number, number];
    aLeft: { x: number; y: number; z: number; };
    aRight: { x: number; y: number; z: number; };
    bLeft: { x: number; y: number; z: number; };
    bRight: { x: number; y: number; z: number; };
    selected: boolean;
    hovered: boolean;
}

interface EditorOverlayCameraGizmo {
    id: string;
    /** CAME entry index. */
    index: number;
    type: number;
    position: { x: number; y: number; z: number; };
    rotation: { x: number; y: number; z: number; };
    viewStart: { x: number; y: number; z: number; };
    viewEnd: { x: number; y: number; z: number; };
    zoomStart: number;
    zoomEnd: number;
    /** Resolved POTI route polyline, when the camera has one. */
    routePoints: Array<{ x: number; y: number; z: number; }>;
    routeIndex: number;
    selected: boolean;
    hovered: boolean;
    label: string;
    /** Position of this camera in the opening chain, 1-based; 0 when it is not part of it. */
    openingOrder: number;
}

interface EditorOverlayCameraChainLink {
    from: { x: number; y: number; z: number; };
    to: { x: number; y: number; z: number; };
    order: number;
}

interface EditorOverlayMeshHighlight {
    /** The target's shapes; their silhouette is picked against the camera every frame. */
    outlines: EditorMeshHighlightOutline[];
    selected: boolean;
}

type EditorOverlayGravityRgba = [number, number, number, number];
type EditorOverlayVec = { x: number; y: number; z: number; };

/** Gravity field overlay (AREA type 11), built by src/lib/gravityField.ts in game units. */
interface EditorOverlayGravity {
    lines: Array<{ a: EditorOverlayVec; b: EditorOverlayVec; color: EditorOverlayGravityRgba; }>;
    triangles: Array<{ a: EditorOverlayVec; b: EditorOverlayVec; c: EditorOverlayVec; color: EditorOverlayGravityRgba; }>;
    /** Polylines gravity flows along; arrowheads are animated along them. */
    flows: Array<{ points: EditorOverlayVec[]; color: EditorOverlayGravityRgba; arrowSize: number; phase: number; }>;
    labels: Array<{ position: EditorOverlayVec; text: string; color: EditorOverlayGravityRgba; }>;
}

/** A gravity flow converted once to scene units, animated every frame. */
interface PreparedGravityFlow {
    points: vec3[];
    /** Cumulative length at each point (scene units). */
    distances: number[];
    color: Color;
    arrowSize: number;
    phase: number;
    heads: number;
}

/** The gravity overlay converted once to scene units and colours. */
interface PreparedGravityOverlay {
    lines: Array<{ a: vec3; b: vec3; color: Color; }>;
    triangles: Array<{ a: vec3; b: vec3; c: vec3; color: Color; }>;
    flows: PreparedGravityFlow[];
    labels: Array<{ position: vec3; text: string; color: Color; }>;
}

/** Milliseconds an arrowhead takes to travel a gravity flow line. */
const editorGravityFlowPeriodMs = 1800;

interface EditorOverlayData {
    tool: 'translate' | 'rotate' | 'scale';
    points: EditorOverlayPoint[];
    lines: EditorOverlayLine[];
    centerHandle: EditorOverlayCenterHandle | null;
    axes: EditorOverlayAxis[];
    planes: EditorOverlayPlane[];
    checkpointEndpoints: EditorOverlayCheckpointEndpoint[];
    collisionTriangles: EditorOverlayCollisionTriangle[];
    checkpointWalls: EditorOverlayCheckpointWall[];
    areaVolumes: EditorOverlayAreaVolume[];
    objectBounds: EditorOverlayObjectBounds[];
    startSlots: EditorOverlayStartSlot[];
    fillBetweenPreview: EditorOverlayFillBetweenPreview[];
    routeDeviationSegments: EditorOverlayRouteDeviationSegment[];
    cameraGizmos?: EditorOverlayCameraGizmo[];
    cameraChainLinks?: EditorOverlayCameraChainLink[];
    gravity?: EditorOverlayGravity;
}

type EditorViewMode = 'normal' | 'dev' | 'topdown' | 'ortho' | 'front' | 'side';
type EditorLitOverride = 'lit' | 'unlit' | 'wireframe';
type EditorDOFMode = 'full' | 'reduced' | 'off';
type EditorMode = 'kmp' | 'camera' | 'model' | 'visual';

type EditorOverlayPick =
    | { kind: 'point'; id: string; }
    | { kind: 'center'; id: string; }
    | { kind: 'plane'; id: string; plane: 'xy' | 'xz' | 'yz'; }
    | { kind: 'axis'; id: string; axis: 'x' | 'y' | 'z'; }
    | { kind: 'checkpointEndpoint'; id: string; side: 'left' | 'right'; }
    | { kind: 'cameraViewPoint'; id: string; which: 'start' | 'end'; };

const fallbackMaterialHacks: GXMaterialHacks = {
    lightingFudge: (p) => `(0.5 * (${p.ambSource} + 0.2) * ${p.matSource})`,
};

const emptyEditorOverlayData: EditorOverlayData = { tool: 'translate', points: [], lines: [], centerHandle: null, axes: [], planes: [], checkpointEndpoints: [], collisionTriangles: [], checkpointWalls: [], areaVolumes: [], objectBounds: [], startSlots: [], fillBetweenPreview: [], routeDeviationSegments: [], cameraGizmos: [], cameraChainLinks: [] };
const editorOverlayLineOptions = { flags: DebugDrawFlags.DepthTint };
const editorOverlayPointOptions = { flags: DebugDrawFlags.DepthTint };
const editorOverlayAxisOptions = { flags: DebugDrawFlags.DepthTint };
const editorOverlayCollisionOptions = { flags: DebugDrawFlags.DepthTint };
const editorOverlayAreaUnitBox = new AABB(-1, -1, -1, 1, 1, 1);
// airblock is an invisible 200-unit cube whose pivot is centered on its bottom face. The same
// compact volume is a useful last-resort handle for any other object whose model failed to load.
const editorOverlayFallbackObjectBox = new AABB(-100, 0, -100, 100, 200, 100);
const editorOverlayPlaneColors = {
    xy: colorNewFromRGBA(1.0, 0.85, 0.2, 0.18),
    xz: colorNewFromRGBA(0.95, 0.35, 0.9, 0.18),
    yz: colorNewFromRGBA(0.35, 0.95, 1.0, 0.18),
};
const rotateAxisRight = {
    x: vec3.fromValues(0, 1, 0),
    y: vec3.fromValues(1, 0, 0),
    z: vec3.fromValues(1, 0, 0),
};
const rotateAxisUp = {
    x: vec3.fromValues(0, 0, 1),
    y: vec3.fromValues(0, 0, 1),
    z: vec3.fromValues(0, 1, 0),
};
const editorOverlayAxisColors = new Map<'x' | 'y' | 'z', Color>([
    ['x', Red],
    ['y', Green],
    ['z', Cyan],
]);

/** Hovered mesh or object: a quiet light outline. Selection uses `editorSelectionColor`. */
const editorHoverOutlineColor: OverlayRgba = [1.0, 1.0, 1.0, 0.5];
const editorCheckpointLapColor: OverlayRgba = [0.98, 0.98, 1.0, 1];
const editorCheckpointKeyColor: OverlayRgba = [0.5, 0.74, 1.0, 1];
/** Most outline lines drawn per frame across every hover/selection highlight. */
const editorOutlineMaxLines = 40000;
/** Maximum length of the drawn camera frustum, in scene units (the scene renders at 0.1x game units). */
const editorCameraFrustumLength = 700;
const editorCameraFrustumMinLength = 120;

function getCollisionOverlayColor(typeIndex: number, solid: boolean): Color {
    const alphaScale = solid ? 5.0 : 1.0;
    if ([0, 1, 2, 3, 4, 5, 9, 23].includes(typeIndex))
        return colorNewFromRGBA(0.32, 0.85, 0.47, Math.min(0.7, 0.11 * alphaScale));
    if ([6, 7, 8, 19].includes(typeIndex))
        return colorNewFromRGBA(0.89, 0.77, 0.25, Math.min(0.72, 0.16 * alphaScale));
    if ([10, 12, 13, 14, 15, 20, 25, 30, 31].includes(typeIndex))
        return colorNewFromRGBA(1.0, 0.36, 0.36, Math.min(0.68, 0.12 * alphaScale));
    if (typeIndex === 16)
        return colorNewFromRGBA(0.71, 0.55, 1.0, Math.min(0.76, 0.18 * alphaScale));
    if (typeIndex === 17)
        return colorNewFromRGBA(0.37, 0.84, 1.0, Math.min(0.76, 0.18 * alphaScale));
    if ([24, 26, 27].includes(typeIndex))
        return colorNewFromRGBA(0.96, 0.63, 0.30, Math.min(0.7, 0.14 * alphaScale));
    return colorNewFromRGBA(0.37, 0.84, 1.0, Math.min(0.55, 0.08 * alphaScale));
}

class ObjFlow {
    public objects: ObjFlowObj[] = [];

    constructor(buffer: ArrayBufferSlice) {
        const view = buffer.createDataView();

        const count = view.getUint16(0x00);
        let idx = 0x02;
        for (let i = 0; i < count; i++, idx += 0x74) {
            const objectId = view.getUint16(idx + 0x00);
            const name = readString(buffer, idx + 0x02, 0x20);
            const resources = readString(buffer, idx + 0x22, 0x40);
            this.objects[objectId] = { name, resources, collisionRadius: view.getInt16(idx + 0x6C), collisionHeight: view.getInt16(idx + 0x6E) };
        }
    }
}

class CommonCache {
    public objFlow: ObjFlow;
    public mounts: U8.U8Archive[];
    private filesByBaseName = new Map<string, ArrayBufferSlice>();

    constructor(public commonArc: U8.U8Archive, extraArcs: U8.U8Archive[] = []) {
        this.mounts = [commonArc, ...extraArcs];
        // Parse ObjFlow.bin
        this.objFlow = new ObjFlow(assertExists(this.commonArc.findFileData(`./ObjFlow.bin`)));
        for (let i = 0; i < this.mounts.length; i++)
            this.indexArchiveBaseNames(this.mounts[i].root);
    }

    public findFileData(path: string): ArrayBufferSlice | null {
        const normalizedBaseName = path.split('/').pop()?.toLowerCase() ?? path.toLowerCase();
        for (let i = 0; i < this.mounts.length; i++) {
            const file = this.mounts[i].findFileData(path);
            if (file !== null)
                return file;
        }
        return this.filesByBaseName.get(normalizedBaseName) ?? null;
    }

    private indexArchiveBaseNames(dir: U8.U8Dir): void {
        for (let i = 0; i < dir.files.length; i++) {
            const baseName = dir.files[i].name.toLowerCase();
            if (!this.filesByBaseName.has(baseName))
                this.filesByBaseName.set(baseName, dir.files[i].buffer);
        }
        for (let i = 0; i < dir.subdirs.length; i++)
            this.indexArchiveBaseNames(dir.subdirs[i]);
    }

    public destroy(device: GfxDevice) {
    }
}

function getObjFlowResourceNames(obj: ObjFlowObj): string[] {
    return obj.resources
        .split(/[\s,;]+/)
        .map((resource) => resource.trim())
        .filter((resource) => resource.length > 0 && resource !== '-')
        .map((resource) => {
            const baseName = resource.split('/').pop() ?? resource;
            return /\.[a-z0-9]+$/i.test(baseName) ? baseName : `${baseName}.brres`;
        });
}

/**
 * Local addition for the track editor: a cooperative scene build.
 *
 * `createSceneFromU8Archive` parses a dozen BRRES archives, uploads their textures and spawns
 * every KMP object. Run in one go that is several seconds of blocked main thread with nothing on
 * screen. `SceneBuildReporter` splits it into steps that report what they are doing and hand the
 * browser a chance to paint in between.
 *
 * The bar is shared with the worker that read the archive, so the fractions here are already
 * offsets into the whole job: `SCENE_PHASE_START` is where reading finished.
 */
const SCENE_PHASE_START = 0.45;

/** Yields on a time budget: after *every* object a 900-object track would take 900 frames. */
class SceneBuildReporter {
    private lastYield: number = this.now();

    constructor(private readonly onProgress: ((progress: SceneLoadProgress) => void) | undefined, private readonly budgetMs: number = 8) {}

    /** `fraction` is 0..1 through the scene build; it is rescaled onto the shared bar. */
    public report(stage: string, label: string, fraction: number, detail?: string): void {
        if (this.onProgress === undefined)
            return;
        const clamped = Math.max(0, Math.min(1, fraction));
        this.onProgress({ stage, label, detail, fraction: SCENE_PHASE_START + clamped * (1 - SCENE_PHASE_START) });
    }

    /** Has this step been running longer than one frame's worth of work? */
    public yieldDue(): boolean {
        return this.onProgress !== undefined && this.now() - this.lastYield >= this.budgetMs;
    }

    /** Yields unconditionally; for the boundaries between genuinely heavy steps. */
    public async yieldNow(): Promise<void> {
        if (this.onProgress === undefined) {
            // Nobody is watching (a headless or scripted build): do not pay for frames.
            this.lastYield = this.now();
            return;
        }
        await yieldToHost();
        this.lastYield = this.now();
    }

    private now(): number {
        return typeof performance !== 'undefined' ? performance.now() : Date.now();
    }
}

class ModelCache {
    public rresCache = new Map<string, BRRES.RRES>();
    /**
     * Models by name. Two archives can carry a model of the same name (an imported course model is
     * called `course` too), in which case the last one loaded wins here; editor code that knows
     * the archive goes through `findModel` / `modelsByRRES` instead.
     */
    public modelCache = new Map<string, MDL0Model>();
    /** Editor extension: the models each parsed archive produced, by name. */
    public modelsByRRES = new Map<BRRES.RRES, Map<string, MDL0Model>>();
    /** Editor extension: the `rresCache` key (archive path) each model was loaded from. */
    public modelArchivePath = new Map<MDL0Model, string>();

    public ensureRRES(device: GfxDevice, renderer: MarioKartWiiRenderer, path: string, buffer: ArrayBufferSlice | null): BRRES.RRES {
        if (!this.rresCache.has(path)) {
            if (buffer === null)
                throw new Error(`Missing BRRES resource ${path}`);
            const rres = BRRES.parse(buffer);
            renderer.textureHolder.addRRESTextures(device, rres);
            this.rresCache.set(path, rres);

            const cache = renderer.renderHelper.renderInstManager.gfxRenderCache;
            const models = new Map<string, MDL0Model>();
            for (let i = 0; i < rres.mdl0.length; i++) {
                const mdl0Model = new MDL0Model(device, cache, rres.mdl0[i], renderer.materialHacks);
                this.modelCache.set(rres.mdl0[i].name, mdl0Model);
                models.set(rres.mdl0[i].name, mdl0Model);
                this.modelArchivePath.set(mdl0Model, path);
            }
            this.modelsByRRES.set(rres, models);
        }

        return this.rresCache.get(path)!;
    }

    /** The `rresCache` key matching `archivePath`, compared without case or a leading `./`. */
    public findArchiveKey(archivePath: string): string | null {
        if (this.rresCache.has(archivePath))
            return archivePath;
        const wanted = normalizeEditorArchivePath(archivePath);
        for (const key of this.rresCache.keys())
            if (normalizeEditorArchivePath(key) === wanted)
                return key;
        return null;
    }

    /** Editor extension: a model by archive and name; falls back to the name alone. */
    public findModel(archivePath: string, modelName: string): MDL0Model | null {
        const key = this.findArchiveKey(archivePath);
        const rres = key !== null ? this.rresCache.get(key) : undefined;
        const model = rres !== undefined ? this.modelsByRRES.get(rres)?.get(modelName) : undefined;
        return model ?? this.modelCache.get(modelName) ?? null;
    }

    public destroy(device: GfxDevice): void {
        for (const v of this.modelCache.values())
            v.destroy(device);
    }
}

interface BaseObject extends GraphObjBase {
    visible: boolean;
    modelMatrix: mat4;
    setVertexColorsEnabled(v: boolean): void;
    setTexturesEnabled(v: boolean): void;
    bindLightSetting(lightSetting: BRRES.LightSetting): void;
}

function getModelInstances(baseObj: BaseObject): MDL0ModelInstance[] {
    if (baseObj instanceof GobjPreviewRenderer)
        return baseObj.getModelInstances();
    else if (baseObj instanceof CourseBGRenderer)
        return [baseObj.modelInstance];
    else if (baseObj instanceof EditorImportedModelRenderer)
        return [baseObj.modelInstance];
    else if (baseObj instanceof EditorStartPreviewRenderer)
        return [...baseObj.kartInstances, baseObj.driverInstance];
    else if (baseObj instanceof PlaytestKartRenderer)
        return baseObj.getModelInstances();
    else if (baseObj instanceof MDL0ModelInstance)
        return [baseObj];
    else
        throw "Object's class does not have a known model instance.";
}

class MarioKartWiiRenderer {
    public renderHelper: GXRenderHelperGfx;
    private renderInstListMain = new GfxRenderInstList();
    public clearRenderPassDescriptor = standardFullClearRenderPassDescriptor;
    public enablePostProcessing = true;
    public wireframe = false;

    public textureHolder = new RRESTextureHolder();
    public animationController = new AnimationController(60);

    public eggBloom: EggDrawPathBloom | null = null;
    public eggDOF: EggDrawPathDOF | null = null;
    public eggLightManager: EggLightManager | null = null;
    /** `posteffect/posteffect.bfg`, the course fog table. Null when the track ships without one. */
    public eggFog: BFG | null = null;
    private eggFogPreset = 0;
    private editorFogEnabled = true;
    /**
     * The settings object handed to every model instance. Its *identity* is the change signal —
     * `MDL0ModelInstance.setFogSettings` returns immediately when it has seen this object — so it
     * is rebuilt only when the fog table, the preset or the enable flag changes, never per frame.
     */
    private eggFogSettings: RRESFogSettings | null = null;
    public baseObjects: BaseObject[] = [];
    public readonly objectEffects = new ObjectEffects();
    public modelCache = new ModelCache();
    public materialHacks?: GXMaterialHacks;
    private editorOverlayData: EditorOverlayData = emptyEditorOverlayData;
    private editorHelpersVisible = true;
    private editorGravityOverlay: PreparedGravityOverlay | null = null;
    private editorOverlayTimeMs = 0;
    private editorStartPreviewObjects: EditorStartPreviewRenderer[] = [];
    /** The player kart while a playtest session is running; hidden the rest of the time. */
    private editorPlaytestKartObject: EditorStartPreviewRenderer | null = null;
    /** The animated retail driver + vehicle for the playtest; the static dummy is the fallback. */
    private editorPlaytestKartRenderer: PlaytestKartRenderer | null = null;
    private itemState?: PlaytestKartState;
    private readonly itemModels = new Map<string, MDL0ModelInstance[] | null>();
    private editorPlaytestCameraWorld = mat4.create();
    private raceFrame: number | null = null;
    private motionClock: MotionTimeline<MotionController> | null = null;
    private attackBoundsIndex: number | null = null;
    public setupRandom = new MotionRandom();
    private get editorPlaytestActive(): boolean { return this.raceFrame !== null; }
    private editorViewMode: EditorViewMode = 'normal';
    private editorOverlayScratchA = vec3.create();
    private editorOverlayScratchB = vec3.create();
    private editorOverlayScratchC = vec3.create();
    private editorOverlayScratchD = vec3.create();
    private editorOverlayScratchE = vec3.create();
    private editorOverlayScratchF = vec3.create();
    private editorOverlayScratchG = vec3.create();
    private editorOverlayScratchH = vec3.create();
    private editorOverlayScratchClip = vec4.create();
    private editorOverlayClipFromWorldMatrix = mat4.create();
    private editorOverlayViewportWidth = 1;
    private editorOverlayViewportHeight = 1;
    private editorOverlayScratchMatrix = mat4.create();
    private editorDOFMode: EditorDOFMode = 'off';
    private editorMode: EditorMode = 'kmp';
    private editorMeshPicker: EditorMeshPicker | null = null;
    private editorMeshHighlights: EditorOverlayMeshHighlight[] = [];
    private editorSurfacePicker = new EditorSurfacePicker();
    private editorSurfaceHighlightRequests: EditorSurfaceHighlightRequest[] = [];
    private editorImportedInstances = new Map<string, EditorImportedModelRenderer>();
    private editorImportedInstanceSerial = 0;
    private editorWorldFromClipMatrix = mat4.create();
    private editorCameraWorldPosition = vec3.create();
    /** Unit vector from the scene towards the viewer (the camera's +Z), for orthographic outlines. */
    private editorCameraBack = vec3.create();
    private editorCameraOrthographic = false;
    /** Highlight outline lines still allowed this frame, so a whole-course selection cannot stall the debug draw. */
    private editorOutlineLineBudget = 0;
    private editorOverlayRenderer = new EditorOverlayRenderer();
    /** Device pixels per CSS pixel, so overlay sizes and pick radii are in CSS pixels. */
    private editorPixelRatio = 1;
    private editorOverlayProjected: ProjectedPoint = { x: 0, y: 0, z: 0, distance: 0 };
    private editorOutlineInverse = mat4.create();
    private editorOutlineScratch = vec3.create();


    private editorMeshIncludeSkybox = false;

    constructor(context: SceneContext, public commonCache: CommonCache, public courseArc: U8.U8Archive, useFallbackLighting: boolean) {
        this.renderHelper = new GXRenderHelperGfx(context.device, context);
        this.materialHacks = useFallbackLighting ? fallbackMaterialHacks : undefined;
    }

    private setMirrored(mirror: boolean): void {
        const negScaleMatrix = mat4.create();
        computeModelMatrixS(negScaleMatrix, -1, 1, 1);
        for (let i = 0; i < this.baseObjects.length; i++) {
            mat4.mul(this.baseObjects[i].modelMatrix, negScaleMatrix, this.baseObjects[i].modelMatrix);
            const modelInstances = getModelInstances(this.baseObjects[i]);
            for (let k = 0; k < modelInstances.length; k++)
                for (let j = 0; j < modelInstances[k].materialInstances.length; j++)
                    modelInstances[k].materialInstances[j].materialHelper.megaStateFlags.frontFace = mirror ? GfxFrontFaceMode.CCW : GfxFrontFaceMode.CW;
        }
    }

    public adjustCameraController(c: CameraController) {
        c.setSceneMoveSpeedMult(24/60);
    }

    public updateEditorGobjTransform(index: number, translation: { x: number; y: number; z: number }, rotation: { x: number; y: number; z: number }, scale: { x: number; y: number; z: number }): boolean {
        let updated = false;
        for (const object of this.baseObjects) {
            if (object instanceof GobjPreviewRenderer && object.gobj.editorIndex === index) {
                const g = object.gobj;
                const rad = MathConstants.DEG_TO_RAD;
                if (!updated && g.translationX === translation.x && g.translationY === translation.y && g.translationZ === translation.z &&
                    g.rotationX === rotation.x * rad && g.rotationY === rotation.y * rad && g.rotationZ === rotation.z * rad &&
                    g.scaleX === scale.x && g.scaleY === scale.y && g.scaleZ === scale.z)
                    return true;
                object.setEditorTransform(translation, rotation, scale);
                if (object instanceof HeyhoBallRenderer)
                    object.ball?.setTarget(gobjPosition(object.gobj));
                this.objectEffects.reset(index);
                updated = true;
            }
        }
        return updated;
    }

    public getEditorGobjPosition(index: number): EditorOverlayVec | null {
        for (const object of this.baseObjects) {
            if (!(object instanceof GobjPreviewRenderer) || object.gobj.editorIndex !== index || !object.visible)
                continue;
            const matrix = object instanceof GameMotionRenderer || object instanceof HeyhoBallRenderer ? object.firstDrawn?.modelMatrix :
                object.getModelInstances()[0]?.modelMatrix ?? object.modelMatrix;
            if (!matrix)
                return null;
            return { x: matrix[12] / scaleFactor, y: matrix[13] / scaleFactor, z: matrix[14] / scaleFactor };
        }
        return null;
    }

    public hasEditorGobjIndex(index: number): boolean {
        for (const object of this.baseObjects) {
            if (object instanceof GobjPreviewRenderer && object.gobj.editorIndex === index)
                return true;
        }
        return false;
    }

    public previewEditorAttack(objectIndex: number): boolean {
        if (this.editorPlaytestActive) return false;
        const plant = this.baseObjects.find(object => object instanceof PakkunRenderer && object.gobj.editorIndex === objectIndex);
        if (!(plant instanceof PakkunRenderer) || !plant.visible || !plant.hasAttack) return false;
        plant.previewStart = this.editorOverlayTimeMs;
        return true;
    }

    public setEditorAttackBounds(objectIndex: number | null): void {
        this.attackBoundsIndex = objectIndex;
    }

    public getEditorMotionFrame(): number {
        return this.motionClock?.frameIndex ?? 0;
    }

    /**
     * Respawns every object preview from a KMP.
     *
     * `resolveFile` is consulted *before* the archive the scene was built from, with the same
     * `./name.brres` paths: the editor keeps changing the track's archive entries after the scene
     * is built, and a rebuilt object
     * must find those without a full scene rebuild. It returns null for files it does not have.
     */
    public rebuildEditorGobjs(device: GfxDevice, kmpBuffer: ArrayBufferSlice, resolveFile?: (path: string) => ArrayBufferSlice | null): void {
        this.objectEffects.clear(device);
        this.motionClock = null;
        this.setupRandom = new MotionRandom();
        for (let i = this.baseObjects.length - 1; i >= 2; i--) {
            // Start-grid and playtest karts and imported meshes are not KMP objects; they are
            // managed by their own APIs and must survive an object rebuild.
            if (this.baseObjects[i] instanceof EditorStartPreviewRenderer || this.baseObjects[i] instanceof EditorImportedModelRenderer)
                continue;
            this.baseObjects[i].destroy(device);
            this.baseObjects.splice(i, 1);
        }

        const kmp = parseKMP(kmpBuffer);
        const courseArc = this.courseArc;
        const arc: U8.U8Archive = resolveFile === undefined ? courseArc : Object.assign(Object.create(courseArc) as U8.U8Archive, {
            findFileData: (path: string) => resolveFile(path) ?? courseArc.findFileData(path),
        });
        for (let i = 0; i < kmp.gobj.length; i++) {
            try {
                MarioKartWiiSceneDesc.spawnObjectFromKMP(device, this, arc, kmp.gobj[i], kmp.poti, kmp.gobj);
            } catch (error) {
                console.warn(`Failed to rebuild editor object ${hexzero(kmp.gobj[i].objectId, 4)}`, error);
            }
        }
        this.applyEditorGobjVisibility();
    }

    /** Game view: false hides every editor-only visual and makes none of it pickable. */
    public setEditorHelpersVisible(visible: boolean): void {
        this.editorHelpersVisible = visible;
        this.applyEditorGobjVisibility();
    }

    public setEditorPixelRatio(ratio: number): void {
        this.editorPixelRatio = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
    }

    public setEditorOverlayData(data: EditorOverlayData): void {
        this.editorOverlayData = data;
        this.editorGravityOverlay = this.prepareEditorGravityOverlay(data.gravity);
        this.syncEditorStartPreviewObjects(this.renderHelper.device);
    }

    private syncEditorStartPreviewObjects(device: GfxDevice): void {
        // While a playtest is running there is exactly one kart on the track: the player's.
        if (this.editorPlaytestActive || this.editorOverlayData.startSlots.length === 0) {
            for (const object of this.editorStartPreviewObjects)
                object.visible = false;
            return;
        }

        if (this.editorStartPreviewObjects.length === 0) {
            for (let i = 0; i < 12; i++) {
                const preview = this.createDummyKartRenderer(device, i);
                if (preview === null)
                    return;
                this.editorStartPreviewObjects.push(preview);
                this.baseObjects.push(preview);
            }
        }

        for (let i = 0; i < this.editorStartPreviewObjects.length; i++) {
            const preview = this.editorStartPreviewObjects[i];
            const slot = this.editorOverlayData.startSlots[i];
            if (slot === undefined) {
                preview.visible = false;
                continue;
            }
            preview.visible = true;
            preview.setTransform(slot.position, slot.rotation);
        }
    }

    /**
     * Builds one dummy kart + driver from the bundled preview assets. Shared by the start-grid
     * preview and by the playtest kart, so both render exactly the same model.
     */
    private createDummyKartRenderer(device: GfxDevice, slotIndex: number): EditorStartPreviewRenderer | null {
        const driverBuffer = this.commonCache.findFileData(previewDummyDriverAssetPath);
        const kartBuffer = this.commonCache.findFileData(previewDummyKartAssetPath);
        if (driverBuffer === null || kartBuffer === null)
            return null;

        const driverRRES = this.modelCache.ensureRRES(device, this, previewDummyDriverAssetPath, driverBuffer);
        const kartRRES = this.modelCache.ensureRRES(device, this, previewDummyKartAssetPath, kartBuffer);
        const driverModelName = driverRRES.mdl0[0]?.name;
        const kartModelNames = kartRRES.mdl0.map((mdl0) => mdl0.name).filter((name) => name !== undefined);
        if (driverModelName === undefined || kartModelNames.length === 0)
            return null;

        const driverInstance = new MDL0ModelInstance(this.textureHolder, assertExists(this.modelCache.modelCache.get(driverModelName)), driverModelName);
        driverInstance.setSortKeyLayer(GfxRendererLayer.OPAQUE + 1);
        const kartInstances = kartModelNames.map((kartModelName) => {
            const kartInstance = new MDL0ModelInstance(this.textureHolder, assertExists(this.modelCache.modelCache.get(kartModelName)), kartModelName);
            kartInstance.setSortKeyLayer(GfxRendererLayer.OPAQUE + 1);
            return kartInstance;
        });
        const driverChr0 = driverRRES.chr0.find((chr0) => chr0.name === 'wait') ?? driverRRES.chr0[0];
        if (driverChr0 !== undefined)
            driverInstance.bindCHR0(this.animationController, driverChr0);
        const kartChr0 = kartRRES.chr0.find((chr0) => chr0.name === 'body') ?? kartRRES.chr0[0];
        if (kartChr0 !== undefined) {
            for (let j = 0; j < kartInstances.length; j++)
                kartInstances[j].bindCHR0(this.animationController, kartChr0);
        }
        return new EditorStartPreviewRenderer(driverInstance, kartInstances, slotIndex);
    }

    private playtestFloor?: FloorProbe;

    public routeFloor(arc: U8.U8Archive): FloorProbe | null {
        const course = getRouteFloorProbe(arc);
        return course && ((...args) => (this.playtestFloor ?? course)(...args));
    }

    private sampleMotion(time: number, frame: number | null, kart?: MotionKart): void {
        // Step in KMP order even when hidden. The order of calls to the race RNG matters.
        this.motionClock ??= new MotionTimeline(() => {
            const random = new MotionRandom();
            const objects = this.baseObjects.filter((object): object is GameMotionRenderer<MotionController> => object instanceof GameMotionRenderer);
            for (const object of objects)
                object.resetMotion(random);
            return { step: (player?: MotionKart) => {
                for (const object of objects) {
                    if (!object.conditionActive)
                        continue;
                    this.motionObjectIndex = object.gobj.editorIndex;
                    object.stepMotion((object.gobj.presenceFlags & 1) !== 0 ? player : undefined);
                }
            } };
        });
        this.motionClock.sample(time, frame, kart, this.editorLockedSceneTimeFrames);
    }

    private motionObjectIndex = -1;
    private burstPose = mat4.create();

    public stepPlaytestMotion(frame: number, kart: PlaytestKartState, vehicle: number, scale: number, floor?: FloorProbe,
                              collectItemBox?: (setting: number) => void): void {
        this.playtestFloor = floor;
        try {
            const player = motionKart(kart, vehicle, scale);
            player.collectItemBox = collectItemBox;
            player.breakBox = pos => {
                mat4.translate(this.burstPose, posMtx, pos);
                this.objectEffects.breakBox(this.motionObjectIndex, frame, this.burstPose);
            };
            this.sampleMotion(0, frame, player);
        } finally {
            this.playtestFloor = undefined;
        }
    }

    /**
     * Drives the playtest kart. Pass the pose the physics runtime reported to show it, or `null`
     * to leave playtest mode: the start-grid dummies and the KMP editor overlays come back.
     *
     * The wheels keep the model's own attachment-node placement rather than being pushed to the
     * runtime's `wheelPositions`; the dummy kart's suspension nodes already sit where the body
     * expects them, and moving them independently of the body reads worse, not better.
     */
    public setPlaytestKart(kart: EditorPlaytestKart | null): void {
        this.itemState = kart?.inventory;
        const wasActive = this.editorPlaytestActive;
        this.raceFrame = kart?.raceFrame ?? null;
        if (wasActive && !kart)
            this.updatePlaytestConditions(undefined);
        if (wasActive !== this.editorPlaytestActive)
            this.applyEditorGobjVisibility();
        for (const object of this.baseObjects)
            if (object instanceof GameMotionRenderer || object instanceof SimpleObjectRenderer)
                object.updateLivePose(kart?.readObjectPose);

        if (kart === null) {
            if (this.editorPlaytestKartObject !== null)
                this.editorPlaytestKartObject.visible = false;
            if (this.editorPlaytestKartRenderer !== null)
                this.editorPlaytestKartRenderer.visible = false;
            if (wasActive)
                this.syncEditorStartPreviewObjects(this.renderHelper.device);
            return;
        }

        if (!wasActive)
            this.syncEditorStartPreviewObjects(this.renderHelper.device);

        const animated = this.editorPlaytestKartRenderer;
        if (animated !== null && kart.pose) {
            animated.visible = true;
            animated.setPose(kart.pose);
            if (this.editorPlaytestKartObject !== null)
                this.editorPlaytestKartObject.visible = false;
            return;
        }
        if (animated !== null)
            animated.visible = false;

        if (this.editorPlaytestKartObject === null) {
            const preview = this.createDummyKartRenderer(this.renderHelper.device, 0);
            if (preview === null)
                return;
            this.editorPlaytestKartObject = preview;
            this.baseObjects.push(preview);
        }

        this.editorPlaytestKartObject.visible = true;
        this.editorPlaytestKartObject.setTransformFromQuat(kart.position, kart.rotation);
    }

    /**
     * Loads the retail driver + vehicle archive (`Race/Kart/<vehicle>-<character>.szs`) the
     * playtest kart is drawn with, replacing any previous one. Returns the driver clip lengths the
     * animation state machine needs, or null when the archive is missing or unreadable (the
     * playtest then shows the static preview dummy). Pass null to unload.
     */
    public setPlaytestKartModel(archive: Uint8Array | null): Record<string, number> | null {
        const device = this.renderHelper.device;
        const previous = this.editorPlaytestKartRenderer;
        if (previous !== null) {
            const index = this.baseObjects.indexOf(previous);
            if (index >= 0)
                this.baseObjects.splice(index, 1);
            previous.destroy(device);
            this.editorPlaytestKartRenderer = null;
        }
        if (archive === null)
            return null;
        try {
            const bytes = archive.slice();
            const renderer = new PlaytestKartRenderer({ device, cache: this.renderHelper.renderInstManager.gfxRenderCache, materialHacks: this.materialHacks }, new ArrayBufferSlice(bytes.buffer));
            mat4.copy(renderer.modelMatrix, posMtx);
            this.editorPlaytestKartRenderer = renderer;
            this.baseObjects.push(renderer);
            return renderer.getClipDurations();
        } catch (error) {
            console.warn('Playtest kart model could not be loaded; using the preview dummy.', error);
            return null;
        }
    }

    public setEditorViewMode(mode: EditorViewMode): void {
        this.editorViewMode = mode;
    }

    public setEditorDOFMode(mode: EditorDOFMode): void {
        this.editorDOFMode = mode;
        if (this.eggDOF !== null)
            this.eggDOF.setBlurScale(mode === 'reduced' ? 0.45 : 1.0);
    }

    //#region Editor mode

    /**
     * Which editor mode the app is in. Controls which overlays are drawn:
     *  - `kmp`     : the KMP overlays exactly as before (cameras stay lightweight point markers).
     *  - `camera`  : KMP overlays plus the full CAME gizmos (frustums, view points, chain).
     *  - `model`   : KMP overlays hidden, mesh hover/selection highlight shown.
     *  - `visual`  : KMP overlays hidden.
     */
    public setEditorMode(mode: EditorMode): void {
        this.editorMode = mode;
        if (mode !== 'model')
            this.editorMeshHighlights = [];
    }

    public getEditorMode(): EditorMode {
        return this.editorMode;
    }

    //#endregion

    //#region Visual mode: models, animations, render toggles, texture replacement

    private editorHiddenModelPaths = new Set<string>();
    private editorObjectPreviewsVisible = true;
    private editorHiddenGobjs = new Set<number>();
    private editorVertexColorsEnabled = true;
    private editorTexturesEnabled = true;
    private editorLightingEnabled = true;
    private editorLightingRequested = true;
    private editorWireframeRequested = false;
    private editorLitOverride: EditorLitOverride = 'lit';
    private editorBloomEnabled = true;
    private editorDisabledAnimations = new Set<string>();
    private editorPlayback = new Map<string, ArchivePlayback>();
    private editorAnimationsPlaying = true;
    private editorLockedSceneTimeFrames: number | null = null;
    private editorResumeFrame: number | null = null;
    private editorAnimationPausedAtMs: number | null = null;
    private editorAnimationPauseOffsetMs = 0;

    /**
     * The clock every bound animation runs on. `viewerInput.time` is a free-running wall clock;
     * Visual mode needs to pause it and scrub to an exact frame, so the wall time spent paused is
     * subtracted out instead of stopping the viewer (which would also freeze the camera).
     */
    private calcEditorAnimationTimeMs(wallTimeMs: number): number {
        if (this.editorLockedSceneTimeFrames !== null)
            return this.editorLockedSceneTimeFrames * (1000 / 60);
        if (this.editorResumeFrame !== null) {
            this.editorAnimationPausedAtMs = null;
            this.editorAnimationPauseOffsetMs = wallTimeMs - this.editorResumeFrame * (1000 / 60);
            this.editorResumeFrame = null;
        }
        if (this.editorAnimationsPlaying) {
            if (this.editorAnimationPausedAtMs !== null) {
                this.editorAnimationPauseOffsetMs += wallTimeMs - this.editorAnimationPausedAtMs;
                this.editorAnimationPausedAtMs = null;
            }
        } else if (this.editorAnimationPausedAtMs === null) {
            this.editorAnimationPausedAtMs = wallTimeMs;
        }
        return (this.editorAnimationPausedAtMs ?? wallTimeMs) - this.editorAnimationPauseOffsetMs;
    }

    /** Play/pause every animation bound to the scene's shared animation controller. */
    public setEditorAnimationsPlaying(playing: boolean): void {
        this.editorAnimationsPlaying = playing;
    }

    public getEditorAnimationsPlaying(): boolean {
        return this.editorAnimationsPlaying;
    }

    /** Pins the scene clock to an exact frame (60 fps). `null` hands it back to the wall clock. */
    public setEditorSceneTimeFrames(frames: number | null): void {
        if (frames === null && this.editorLockedSceneTimeFrames !== null)
            this.editorResumeFrame = this.editorLockedSceneTimeFrames;
        for (const object of this.baseObjects)
            if (object instanceof PakkunRenderer) object.previewStart = null;
        this.editorLockedSceneTimeFrames = frames;
        if (frames !== null)
            this.animationController.setTimeInFrames(frames);
    }

    public getEditorSceneTimeFrames(): number {
        return this.animationController.getTimeInFrames();
    }

    /** Every BRRES the scene renders as course geometry, with its MDL0 stats. */
    public listEditorSceneModels(): EditorSceneModelInfo[] {
        const out: EditorSceneModelInfo[] = [];
        for (const object of this.baseObjects) {
            if (!(object instanceof CourseBGRenderer) && !(object instanceof EditorImportedModelRenderer))
                continue;
            const mdl0 = object.modelInstance.mdl0Model.mdl0;
            out.push({
                archivePath: object.archivePath,
                modelName: mdl0.name,
                kind: object instanceof EditorImportedModelRenderer ? 'imported' : object.archivePath.toLowerCase().includes('vrcorn') ? 'skybox' : 'course',
                visible: object.visible,
                materialCount: mdl0.materials.length,
                shapeCount: mdl0.shapes.length,
                nodeCount: mdl0.nodes.length,
            });
        }
        return out;
    }

    /** Shows/hides one archive's course geometry (`./course_model.brres`, `./vrcorn_model.brres`, ...). */
    public setEditorSceneModelVisible(archivePath: string, visible: boolean): boolean {
        const key = archivePath.toLowerCase();
        if (visible)
            this.editorHiddenModelPaths.delete(key);
        else
            this.editorHiddenModelPaths.add(key);
        let matched = false;
        for (const object of this.baseObjects) {
            if (!(object instanceof CourseBGRenderer) && !(object instanceof EditorImportedModelRenderer))
                continue;
            if (object.archivePath.toLowerCase() !== key)
                continue;
            object.visible = visible;
            matched = true;
        }
        return matched;
    }

    public getEditorSceneModelVisible(archivePath: string): boolean {
        return !this.editorHiddenModelPaths.has(archivePath.toLowerCase());
    }

    /** Shows/hides every KMP object preview (the models spawned from GOBJ entries). */
    public setEditorObjectPreviewsVisible(visible: boolean): void {
        this.editorObjectPreviewsVisible = visible;
        this.applyEditorGobjVisibility();
    }

    /** Hides individual object previews by GOBJ index (the editor's hidden items and Show filter). */
    public setEditorGobjHidden(indices: readonly number[]): void {
        this.editorHiddenGobjs = new Set(indices);
        this.applyEditorGobjVisibility();
    }

    public updatePlaytestConditions(active: PlaytestRuntime['objectActive']): void {
        let changed = false;
        for (const object of this.baseObjects) {
            if (!(object instanceof GobjPreviewRenderer)) continue;
            const mode = (object.gobj.presenceFlags >> 3) & 7;
            if (!mode || mode === 7) continue;
            const enabled = active?.(object.gobj.editorIndex) ?? true;
            if (enabled !== object.conditionActive) {
                object.conditionActive = enabled;
                changed = true;
            }
        }
        if (changed) this.applyEditorGobjVisibility();
    }

    private applyEditorGobjVisibility(): void {
        const editing = this.editorHelpersVisible && !this.editorPlaytestActive;
        for (const object of this.baseObjects) {
            if (object instanceof BackgroundBooRenderer)
                object.showWhenHidden = editing;
            if (object instanceof GobjPreviewRenderer)
                object.visible = object.conditionActive && this.editorObjectPreviewsVisible && !this.editorHiddenGobjs.has(object.gobj.editorIndex)
                    && (editing || (object.gobj.presenceFlags & 1) !== 0);
        }
    }

    public getEditorObjectPreviewsVisible(): boolean {
        return this.editorObjectPreviewsVisible;
    }

    public setEditorVertexColorsEnabled(enabled: boolean): void {
        this.editorVertexColorsEnabled = enabled;
        for (const object of this.baseObjects)
            object.setVertexColorsEnabled(enabled);
    }

    public setEditorTexturesEnabled(enabled: boolean): void {
        this.editorTexturesEnabled = enabled;
        for (const object of this.baseObjects)
            object.setTexturesEnabled(enabled);
    }

    /** Flat / unlit look: forces every colour channel to its material colour. */
    public setEditorLightingEnabled(enabled: boolean): void {
        this.editorLightingRequested = enabled;
        this.applyEditorLighting();
    }

    private applyEditorLighting(): void {
        const enabled = this.editorLightingRequested && this.editorLitOverride !== 'unlit';
        if (enabled === this.editorLightingEnabled)
            return;
        this.editorLightingEnabled = enabled;
        for (const object of this.baseObjects)
            for (const modelInstance of getModelInstances(object))
                for (const materialInstance of modelInstance.materialInstances)
                    materialInstance.setMaterialHacks({ disableLighting: !enabled });
    }

    /** The viewport's Lit menu; layered over the World settings rather than replacing them. */
    public setEditorLitOverride(mode: EditorLitOverride): void {
        this.editorLitOverride = mode;
        this.applyEditorLighting();
        this.wireframe = (this.editorWireframeRequested || mode === 'wireframe') && this.isEditorWireframeSupported();
    }

    public isEditorWireframeSupported(): boolean {
        return this.renderHelper.device.queryLimits().wireframeSupported;
    }

    public setEditorWireframe(enabled: boolean): boolean {
        if (enabled && !this.isEditorWireframeSupported())
            return false;
        this.editorWireframeRequested = enabled;
        this.wireframe = enabled || (this.editorLitOverride === 'wireframe' && this.isEditorWireframeSupported());
        return true;
    }

    public setEditorBloomEnabled(enabled: boolean): void {
        this.editorBloomEnabled = enabled;
    }

    public setEditorPostProcessingEnabled(enabled: boolean): void {
        this.enablePostProcessing = enabled;
    }

    /** Which of the visual toggles this particular track can actually drive. */
    public getEditorVisualCapabilities(): { bloom: boolean; dof: boolean; lighting: boolean; wireframe: boolean; fog: boolean } {
        return {
            bloom: this.eggBloom !== null,
            dof: this.eggDOF !== null,
            lighting: this.eggLightManager !== null,
            wireframe: this.isEditorWireframeSupported(),
            fog: this.eggFogSettings !== null,
        };
    }

    private editorAnimationKey(archivePath: string, kind: string, name: string): string {
        return `${archivePath.toLowerCase()}|${kind}|${name}`;
    }

    public registerCoursePlayback(path: string, rres: BRRES.RRES): void {
        this.editorPlayback.set(path, new ArchivePlayback(this.animationController, rres, this.editorPlayback.get(path)));
    }

    public listEditorAnimations(archivePath: string): EditorAnimationInfo[] {
        const rres = this.modelCache.rresCache.get(archivePath);
        if (rres === undefined)
            return [];
        const out: EditorAnimationInfo[] = [];
        const push = (kind: EditorAnimationInfo['kind'], animations: ReadonlyArray<{ name: string; duration: number; loopMode: number }>, supported: boolean) => {
            for (const animation of animations)
                out.push({
                    kind,
                    name: animation.name,
                    duration: animation.duration,
                    loopMode: animation.loopMode,
                    enabled: !this.editorDisabledAnimations.has(this.editorAnimationKey(archivePath, kind, animation.name)),
                    supported,
                });
        };
        push('srt0', rres.srt0, true);
        push('pat0', rres.pat0, true);
        push('clr0', rres.clr0, true);
        push('chr0', rres.chr0, true);
        push('vis0', rres.vis0, true);
        const playback = this.editorPlayback.get(archivePath);
        if (playback)
            out.push(...playback.list());
        return out;
    }

    /**
     * Enables/disables one named animation. `MDL0ModelInstance` has no public unbind for CHR0 and
     * VIS0, so the instance is rebuilt from the same (already uploaded) `MDL0Model` with only the
     * still-enabled animations bound to it.
     */
    public setEditorAnimationEnabled(archivePath: string, kind: string, name: string, enabled: boolean): boolean {
        if (kind === 'shp0' || kind === 'scn0') {
            if (!this.editorPlayback.get(archivePath)?.set(kind, name, enabled))
                return false;
            return this.rebuildEditorSceneModelAnimations(archivePath);
        }
        const key = this.editorAnimationKey(archivePath, kind, name);
        if (enabled)
            this.editorDisabledAnimations.delete(key);
        else
            this.editorDisabledAnimations.add(key);
        return this.rebuildEditorSceneModelAnimations(archivePath);
    }

    public bindEditorAnimations(modelInstance: MDL0ModelInstance, rres: BRRES.RRES, archivePath: string): void {
        this.editorPlayback.get(archivePath)?.bindShapes(modelInstance);
        const isEnabled = (kind: string, name: string) => !this.editorDisabledAnimations.has(this.editorAnimationKey(archivePath, kind, name));
        for (const chr0 of rres.chr0)
            if (isEnabled('chr0', chr0.name))
                modelInstance.bindCHR0(this.animationController, chr0);
        for (const srt0 of rres.srt0)
            if (isEnabled('srt0', srt0.name))
                modelInstance.bindSRT0(this.animationController, srt0);
        for (const clr0 of rres.clr0)
            if (isEnabled('clr0', clr0.name))
                modelInstance.bindCLR0(this.animationController, clr0);
        for (const pat0 of rres.pat0)
            if (isEnabled('pat0', pat0.name))
                modelInstance.bindPAT0(this.animationController, pat0);
        for (const vis0 of rres.vis0)
            if (isEnabled('vis0', vis0.name))
                modelInstance.bindVIS0(this.animationController, vis0);
    }

    private rebuildEditorSceneModelAnimations(archivePath: string): boolean {
        const rres = this.modelCache.rresCache.get(archivePath);
        if (rres === undefined)
            return false;
        const key = archivePath.toLowerCase();
        let rebuilt = false;
        for (const object of this.baseObjects) {
            if (!(object instanceof CourseBGRenderer) || object.archivePath.toLowerCase() !== key)
                continue;
            const previous = object.modelInstance;
            const next = new MDL0ModelInstance(this.textureHolder, previous.mdl0Model, previous.namePrefix);
            next.setSortKeyLayer(GfxRendererLayer.OPAQUE);
            next.isSkybox = previous.isSkybox;
            next.passMask = previous.passMask;
            mat4.copy(next.modelMatrix, previous.modelMatrix);
            this.bindEditorAnimations(next, rres, archivePath);
            next.setVertexColorsEnabled(this.editorVertexColorsEnabled);
            next.setTexturesEnabled(this.editorTexturesEnabled);
            for (const materialInstance of next.materialInstances)
                materialInstance.setMaterialHacks({ disableLighting: !this.editorLightingEnabled });
            previous.releaseMorphBuffers(this.renderHelper.device);
            object.modelInstance = next;
            rebuilt = true;
        }
        if (rebuilt)
            this.refreshEditorMeshSources();
        return rebuilt;
    }

    /**
     * Swaps the pixels of an already-loaded TEX0 in place. The `GfxTexture` handle is reused so
     * every material that already sampled it picks up the new pixels on the next frame; that means
     * the replacement has to keep the original dimensions and format.
     */
    public reloadEditorTexture(name: string, texture: { format: number; width: number; height: number; mipCount: number; data: Uint8Array }): boolean {
        const device = this.renderHelper.device;
        const holder = this.textureHolder;
        const index = holder.findTextureEntryIndex(name);
        if (index < 0)
            return false;
        const existing = holder.textureEntries[index];
        if (existing.width !== texture.width || existing.height !== texture.height || existing.format !== texture.format)
            return false;
        const gfxTexture = holder.gfxTextures[index];
        const copy = texture.data.slice();
        const input: GX_Texture.TextureInputGX = {
            name,
            format: texture.format,
            width: texture.width,
            height: texture.height,
            mipCount: texture.mipCount,
            data: new ArrayBufferSlice(copy.buffer, copy.byteOffset, copy.byteLength),
            paletteFormat: existing.paletteFormat ?? null,
            paletteData: existing.paletteData ?? null,
        };
        const mipChain = GX_Texture.calcMipChain(input, texture.mipCount);
        for (let level = 0; level < mipChain.mipLevels.length; level++) {
            void GX_Texture.decodeTexture(mipChain.mipLevels[level]).then((decoded) => {
                device.uploadTextureData(gfxTexture, level, [decoded.pixels]);
            });
        }
        holder.textureEntries[index] = input;
        return true;
    }

    public listEditorTextureNames(): string[] {
        return this.textureHolder.textureNames;
    }

    /**
     * Uploads a texture the archive did not have before, so a freshly imported PNG shows up
     * without reloading the scene. An existing name is routed at `reloadEditorTexture`, which can
     * only replace pixels at the same size and format; `false` comes back when that fails.
     */
    public addEditorTexture(name: string, texture: { format: number; width: number; height: number; mipCount: number; data: Uint8Array; paletteFormat?: number | null; paletteData?: ArrayBufferSlice | null }): boolean {
        if (this.textureHolder.hasTexture(name))
            return this.reloadEditorTexture(name, texture);
        const copy = texture.data.slice();
        const input: GX_Texture.TextureInputGX = {
            name,
            format: texture.format,
            width: texture.width,
            height: texture.height,
            mipCount: texture.mipCount,
            data: new ArrayBufferSlice(copy.buffer, copy.byteOffset, copy.byteLength),
            paletteFormat: texture.paletteFormat ?? null,
            paletteData: texture.paletteData ?? null,
        };
        this.textureHolder.addTexture(this.renderHelper.device, input);
        return this.textureHolder.hasTexture(name);
    }

    /**
     * Re-parses one material out of edited BRRES bytes and swaps it into every live model instance
     * of that model, without rebuilding the scene.
     *
     * Only the named MDL0 material is parsed (`BRRES.parseMaterialEntry`), so this is cheap enough
     * to run on every committed edit. `MDL0Model.replaceMaterial` uploads the new samplers and
     * `MDL0ModelInstance.replaceMaterial` rebuilds the per-draw-call `MaterialInstance`s and
     * repoints the shapes; the editor's render toggles, the enabled animations and the mesh picker
     * are re-applied afterwards because all three live on the instance.
     *
     * Returns false when the archive, model or material is not one this scene has loaded.
     */
    public reloadEditorMaterial(archivePath: string, modelName: string, materialName: string, brres: ArrayBufferSlice | Uint8Array): boolean {
        // Archive-aware: an object model (`./itembox.brres`) and a placed model can share a name.
        const model = this.modelCache.findModel(archivePath, modelName);
        if (model === null)
            return false;
        archivePath = this.modelCache.modelArchivePath.get(model) ?? archivePath;

        const buffer = brres instanceof ArrayBufferSlice
            ? brres
            : (() => { const copy = brres.slice(); return new ArrayBufferSlice(copy.buffer, copy.byteOffset, copy.byteLength); })();

        let parsed: { entry: BRRES.MDL0_MaterialEntry, index: number } | null = null;
        try {
            parsed = BRRES.parseMaterialEntry(buffer, modelName, materialName);
        } catch {
            return false;
        }
        if (parsed === null)
            return false;

        if (!model.replaceMaterial(this.renderHelper.device, this.renderHelper.renderCache, parsed.index, parsed.entry))
            return false;

        const rres = this.modelCache.rresCache.get(archivePath) ?? null;
        let swapped = false;
        for (const object of this.baseObjects) {
            for (const modelInstance of getModelInstances(object)) {
                if (modelInstance.mdl0Model !== model)
                    continue;
                if (modelInstance.replaceMaterial(parsed.index) === 0)
                    continue;
                swapped = true;
                modelInstance.setVertexColorsEnabled(this.editorVertexColorsEnabled);
                modelInstance.setTexturesEnabled(this.editorTexturesEnabled);
                for (const materialInstance of modelInstance.materialInstances)
                    materialInstance.setMaterialHacks({ disableLighting: !this.editorLightingEnabled });
                if (rres !== null)
                    this.bindEditorAnimations(modelInstance, rres, archivePath);
            }
        }

        if (swapped)
            this.refreshEditorMeshSources();
        return swapped;
    }

    /**
     * Re-parses only the SRT0 / PAT0 / CLR0 groups of edited BRRES bytes and swaps them in for
     * one loaded archive, without rebuilding the scene. The cached RRES gets the new lists, so
     * `reloadEditorMaterial`, `listEditorAnimations` and the enable toggles all see them; then
     * every model instance drawn from the archive is rebound. Course, skybox and imported models
     * get every enabled file, as at load. Anything else (an object preview, which binds by name and
     * sometimes off a controller of its own) gets back exactly the files it had bound, matched by
     * name in the new lists, with the same controllers; a file it had that is gone is dropped.
     *
     * A PAT0 resolves its frames' textures when it is bound, so a frame naming a texture added
     * since the scene loaded needs `addEditorTexture` to have run first.
     *
     * Returns false when the archive is not loaded or the bytes do not parse.
     */
    public reloadEditorAnimations(archivePath: string, brres: ArrayBufferSlice | Uint8Array): boolean {
        const key = this.modelCache.findArchiveKey(archivePath);
        const rres = key !== null ? this.modelCache.rresCache.get(key) : undefined;
        if (key === null || rres === undefined)
            return false;
        const buffer = brres instanceof ArrayBufferSlice
            ? brres
            : (() => { const copy = brres.slice(); return new ArrayBufferSlice(copy.buffer, copy.byteOffset, copy.byteLength); })();
        let parsed: { srt0: BRRES.SRT0[]; pat0: BRRES.PAT0[]; clr0: BRRES.CLR0[] };
        try {
            parsed = BRRES.parseMaterialAnimations(buffer);
        } catch {
            return false;
        }
        const previous = { srt0: rres.srt0, pat0: rres.pat0, clr0: rres.clr0 };
        rres.srt0 = parsed.srt0;
        rres.pat0 = parsed.pat0;
        rres.clr0 = parsed.clr0;

        // Same-named files (a few tracks have two SRT0s called `course`) are matched in order.
        const remap = (binding: EditorMaterialAnimationBinding): EditorMaterialAnimationBinding | null => {
            const before: ReadonlyArray<{ name: string }> = previous[binding.kind];
            const index = before.indexOf(binding.animation);
            if (index < 0)
                return binding; // Not this archive's.
            const name = binding.animation.name;
            const nth = before.slice(0, index).filter((animation) => animation.name === name).length;
            const match = (parsed[binding.kind] as Array<BRRES.SRT0 | BRRES.PAT0 | BRRES.CLR0>).filter((animation) => animation.name === name)[nth];
            return match !== undefined ? { ...binding, animation: match } : null;
        };
        const isEnabled = (kind: string, name: string) => !this.editorDisabledAnimations.has(this.editorAnimationKey(key, kind, name));
        const everyEnabled: EditorMaterialAnimationBinding[] = [];
        // The order `bindEditorAnimations` binds in.
        for (const [kind, animations] of [['srt0', parsed.srt0], ['clr0', parsed.clr0], ['pat0', parsed.pat0]] as const)
            for (const animation of animations)
                if (isEnabled(kind, animation.name))
                    everyEnabled.push({ kind, animation, animationController: this.animationController });

        const models = new Set(this.modelCache.modelsByRRES.get(rres)?.values() ?? []);
        for (const object of this.baseObjects) {
            for (const modelInstance of getModelInstances(object)) {
                if (!models.has(modelInstance.mdl0Model))
                    continue;
                const bindsEverything = object instanceof CourseBGRenderer || object instanceof EditorImportedModelRenderer;
                modelInstance.rebindEditorMaterialAnimations(bindsEverything
                    ? everyEnabled
                    : modelInstance.editorMaterialAnimationBindings.map(remap).filter((binding): binding is EditorMaterialAnimationBinding => binding !== null));
            }
        }
        return true;
    }

    //#region Course fog

    /**
     * Installs a parsed `posteffect.bfg`. Called once at scene load and again every time the
     * post-effects panel edits the file, which is what makes a fog edit visible immediately.
     */
    public setFogTable(bfg: BFG | null): void {
        this.eggFog = bfg;
        this.rebuildFogSettings();
    }

    /** Which of the four BFG presets to draw. A KMP AREA of type 2 picks this in-game. */
    public setEditorFogPreset(index: number): void {
        if (this.eggFogPreset === index)
            return;
        this.eggFogPreset = index;
        this.rebuildFogSettings();
    }

    public getEditorFogPreset(): number {
        return this.eggFogPreset;
    }

    /** Preview-only: hides course fog without touching the track's files. */
    public setEditorFogEnabled(enabled: boolean): void {
        if (this.editorFogEnabled === enabled)
            return;
        this.editorFogEnabled = enabled;
        this.rebuildFogSettings();
    }

    public getEditorFogEnabled(): boolean {
        return this.editorFogEnabled;
    }

    /** The fog the viewport is drawing right now, in scene units, or null when there is none. */
    public getEditorFogSettings(): RRESFogSettings | null {
        return this.eggFogSettings;
    }

    private rebuildFogSettings(): void {
        this.eggFogSettings = this.editorFogEnabled
            ? getBFGFogSettings(this.eggFog, this.eggFogPreset, scaleFactor)
            : null;
    }

    /**
     * Pushes the current fog at every model instance. Runs per frame so that models which appear
     * later — an imported mesh, an object preview spawned from a GOBJ — pick fog up too; the
     * per-instance identity check makes a no-change frame a handful of pointer compares.
     */
    private applyFogSettings(): void {
        for (let i = 0; i < this.baseObjects.length; i++) {
            const modelInstances = getModelInstances(this.baseObjects[i]);
            for (let j = 0; j < modelInstances.length; j++)
                modelInstances[j].setFogSettings(this.eggFogSettings);
        }
    }

    //#endregion

    /**
     * Re-applies one edited `posteffect/*` file without reloading the scene, so the post-effect
     * editor previews live. Bloom and DOF bake their parameters into GfxPrograms at construction,
     * so those two draw paths are rebuilt; every program and sampler they allocate comes from the
     * shared `GfxRenderCache`, which dedupes and owns them, so the old instance needs no destroy.
     *
     * Returns false when the file is not one this renderer consumes.
     */
    public applyEditorPostEffectFile(path: string, data: Uint8Array): boolean {
        const device = this.renderHelper.device;
        const cache = this.renderHelper.renderCache;
        const copy = data.slice();
        const buffer = new ArrayBufferSlice(copy.buffer, copy.byteOffset, copy.byteLength);
        const name = (path.split('/').pop() ?? path).toLowerCase();

        // Only `posteffect.bblm` (index 0) is the one the renderer draws; the numbered variants are
        // area-driven presets the game swaps in at runtime, which this renderer does not simulate.
        if (name === 'posteffect.bblm') {
            this.eggBloom = new EggDrawPathBloom(device, cache, parseBBLM(buffer));
            return true;
        }

        if (name === 'posteffect.bdof') {
            const previous = this.eggDOF;
            const next = new EggDrawPathDOF(device, cache, parseBDOF(buffer));
            // The indirect warp texture is uploaded once at scene load; carry its mapping across.
            if (previous !== null)
                next.getIndTextureMapping().copy(previous.getIndTextureMapping());
            this.eggDOF = next;
            return true;
        }

        if (name === 'posteffect.bfg') {
            this.setFogTable(parseBFG(buffer));
            return true;
        }

        if (name.endsWith('.blight')) {
            // `bindLightSetting` runs every frame in prepareToRender, so swapping the manager is
            // enough for every model instance to pick the new lights up on the next frame.
            this.eggLightManager = new EggLightManager(parseBLIGHT(buffer));
            return true;
        }

        return false;
    }

    //#endregion

    //#region Model mode: mesh picking and per-mesh editing

    private getEditorMeshPicker(): EditorMeshPicker {
        if (this.editorMeshPicker === null) {
            this.editorMeshPicker = new EditorMeshPicker(this.renderHelper.device);
            this.editorMeshPicker.sceneScale = scaleFactor;
            this.refreshEditorMeshSources();
        }
        return this.editorMeshPicker;
    }

    /**
     * (Re)collects the model instances the mesh picker works on: the course model and any
     * imported meshes. The skybox is excluded by default because it wraps the whole scene
     * and would swallow every click.
     */
    public refreshEditorMeshSources(): void {
        if (this.editorMeshPicker === null)
            return;
        const sources: EditorMeshSource[] = [];
        for (const object of this.baseObjects) {
            if (object instanceof EditorImportedModelRenderer) {
                sources.push({ archivePath: object.archivePath, modelInstance: object.modelInstance, placedInstanceId: object.id, isVisible: () => object.visible });
                continue;
            }
            if (!(object instanceof CourseBGRenderer))
                continue;
            if (!this.editorMeshIncludeSkybox && object.archivePath.toLowerCase().includes('vrcorn'))
                continue;
            sources.push({ archivePath: object.archivePath, modelInstance: object.modelInstance, isVisible: () => object.visible });
        }
        this.editorMeshPicker.setSources(sources);
    }

    public setEditorMeshIncludeSkybox(include: boolean): void {
        if (this.editorMeshIncludeSkybox === include)
            return;
        this.editorMeshIncludeSkybox = include;
        this.refreshEditorMeshSources();
    }

    /** Builds a world-space ray from normalized (0..1) viewport coordinates. */
    private buildEditorPickRay(normalizedX: number, normalizedY: number) {
        return pickRay(this.editorWorldFromClipMatrix, normalizedX, normalizedY);
    }

    /** The scene-space pick ray for normalized viewport coordinates. Diagnostics only. */
    public getEditorPickRay(normalizedX: number, normalizedY: number): { origin: number[]; direction: number[] } | null {
        const ray = this.buildEditorPickRay(normalizedX, normalizedY);
        return ray === null ? null : { origin: [...ray.origin], direction: [...ray.direction] };
    }

    /**
     * Picks the polygon group (or connected component) under the cursor.
     * Coordinates are normalized viewport coordinates (0..1, y down).
     */
    public pickEditorMesh(normalizedX: number, normalizedY: number, granularity: EditorMeshGranularity = 'component'): EditorMeshPickResult | null {
        const ray = this.buildEditorPickRay(normalizedX, normalizedY);
        if (ray === null)
            return null;
        return this.getEditorMeshPicker().pick(ray.origin, ray.direction, granularity);
    }

    /**
     * How far a scene-space ray travels before it hits drawn track geometry (scene units), or null
     * when it hits nothing. Faces the renderer culls are not hit, as in picking.
     */
    public raycastEditorMeshes(origin: ArrayLike<number>, direction: ArrayLike<number>): number | null {
        const dir = vec3.fromValues(direction[0], direction[1], direction[2]);
        if (vec3.length(dir) < 1e-9)
            return null;
        vec3.normalize(dir, dir);
        const hit = this.getEditorMeshPicker().pick(vec3.fromValues(origin[0], origin[1], origin[2]), dir, 'shape');
        return hit === null ? null : hit.distance;
    }

    /** Every mesh whose centre projects inside the given normalized rectangle. */
    public pickEditorMeshesInRect(
        normalizedX0: number, normalizedY0: number,
        normalizedX1: number, normalizedY1: number,
        granularity: EditorMeshGranularity = 'component',
    ): EditorMeshPickResult[] {
        if (!Number.isFinite(normalizedX0) || !Number.isFinite(normalizedY0) || !Number.isFinite(normalizedX1) || !Number.isFinite(normalizedY1))
            return [];
        const minX = Math.min(normalizedX0, normalizedX1);
        const maxX = Math.max(normalizedX0, normalizedX1);
        const minY = Math.min(normalizedY0, normalizedY1);
        const maxY = Math.max(normalizedY0, normalizedY1);
        const width = Math.max(1, this.editorOverlayViewportWidth);
        const height = Math.max(1, this.editorOverlayViewportHeight);
        return this.getEditorMeshPicker().pickInRect(minX, minY, maxX, maxY, (point) => {
            const projected = this.projectScenePoint(point);
            return projected === null ? null : { x: projected.x / width, y: projected.y / height };
        }, granularity);
    }

    /** Bounding box of a mesh target, in KMP/game units. */
    public getEditorMeshComponentBounds(target: EditorMeshTargetRef, applyEdits = true): EditorMeshBounds | null {
        return this.getEditorMeshPicker().getBounds(target, applyEdits);
    }

    public getEditorModelInstanceBounds(id: string): EditorMeshBounds | null {
        return this.getEditorMeshPicker().getInstanceBounds(id);
    }

    public getEditorMeshComponentCount(target: EditorMeshTargetRef): number {
        return this.getEditorMeshPicker().getComponentCount(target);
    }

    /** Applies an extra transform to a single draw call / component. Pass null to reset. */
    public setEditorMeshTransform(target: EditorMeshTargetRef, transform: EditorMeshTransformInput | null): boolean {
        return this.getEditorMeshPicker().setTransform(target, transform);
    }

    public setEditorMeshVisible(target: EditorMeshTargetRef, visible: boolean): boolean {
        return this.getEditorMeshPicker().setVisible(target, visible);
    }

    /**
     * Replaces the duplicates of a mesh. Each transform places one extra copy of the same
     * geometry, so the viewport shows what the exporter will bake into the model.
     */
    public setEditorMeshCopies(target: EditorMeshTargetRef, transforms: EditorMeshTransformInput[]): boolean {
        return this.getEditorMeshPicker().setCopies(target, transforms);
    }

    public clearEditorMeshEdits(): void {
        this.getEditorMeshPicker().clearAllEdits();
    }

    public listEditorMeshes() {
        return this.getEditorMeshPicker().listMeshes();
    }

    /** Sets the hovered/selected mesh highlight drawn through the debug-draw path. */
    public setEditorMeshHighlight(targets: Array<{ target: EditorMeshTargetRef; selected: boolean }>): void {
        if (targets.length === 0) {
            this.editorMeshHighlights = [];
            return;
        }
        const picker = this.getEditorMeshPicker();
        const highlights: EditorOverlayMeshHighlight[] = [];
        for (const entry of targets)
            highlights.push({ outlines: picker.getHighlightOutlines(entry.target), selected: entry.selected });
        this.editorMeshHighlights = highlights;
    }

    /**
     * Adds an imported object BRRES to the scene as course geometry (course lighting,
     * opaque sort layer). Returns an id for later update/remove.
     */
    public addEditorModelInstance(device: GfxDevice, brresBuffer: ArrayBufferSlice, modelName: string | null, matrix: mat4 | null): string | null {
        const id = `imported-${this.editorImportedInstanceSerial++}`;
        const archivePath = `./editor-imported/${id}.brres`;
        let rres: BRRES.RRES;
        try {
            rres = this.modelCache.ensureRRES(device, this, archivePath, brresBuffer);
        } catch (error) {
            console.warn('Failed to parse imported BRRES', error);
            return null;
        }
        const resolvedName = modelName ?? rres.mdl0[0]?.name ?? null;
        if (resolvedName === null)
            return null;
        const mdl0Model = this.modelCache.modelCache.get(resolvedName);
        if (mdl0Model === undefined)
            return null;
        const modelInstance = new MDL0ModelInstance(this.textureHolder, mdl0Model, resolvedName);
        modelInstance.setSortKeyLayer(GfxRendererLayer.OPAQUE);
        const renderer = new EditorImportedModelRenderer(id, archivePath, modelInstance);
        if (matrix !== null)
            mat4.copy(renderer.modelMatrix, matrix);
        else
            mat4.copy(renderer.modelMatrix, posMtx);
        this.editorImportedInstances.set(id, renderer);
        this.baseObjects.push(renderer);
        this.refreshEditorMeshSources();
        return id;
    }

    public updateEditorModelInstance(id: string, matrix: mat4): boolean {
        const renderer = this.editorImportedInstances.get(id);
        if (renderer === undefined)
            return false;
        mat4.copy(renderer.modelMatrix, matrix);
        this.editorMeshPicker?.invalidate();
        return true;
    }

    public setEditorModelInstanceVisible(id: string, visible: boolean): boolean {
        const renderer = this.editorImportedInstances.get(id);
        if (renderer === undefined)
            return false;
        renderer.visible = visible;
        return true;
    }

    public removeEditorModelInstance(device: GfxDevice, id: string): boolean {
        const renderer = this.editorImportedInstances.get(id);
        if (renderer === undefined)
            return false;
        this.editorImportedInstances.delete(id);
        const index = this.baseObjects.indexOf(renderer);
        if (index >= 0)
            this.baseObjects.splice(index, 1);
        renderer.destroy(device);
        this.refreshEditorMeshSources();
        return true;
    }

    public listEditorModelInstances(): string[] {
        return [...this.editorImportedInstances.keys()];
    }

    //#endregion

    //#region Surface picking: click a model, get its draw call and material (any mode)

    /**
     * Every model instance surface picking can hit: the course model and skybox, models placed
     * from the content browser, and every KMP object preview. Start-grid karts are not editable
     * surfaces and are left out.
     */
    public collectEditorSurfaceInstances(): EditorSurfaceInstance[] {
        const out: EditorSurfaceInstance[] = [];
        for (const object of this.baseObjects) {
            if (!object.visible)
                continue;
            if (object instanceof CourseBGRenderer) {
                const skybox = object.modelInstance.isSkybox || object.archivePath.toLowerCase().includes('vrcorn');
                out.push({ modelInstance: object.modelInstance, archivePath: object.archivePath, kind: skybox ? 'skybox' : 'course', objectIndex: null, objectId: null, objectName: null, placedInstanceId: null });
            } else if (object instanceof EditorImportedModelRenderer) {
                out.push({ modelInstance: object.modelInstance, archivePath: object.archivePath, kind: 'placed', objectIndex: null, objectId: null, objectName: null, placedInstanceId: object.id });
            } else if (object instanceof GobjPreviewRenderer) {
                const objectName = this.commonCache.objFlow.objects[object.gobj.objectId]?.name ?? null;
                for (const modelInstance of object.getModelInstances()) {
                    out.push({
                        modelInstance,
                        archivePath: this.modelCache.modelArchivePath.get(modelInstance.mdl0Model) ?? '',
                        kind: 'object',
                        objectIndex: object.gobj.editorIndex,
                        objectId: object.gobj.objectId,
                        objectName,
                        placedInstanceId: null,
                    });
                }
            }
        }
        return out;
    }

    /**
     * The surface under normalized viewport coordinates (0..1, y down), or null for empty space.
     * See `EditorSurfacePicker` for what is approximate.
     */
    public pickEditorSurface(normalizedX: number, normalizedY: number, options: { includeSkybox?: boolean; skipObject?: (objectIndex: number) => boolean } = {}): EditorSurfacePickResult | null {
        const ray = this.buildEditorPickRay(normalizedX, normalizedY);
        if (ray === null)
            return null;
        this.editorSurfacePicker.sceneScale = scaleFactor;
        // Objects the editor has hidden or made unpickable are looked through.
        const skip = options.skipObject;
        const instances = this.collectEditorSurfaceInstances().filter((entry) => skip === undefined || entry.objectIndex === null || !skip(entry.objectIndex));
        return this.editorSurfacePicker.pick(instances, ray.origin, ray.direction, options.includeSkybox ?? false);
    }

    /**
     * Replaces the surface highlight: single draw calls (`drawOpIndex`) and/or every draw call that
     * uses a material (`materialName`), optionally limited to one KMP object. Resolved every frame
     * against what is on screen, so it follows moving objects and survives an object rebuild.
     */
    public setEditorSurfaceHighlight(requests: EditorSurfaceHighlightRequest[]): void {
        this.editorSurfaceHighlightRequests = requests.map((request) => ({ ...request }));
    }

    private drawEditorSurfaceHighlights(modelObjects: ReadonlySet<number>): void {
        const objectPoints = this.editorOverlayData.points.filter((point) =>
            point.objectIndex !== undefined && (point.selected || point.hovered) && modelObjects.has(point.objectIndex));
        if (this.editorSurfaceHighlightRequests.length === 0 && objectPoints.length === 0)
            return;
        const instances = this.collectEditorSurfaceInstances();
        // Selected objects first, so a hover cannot starve the selection of the line budget.
        objectPoints.sort((a, b) => Number(b.selected) - Number(a.selected));
        for (const point of objectPoints)
            for (const draw of this.editorSurfacePicker.resolveObjectOutlines(instances, point.objectIndex!, point.selected))
                this.drawEditorOutline(draw.outline, draw.matrix, draw.selected);
        for (const draw of this.editorSurfacePicker.resolveHighlights(instances, this.editorSurfaceHighlightRequests))
            this.drawEditorOutline(draw.outline, draw.matrix, draw.selected);
    }

    /**
     * Live preview of `setDrawOpMaterial` (src/lib/materialSlots.ts): re-points one draw call of a
     * model at another material of the same model, on every live instance of that model, without
     * rebuilding the scene. When the two materials belong in different passes the draw op moves to
     * the end of the other draw list — the same move the byte-level edit makes — so draw-op
     * indices keep matching the archive.
     *
     * Returns false when the model is not loaded or either index is out of range; the caller then
     * falls back to a scene refresh.
     */
    public setEditorDrawOpMaterial(archivePath: string, modelName: string, drawOpIndex: number, materialIndex: number): boolean {
        const model = this.modelCache.findModel(archivePath, modelName);
        if (model === null)
            return false;
        const mdl0 = model.mdl0;
        const opa = mdl0.sceneGraph.drawOpaOps;
        const xlu = mdl0.sceneGraph.drawXluOps;
        if (!Number.isInteger(drawOpIndex) || drawOpIndex < 0 || drawOpIndex >= opa.length + xlu.length)
            return false;
        if (model.materialData[materialIndex] === undefined || mdl0.materials[materialIndex] === undefined)
            return false;
        const inOpaque = drawOpIndex < opa.length;
        const op = inOpaque ? opa[drawOpIndex] : xlu[drawOpIndex - opa.length];
        if (op.matId === materialIndex)
            return true;

        const instances: MDL0ModelInstance[] = [];
        for (const object of this.baseObjects)
            for (const instance of getModelInstances(object))
                if (instance.mdl0Model === model && !instances.includes(instance))
                    instances.push(instance);
        // An instance that does not line up with the model's draw lists cannot be patched by index.
        if (instances.some((instance) => instance.shapeInstances.length !== opa.length + xlu.length))
            return false;

        const oldTranslucent = mdl0.materials[op.matId]?.translucent ?? !inOpaque;
        const newTranslucent = mdl0.materials[materialIndex].translucent;
        const move = oldTranslucent !== newTranslucent && inOpaque === !oldTranslucent;
        let order: number[] | null = null;
        if (move) {
            const opaqueIndices = opa.map((_, i) => i);
            const translucentIndices = xlu.map((_, i) => opa.length + i);
            order = inOpaque
                ? [...opaqueIndices.filter((i) => i !== drawOpIndex), ...translucentIndices, drawOpIndex]
                : [...opaqueIndices, drawOpIndex, ...translucentIndices.filter((i) => i !== drawOpIndex)];
        }
        op.matId = materialIndex;
        if (move) {
            if (inOpaque) {
                opa.splice(drawOpIndex, 1);
                xlu.push(op);
            } else {
                xlu.splice(drawOpIndex - opa.length, 1);
                opa.push(op);
            }
        }

        const key = this.modelCache.modelArchivePath.get(model) ?? null;
        const rres = key !== null ? this.modelCache.rresCache.get(key) ?? null : null;
        for (const instance of instances) {
            const next = instance.replaceDrawOpMaterial(drawOpIndex, materialIndex, order);
            if (next === null)
                continue;
            instance.setVertexColorsEnabled(this.editorVertexColorsEnabled);
            instance.setTexturesEnabled(this.editorTexturesEnabled);
            next.setMaterialHacks({ disableLighting: !this.editorLightingEnabled });
            if (rres !== null && key !== null) {
                const isEnabled = (kind: string, name: string) => !this.editorDisabledAnimations.has(this.editorAnimationKey(key, kind, name));
                for (const srt0 of rres.srt0)
                    if (isEnabled('srt0', srt0.name))
                        next.bindSRT0(this.animationController, srt0);
                for (const pat0 of rres.pat0)
                    if (isEnabled('pat0', pat0.name))
                        next.bindPAT0(this.animationController, pat0);
                for (const clr0 of rres.clr0)
                    if (isEnabled('clr0', clr0.name))
                        next.bindCLR0(this.animationController, clr0);
            }
        }
        // The Model-mode picker caches material names and draw-op indices.
        this.refreshEditorMeshSources();
        return true;
    }

    /**
     * Where each loaded archive came from: `'track'` when the course archive had the file, `'common'`
     * when it was found in Common.szs (or the bundled object folders) instead.
     */
    public getEditorArchiveSource(archivePath: string): 'track' | 'common' | null {
        const key = this.modelCache.findArchiveKey(archivePath);
        if (key === null)
            return null;
        return this.courseArc.findFileData(key) !== null ? 'track' : 'common';
    }

    //#endregion

    public pickEditorHandle(normalizedX: number, normalizedY: number): EditorOverlayPick | null {
        if (!this.editorHelpersVisible || !Number.isFinite(normalizedX) || !Number.isFinite(normalizedY))
            return null;

        const targetX = normalizedX * this.editorOverlayViewportWidth;
        const targetY = normalizedY * this.editorOverlayViewportHeight;
        // Radii are CSS pixels; the overlay is measured in backbuffer pixels.
        const ratio = this.editorPixelRatio;
        const withinSq = (projected: { x: number; y: number }, radiusCss: number): number | null => {
            const dx = projected.x - targetX;
            const dy = projected.y - targetY;
            const distanceSq = dx * dx + dy * dy;
            const radius = radiusCss * ratio;
            return distanceSq <= radius * radius ? distanceSq : null;
        };

        // tangents can lie directly on the selected point's translation axis
        for (const point of this.editorOverlayData.points) {
            if (!point.id.startsWith('spline-'))
                continue;
            const projected = this.projectEditorOverlayPoint(point.position);
            if (projected && withinSq(projected, 7) !== null)
                return { kind: 'point', id: point.id };
        }

        // The transform gizmo wins over anything under it.
        let best: { result: EditorOverlayPick; score: number } | null = null;
        if ((this.editorOverlayData.tool === 'translate' || this.editorOverlayData.tool === 'scale') && this.editorOverlayData.centerHandle !== null) {
            const centerProjected = this.projectEditorOverlayPoint(this.editorOverlayData.centerHandle.position);
            const distanceSq = centerProjected !== null ? withinSq(centerProjected, 13) : null;
            if (distanceSq !== null)
                best = { result: { kind: 'center', id: this.editorOverlayData.centerHandle.ownerId }, score: distanceSq + centerProjected!.depth * 0.0001 };
        }
        for (let i = 0; i < this.editorOverlayData.planes.length; i++) {
            const plane = this.editorOverlayData.planes[i];
            const score = this.scorePlanePick(plane, targetX, targetY);
            if (score === null)
                continue;
            if (best === null || score < best.score)
                best = { result: { kind: 'plane', id: plane.ownerId, plane: plane.plane }, score };
        }
        for (let i = 0; i < this.editorOverlayData.axes.length; i++) {
            const axis = this.editorOverlayData.axes[i];
            const score = this.editorOverlayData.tool === 'rotate'
                ? this.scoreRotateRingPick(axis, targetX, targetY)
                : this.scoreAxisPick(axis, targetX, targetY);
            if (score === null)
                continue;
            if (best === null || score < best.score)
                best = { result: { kind: 'axis', id: axis.ownerId, axis: axis.axis }, score };
        }
        if (best !== null)
            return best.result;

        for (let i = 0; i < this.editorOverlayData.checkpointEndpoints.length; i++) {
            const endpoint = this.editorOverlayData.checkpointEndpoints[i];
            const projected = this.projectEditorOverlayPoint(endpoint.position);
            const distanceSq = projected !== null ? withinSq(projected, 11) : null;
            if (distanceSq === null)
                continue;
            const score = distanceSq + projected!.depth * 0.0001;
            if (best === null || score < best.score)
                best = { result: { kind: 'checkpointEndpoint', id: endpoint.id, side: endpoint.side }, score };
        }

        // A selected camera's look-at points are handles too.
        for (const gizmo of this.editorOverlayData.cameraGizmos ?? []) {
            if (!gizmo.selected)
                continue;
            const handles: Array<{ which: 'start' | 'end'; position: { x: number; y: number; z: number } }> = [
                { which: 'start', position: gizmo.viewStart },
                { which: 'end', position: gizmo.viewEnd },
            ];
            for (const handle of handles) {
                const projected = this.projectEditorOverlayPoint(handle.position);
                const distanceSq = projected !== null ? withinSq(projected, 11) : null;
                if (distanceSq === null)
                    continue;
                const score = distanceSq + projected!.depth * 0.0001;
                if (best === null || score < best.score)
                    best = { result: { kind: 'cameraViewPoint', id: gizmo.id, which: handle.which }, score };
            }
        }
        if (best !== null)
            return best.result;

        // Objects whose model is on screen are picked through their surface, not a marker.
        const modelObjects = this.collectEditorModelObjectIndices();
        for (let i = 0; i < this.editorOverlayData.points.length; i++) {
            const point = this.editorOverlayData.points[i];
            if (point.objectIndex !== undefined && modelObjects.has(point.objectIndex))
                continue;
            const projected = this.projectEditorOverlayPoint(point.position);
            const distanceSq = projected !== null ? withinSq(projected, point.selected ? 13 : 10) : null;
            if (distanceSq === null)
                continue;
            // Prefer the nearer marker when two overlap on screen.
            const score = distanceSq + projected!.depth * 0.0001 - (point.selected ? 4 * ratio * ratio : 0);
            if (best === null || score < best.score)
                best = { result: { kind: 'point', id: point.id }, score };
        }

        return best?.result ?? null;
    }

    public pickEditorPointsInRect(normalizedX0: number, normalizedY0: number, normalizedX1: number, normalizedY1: number): string[] {
        if (!this.editorHelpersVisible || !Number.isFinite(normalizedX0) || !Number.isFinite(normalizedY0) || !Number.isFinite(normalizedX1) || !Number.isFinite(normalizedY1))
            return [];

        const minX = Math.min(normalizedX0, normalizedX1) * this.editorOverlayViewportWidth;
        const maxX = Math.max(normalizedX0, normalizedX1) * this.editorOverlayViewportWidth;
        const minY = Math.min(normalizedY0, normalizedY1) * this.editorOverlayViewportHeight;
        const maxY = Math.max(normalizedY0, normalizedY1) * this.editorOverlayViewportHeight;
        const ids: string[] = [];
        for (let i = 0; i < this.editorOverlayData.points.length; i++) {
            const point = this.editorOverlayData.points[i];
            if (point.id.startsWith('spline-'))
                continue;
            const projected = this.projectEditorOverlayPoint(point.position);
            if (projected === null)
                continue;
            if (projected.x < minX || projected.x > maxX || projected.y < minY || projected.y > maxY)
                continue;
            ids.push(point.id);
        }
        return ids;
    }

    public createPanels(): UI.Panel[] {
        const renderHacksPanel = new UI.Panel();
        renderHacksPanel.customHeaderBackgroundColor = UI.COOL_BLUE_COLOR;
        renderHacksPanel.setTitle(UI.RENDER_HACKS_ICON, 'Render Hacks');
        const mirrorCheckbox = new UI.Checkbox('Mirror Courses');
        mirrorCheckbox.onchanged = () => {
            this.setMirrored(mirrorCheckbox.checked);
        };
        renderHacksPanel.contents.appendChild(mirrorCheckbox.elem);
        const enableVertexColorsCheckbox = new UI.Checkbox('Enable Vertex Colors', true);
        enableVertexColorsCheckbox.onchanged = () => {
            const v = enableVertexColorsCheckbox.checked;
            for (let i = 0; i < this.baseObjects.length; i++)
                this.baseObjects[i].setVertexColorsEnabled(v);
        };
        renderHacksPanel.contents.appendChild(enableVertexColorsCheckbox.elem);
        const enableTextures = new UI.Checkbox('Enable Textures', true);
        enableTextures.onchanged = () => {
            const v = enableTextures.checked;
            for (let i = 0; i < this.baseObjects.length; i++)
                this.baseObjects[i].setTexturesEnabled(v);
        };
        renderHacksPanel.contents.appendChild(enableTextures.elem);
        const enablePostProcessing = new UI.Checkbox('Enable Post-Processing', true);
        enablePostProcessing.onchanged = () => {
            const v = enablePostProcessing.checked;
            this.enablePostProcessing = v;
        };
        renderHacksPanel.contents.appendChild(enablePostProcessing.elem);
        const showDebugThumbnails = new UI.Checkbox('Show Debug Thumbnails', false);
        showDebugThumbnails.onchanged = () => {
            const v = showDebugThumbnails.checked;
            this.renderHelper.debugThumbnails.enabled = v;
        };
        renderHacksPanel.contents.appendChild(showDebugThumbnails.elem);

        if (this.renderHelper.device.queryLimits().wireframeSupported) {
            const wireframe = new UI.Checkbox('Wireframe', false);
            wireframe.onchanged = () => {
                const v = wireframe.checked;
                this.wireframe = v;
            };
            renderHacksPanel.contents.appendChild(wireframe.elem);
        }

        return [renderHacksPanel];
    }

    private placementId: number | null = null;
    private placementModel: MDL0ModelInstance | null = null;
    private placementPoint: EditorOverlayVec | null = null;

    private createPlacementModel(id: number): MDL0ModelInstance | null {
        const flow = this.commonCache.objFlow.objects[id];
        if (!flow) return null;
        const placed = this.baseObjects.find(obj => obj instanceof GobjPreviewRenderer && obj.gobj.objectId === id);
        let model = placed && getModelInstances(placed)[0]?.mdl0Model;
        const key = model && this.modelCache.modelArchivePath.get(model);
        let archive = key ? this.modelCache.rresCache.get(key) : undefined;
        if (!model) {
            for (const name of getObjFlowResourceNames(flow)) {
                if (!/\.brres$/i.test(name)) continue;
                const path = './' + name;
                const data = this.courseArc.findFileData(path) ?? this.commonCache.findFileData(path);
                if (!data) continue;
                archive = this.modelCache.ensureRRES(this.renderHelper.device, this, path, data);
                const models = this.modelCache.modelsByRRES.get(archive);
                model = models?.get(flow.name) ?? models?.get(name.slice(0, -6)) ?? models?.values().next().value;
                if (model) break;
            }
        }
        if (!model) return null;
        const instance = new MDL0ModelInstance(this.textureHolder, model, model.mdl0.name);
        if (archive) instance.bindRRESAnimations(this.animationController, archive, null);
        instance.setSortKeyLayer(GfxRendererLayer.TRANSLUCENT);
        for (const material of instance.materialInstances) {
            material.setMaterialHacks({ editorPlacement: true });
            const flags = material.materialHelper.megaStateFlags;
            setAttachmentStateSimple(flags, { blendMode: GfxBlendMode.Add, blendSrcFactor: GfxBlendFactor.SrcAlpha, blendDstFactor: GfxBlendFactor.OneMinusSrcAlpha });
            flags.depthWrite = false;
        }
        return instance;
    }

    public setEditorPlacement(id: number | null, point?: EditorOverlayVec, rotation?: EditorOverlayVec, scale?: EditorOverlayVec): void {
        this.placementPoint = point ?? null;
        if (id === null || !point) return;
        if (this.placementId !== id) {
            this.placementId = id;
            this.placementModel?.releaseMorphBuffers(this.renderHelper.device);
            this.placementModel = null;
            try {
                this.placementModel = this.createPlacementModel(id);
            } catch (error) {
                console.warn('Could not preview object', id, error);
            }
        }
        const model = this.placementModel;
        if (!model) return;
        const s = id === 0x65 ? 0.9 : 1;
        const rad = MathConstants.DEG_TO_RAD;
        computeModelMatrixSRT(model.modelMatrix, (scale?.x ?? 1) * s, (scale?.y ?? 1) * s, (scale?.z ?? 1) * s,
            (rotation?.x ?? 0) * rad, (rotation?.y ?? 0) * rad, (rotation?.z ?? 0) * rad, point.x, point.y, point.z);
        mat4.mul(model.modelMatrix, posMtx, model.modelMatrix);
    }

    private drawPlaytestItems(device: GfxDevice, viewerInput: Viewer.ViewerRenderInput) {
        const state = this.itemState;
        if (!state || this.raceFrame === null) return;
        const frame = this.raceFrame;
        const draw = (slot: number, name: string, x: number, y: number, z: number, yaw: number, scale = 1) => {
            const key = name + '/' + slot;
            if (!this.itemModels.has(key)) {
                const buffer = this.commonCache.findFileData('./' + name + '.brres');
                this.itemModels.set(key, null);
                if (!buffer) return;
                try {
                    const rres = this.modelCache.ensureRRES(device, this, 'playtest/' + name + '.brres', buffer);
                    const models = rres.mdl0.map(m => {
                        const model = assertExists(this.modelCache.modelsByRRES.get(rres)?.get(m.name));
                        const instance = new MDL0ModelInstance(this.textureHolder, model, m.name);
                        instance.bindRRESAnimations(this.animationController, rres, null);
                        return instance;
                    });
                    this.itemModels.set(key, models);
                } catch (error) {
                    console.warn('Unable to load Play item', name, error);
                }
            }
            for (const model of this.itemModels.get(key) ?? []) {
                if (this.eggLightManager) model.bindLightSetting(this.eggLightManager.lightSetting);
                computeModelMatrixSRT(model.modelMatrix, scale, scale, scale, 0, yaw, 0, x, y, z);
                mat4.mul(model.modelMatrix, posMtx, model.modelMatrix);
                model.prepareToRender(device, this.renderHelper.renderInstManager, viewerInput);
            }
        };
        const names: Record<number, string> = { 0: 'koura_green', 1: 'koura_red', 2: 'banana', 4: 'kinoko', 6: 'bomb' };
        state.hazards?.forEach((hazard, i) => {
            const name = hazard.exploding ? 'bombCore' : names[hazard.id];
            if (!name) return;
            const { x, y, z } = hazard.position;
            const yaw = hazard.id <= 1 ? frame * 0.3 : Math.atan2(hazard.velocity.x, hazard.velocity.z);
            draw(i, name, x, y, z, yaw, hazard.exploding ? 3 : 1);
        });
        const active = state.item?.activeId;
        if (active === 9 || active === 14) {
            const up = state.gravityUp ?? { x: 0, y: 1, z: 0 };
            const { x, y, z } = state.position;
            const height = 300 + 15 * Math.sin(frame * 0.1);
            draw(16, active === 14 ? 'kumo' : 'star', x + up.x * height, y + up.y * height, z + up.z * height, frame * 0.08);
        }
    }

    protected prepareToRender(device: GfxDevice, viewerInput: Viewer.ViewerRenderInput): void {
        // Editor: one tick per rendered frame, so the surface picker knows which instances are on screen.
        editorFrameClock.frame++;
        const sceneTimeMs = this.calcEditorAnimationTimeMs(viewerInput.time);
        if (this.raceFrame !== null)
            this.animationController.setTimeInFrames(this.raceFrame);
        else
            this.animationController.setTimeInMilliseconds(sceneTimeMs);
        this.editorOverlayTimeMs = viewerInput.time;
        mat4.copy(this.editorOverlayClipFromWorldMatrix, viewerInput.camera.clipFromWorldMatrix);
        mat4.invert(this.editorWorldFromClipMatrix, this.editorOverlayClipFromWorldMatrix);
        vec3.set(this.editorCameraWorldPosition, viewerInput.camera.worldMatrix[12], viewerInput.camera.worldMatrix[13], viewerInput.camera.worldMatrix[14]);
        vec3.normalize(this.editorCameraBack, vec3.set(this.editorCameraBack, viewerInput.camera.worldMatrix[8], viewerInput.camera.worldMatrix[9], viewerInput.camera.worldMatrix[10]));
        mat4.copy(this.editorPlaytestCameraWorld, viewerInput.camera.worldMatrix);
        this.editorCameraOrthographic = viewerInput.camera.isOrthographic;
        this.editorOverlayViewportWidth = viewerInput.backbufferWidth;
        this.editorOverlayViewportHeight = viewerInput.backbufferHeight;
        this.renderHelper.debugDraw.beginFrame(viewerInput.camera.projectionMatrix, viewerInput.camera.viewMatrix, viewerInput.backbufferWidth, viewerInput.backbufferHeight);

        if (this.eggDOF !== null)
            this.eggDOF.updateScroll(this.animationController.getTimeInFrames() * 2.0);
        for (const object of this.baseObjects) {
            const lighting = object instanceof CourseBGRenderer ? this.editorPlayback.get(object.archivePath)?.updateLights() : null;
            const setting = lighting ?? this.eggLightManager?.lightSetting;
            if (setting)
                object.bindLightSetting(setting);
        }
        this.applyFogSettings();

        const template = this.renderHelper.pushTemplateRenderInst();
        fillSceneParamsDataOnTemplate(template, viewerInput);
        if (this.wireframe)
            template.setMegaStateFlags({ wireframe: true });
        this.renderHelper.renderInstManager.setCurrentList(this.renderInstListMain);
        if (this.editorViewMode !== 'dev') {
            this.sampleMotion(sceneTimeMs, this.raceFrame);
            this.drawPlaytestItems(device, viewerInput);
            if (this.placementPoint && this.editorHelpersVisible && !this.editorPlaytestActive) {
                if (this.placementModel) this.placementModel.prepareToRender(device, this.renderHelper.renderInstManager, viewerInput);
                else this.renderHelper.debugDraw.drawSphereLine(this.toScenePosition(this.editorOverlayScratchA, this.placementPoint),
                    60 * scaleFactor, colorNewFromRGBA(0.25, 0.76, 1, 0.8), 12, editorOverlayLineOptions);
            }
            this.objectEffects.begin(this.animationController.getTimeInFrames(), this.raceFrame, viewerInput.camera.worldMatrix);
            for (const object of this.baseObjects) {
                object.prepareToRender(device, this.renderHelper.renderInstManager, viewerInput);
                if (this.attackBoundsIndex !== null && this.editorHelpersVisible && !this.editorPlaytestActive &&
                    object instanceof PakkunRenderer && object.visible && object.gobj.editorIndex === this.attackBoundsIndex) {
                    const g = object.gobj;
                    const center = this.editorOverlayScratchA;
                    vec3.scale(center, gobjPosition(g), scaleFactor);
                    this.renderHelper.debugDraw.drawSphereLine(center, PAKKUN_RANGE * scaleFactor, colorNewFromRGBA(1, 0.73, 0.14, 0.76), 64, editorOverlayLineOptions);
                    const head = pakkunHead(object.attackFrame);
                    const [, up, forward] = gobjBasis(g);
                    vec3.scaleAndAdd(center, center, up, head.y * g.scaleX * scaleFactor);
                    vec3.scaleAndAdd(center, center, forward, head.z * g.scaleX * scaleFactor);
                    this.renderHelper.debugDraw.drawSphereLine(center, object.radius * Math.abs(g.scaleX) * scaleFactor, colorNewFromRGBA(1, 0.2, 0.1, 1), 32, editorOverlayLineOptions);
                }
                if (!(object instanceof GobjPreviewRenderer) || !this.objectEffects.has(object.gobj.editorIndex))
                    continue;
                const index = object.gobj.editorIndex;
                if (!object.visible) {
                    this.objectEffects.reset(index);
                    continue;
                }
                if (object instanceof GameMotionRenderer) {
                    const models = object.getModelInstances();
                    const count = object instanceof RouteGroupRenderer || object instanceof ThwompRenderer ? models.length : 1;
                    for (let i = 0; i < count; i++) {
                        const model = count === 1 ? object.firstDrawn : models[i];
                        const pose = model && object.particleStates[i] !== 'hidden' ? model.modelMatrix : null;
                        this.objectEffects.update(this.renderHelper.renderInstManager, index, pose, i, object.particleStates[i]);
                    }
                } else {
                    this.objectEffects.update(this.renderHelper.renderInstManager, index, object.modelMatrix, 0, object.particleStates[0]);
                }
            }
            this.objectEffects.submit(this.renderHelper.renderInstManager, viewerInput.camera.viewMatrix);
        }
        this.drawEditorOverlay();
        this.renderHelper.renderInstManager.popTemplate();
    }

    public render(device: GfxDevice, viewerInput: Viewer.ViewerRenderInput) {
        const renderInstManager = this.renderHelper.renderInstManager;

        const mainColorDesc = makeBackbufferDescSimple(GfxrAttachmentSlot.Color0, viewerInput, standardFullClearRenderPassDescriptor);
        const mainDepthDesc = makeBackbufferDescSimple(GfxrAttachmentSlot.DepthStencil, viewerInput, standardFullClearRenderPassDescriptor);

        const builder = this.renderHelper.renderGraph.newGraphBuilder();

        this.renderHelper.pushTemplateRenderInst();

        const mainColorTargetID = builder.createRenderTargetID(mainColorDesc, 'Main Color');
        const mainDepthTargetID = builder.createRenderTargetID(mainDepthDesc, 'Main Depth');
        builder.pushPass((pass) => {
            pass.setDebugName('Main');
            pass.attachRenderTargetID(GfxrAttachmentSlot.Color0, mainColorTargetID);
            pass.attachRenderTargetID(GfxrAttachmentSlot.DepthStencil, mainDepthTargetID);
            pass.exec((passRenderer) => {
                this.renderInstListMain.drawOnPassRenderer(this.renderHelper.renderCache, passRenderer);
            });
        });

        const allowDOF = this.editorDOFMode !== 'off';
        const allowBloom = this.editorBloomEnabled;
        if (this.enablePostProcessing && ((allowDOF && this.eggDOF !== null) || (allowBloom && this.eggBloom !== null))) {
            const mainResolveTextureID = builder.resolveRenderTarget(mainColorTargetID);

            if (allowDOF && this.eggDOF !== null)
                this.eggDOF.pushPassesDOF(builder, renderInstManager, viewerInput.camera, mainColorTargetID, mainDepthTargetID, mainResolveTextureID);
            if (allowBloom && this.eggBloom !== null)
                this.eggBloom.pushPassesBloom(builder, renderInstManager, mainColorTargetID, mainResolveTextureID);
        }

        // DebugDraw finalizes this frame's geometry when the pass is added.
        this.prepareToRender(device, viewerInput);
        this.renderHelper.debugDraw.pushPasses(builder, mainColorTargetID, mainDepthTargetID);
        this.renderHelper.debugThumbnails.pushPasses(builder, renderInstManager, mainColorTargetID, viewerInput.mouseLocation);

        this.renderHelper.antialiasingSupport.pushPasses(builder, viewerInput, mainColorTargetID);
        builder.resolveRenderTargetToExternalTexture(mainColorTargetID, viewerInput.onscreenTexture);

        renderInstManager.popTemplate();

        this.renderHelper.prepareToRender();
        builder.execute();
        this.renderInstListMain.reset();
    }

    public destroy(device: GfxDevice): void {
        this.editorMeshPicker?.destroy();
        this.editorMeshPicker = null;
        this.placementModel?.releaseMorphBuffers(device);
        this.objectEffects.destroy(device);
        this.renderHelper.destroy();
        this.textureHolder.destroy(device);
        this.modelCache.destroy(device);
        for (let i = 0; i < this.baseObjects.length; i++)
            this.baseObjects[i].destroy(device);
    }

    private drawEditorOverlay(): void {
        // A playtest is a race, not an editing session: no gizmos, no path lines, no handles.
        if (this.editorPlaytestActive) {
            this.editorPlaytestKartRenderer?.drawEffects(this.renderHelper.debugDraw, this.editorOverlayTimeMs, this.editorPlaytestCameraWorld);
            return;
        }
        if (!this.editorHelpersVisible)
            return;
        const debugDraw = this.renderHelper.debugDraw;
        const overlay = this.editorOverlayRenderer;
        overlay.begin({
            clipFromWorld: this.editorOverlayClipFromWorldMatrix,
            width: this.editorOverlayViewportWidth,
            height: this.editorOverlayViewportHeight,
            pixelRatio: this.editorPixelRatio,
            worldScale: scaleFactor,
            eye: this.editorCameraWorldPosition,
            orthographic: this.editorCameraOrthographic,
        });

        const solidCollision = this.editorViewMode === 'dev';
        for (let i = 0; i < this.editorOverlayData.collisionTriangles.length; i++) {
            const triangle = this.editorOverlayData.collisionTriangles[i];
            debugDraw.drawTriSolidP(
                this.toScenePosition(this.editorOverlayScratchA, triangle.a),
                this.toScenePosition(this.editorOverlayScratchB, triangle.b),
                this.toScenePosition(this.editorOverlayScratchC, triangle.c),
                getCollisionOverlayColor(triangle.typeIndex, solidCollision),
                editorOverlayCollisionOptions,
            );
        }

        for (let i = 0; i < this.editorOverlayData.routeDeviationSegments.length; i++)
            this.drawEditorRouteDeviationSegment(this.editorOverlayData.routeDeviationSegments[i]);

        for (let i = 0; i < this.editorOverlayData.lines.length; i++)
            this.drawEditorRouteLine(this.editorOverlayData.lines[i]);

        for (let i = 0; i < this.editorOverlayData.checkpointWalls.length; i++)
            this.drawEditorCheckpointWall(this.editorOverlayData.checkpointWalls[i]);

        for (let i = 0; i < this.editorOverlayData.areaVolumes.length; i++)
            this.drawEditorAreaVolume(this.editorOverlayData.areaVolumes[i]);

        if (this.editorGravityOverlay !== null)
            this.drawEditorGravityOverlay(this.editorGravityOverlay);

        const modelObjects = this.collectEditorModelObjectIndices();
        for (let i = 0; i < this.editorOverlayData.objectBounds.length; i++) {
            const bounds = this.editorOverlayData.objectBounds[i];
            if (!modelObjects.has(bounds.objectIndex))
                this.drawEditorObjectBounds(bounds);
        }

        if (!this.editorStartPreviewObjects.some((object) => object.visible))
            for (let i = 0; i < this.editorOverlayData.startSlots.length; i++)
                this.drawEditorStartSlot(this.editorOverlayData.startSlots[i]);

        const fillPreview = this.editorOverlayData.fillBetweenPreview;
        for (let i = 0; i < fillPreview.length; i++) {
            if (i > 0)
                overlay.line(fillPreview[i - 1].position, fillPreview[i].position, editorLineStyles.draw.color, 1.25, { dash: 4 });
            const projected = overlay.project(this.editorOverlayProjected, fillPreview[i].position);
            if (projected !== null)
                overlay.marker(projected, 'diamondHollow', 6, editorMarkerStyles.insertPreview.color, { onTop: true });
        }

        this.editorOutlineLineBudget = editorOutlineMaxLines;
        this.drawEditorSurfaceHighlights(modelObjects);

        for (const highlight of this.editorMeshHighlights)
            this.drawEditorMeshHighlight(highlight);

        for (const gizmo of this.editorOverlayData.cameraGizmos ?? [])
            if (gizmo.selected || gizmo.hovered)
                this.drawEditorCameraGizmo(gizmo);
        if ((this.editorOverlayData.cameraGizmos ?? []).some((gizmo) => gizmo.selected))
            for (const link of this.editorOverlayData.cameraChainLinks ?? [])
                this.drawEditorCameraChainLink(link);

        this.drawEditorMarkers(modelObjects);

        for (let i = 0; i < this.editorOverlayData.checkpointEndpoints.length; i++) {
            const endpoint = this.editorOverlayData.checkpointEndpoints[i];
            const projected = overlay.project(this.editorOverlayProjected, endpoint.position);
            if (projected !== null)
                overlay.marker(projected, 'square', 5, endpoint.side === 'left' ? [0.96, 0.97, 1.0, 1] : editorSelectionColor, { onTop: true });
        }

        overlay.flush(debugDraw);

        // The transform gizmo stays a world-space handle and draws last, over the markers.
        if (this.editorOverlayData.centerHandle !== null) {
            const centerHandleLength = this.editorOverlayData.axes.length > 0
                ? vec3.distance(
                    this.toScenePosition(this.editorOverlayScratchA, this.editorOverlayData.axes[0].a),
                    this.toScenePosition(this.editorOverlayScratchB, this.editorOverlayData.axes[0].b),
                )
                : 0;
            this.drawEditorCenterHandle(this.editorOverlayData.centerHandle, centerHandleLength);
        }
        for (let i = 0; i < this.editorOverlayData.planes.length; i++)
            this.drawEditorPlaneHandle(this.editorOverlayData.planes[i]);
        for (let i = 0; i < this.editorOverlayData.axes.length; i++) {
            const axis = this.editorOverlayData.axes[i];
            if (this.editorOverlayData.tool === 'rotate')
                this.drawEditorRotateHandle(axis);
            else
                this.drawEditorLinearHandle(axis, this.editorOverlayData.tool);
        }
    }

    /** KMP object indices whose preview has a live model: those show the model, not a marker. */
    private collectEditorModelObjectIndices(): Set<number> {
        const out = new Set<number>();
        for (const object of this.baseObjects) {
            if (!(object instanceof GobjPreviewRenderer) || !object.visible)
                continue;
            if (object.getModelInstances().length > 0)
                out.add(object.gobj.editorIndex);
        }
        return out;
    }

    private editorLineColor(line: EditorOverlayLine, kind: EditorLineKind): OverlayRgba {
        const style = editorLineStyles[kind];
        const alpha = line.alpha ?? style.color[3];
        const base: OverlayRgba = line.color !== undefined ? [line.color[0], line.color[1], line.color[2], alpha] : [style.color[0], style.color[1], style.color[2], alpha];
        return line.selected ? brightenOverlayColor([base[0], base[1], base[2], 1], 0.2) : base;
    }

    private drawEditorRouteLine(line: EditorOverlayLine): void {
        const kind = line.kind ?? lineKindForSection(line.section);
        const style = editorLineStyles[kind];
        this.editorOverlayRenderer.line(line.a, line.b, this.editorLineColor(line, kind), line.selected ? style.width + 0.75 : style.width, {
            arrow: line.arrow ?? style.arrow,
            dash: style.dash,
            onTop: kind === 'draw' || kind === 'link',
        });
    }

    /** Every point marker, selected ones last so they sit on top. */
    private drawEditorMarkers(modelObjects: ReadonlySet<number>): void {
        const points = this.editorOverlayData.points;
        for (let i = 0; i < points.length; i++)
            if (!points[i].selected)
                this.drawEditorMarker(points[i], modelObjects);
        for (let i = 0; i < points.length; i++)
            if (points[i].selected)
                this.drawEditorMarker(points[i], modelObjects);
    }

    private drawEditorMarker(point: EditorOverlayPoint, modelObjects: ReadonlySet<number>): void {
        // Objects with a model are their own handle: the outline shows hover and selection.
        if (point.objectIndex !== undefined && modelObjects.has(point.objectIndex))
            return;
        const overlay = this.editorOverlayRenderer;
        const projected = overlay.project(this.editorOverlayProjected, point.position);
        if (projected === null || !overlay.isOnScreen(projected))
            return;
        const style = editorMarkerStyles[point.kind ?? markerKindForSection(point.section)];
        const base: OverlayRgba = point.specialColor === 'bulletBillCantStop'
            ? editorWarningColor
            : point.color !== undefined ? [point.color[0], point.color[1], point.color[2], 1] : style.color;
        const fill = point.selected ? editorSelectionColor : point.hovered ? brightenOverlayColor(base) : base;
        const distanceScale = point.selected ? 1 : markerDistanceScale(projected.distance);
        const size = (style.size + (point.selected ? 2.5 : point.hovered ? 1.5 : 0)) * distanceScale;
        let angle: number | undefined;
        if (style.directional) {
            const facing = point.facing;
            angle = (facing !== undefined ? overlay.screenAngle(point.position, facing, 400) : null) ?? -Math.PI / 2;
            // screenAngle reuses the scratch projections; project this point again.
            overlay.project(this.editorOverlayProjected, point.position);
        }
        overlay.marker(this.editorOverlayProjected, style.shape, size, fill, {
            angle,
            onTop: point.selected || point.kind === 'linkHandle' || point.kind === 'drawHandle',
            ring: point.invalid ? editorInvalidColor : null,
        });
    }

    //#region Camera (CAME) gizmos

    /** The selected (or hovered) camera's extras: look-at path, frustum, route and its label. */
    private drawEditorCameraGizmo(gizmo: EditorOverlayCameraGizmo): void {
        const overlay = this.editorOverlayRenderer;
        const color: OverlayRgba = gizmo.selected ? editorSelectionColor : brightenOverlayColor(editorMarkerStyles.camera.color, 0.2);
        const faint: OverlayRgba = [color[0], color[1], color[2], gizmo.selected ? 0.75 : 0.45];

        if (gizmo.selected && gizmo.routePoints.length > 1) {
            const routeColor = editorLineStyles.cameraRoute.color;
            for (let i = 0; i + 1 < gizmo.routePoints.length; i++)
                overlay.line(gizmo.routePoints[i], gizmo.routePoints[i + 1], routeColor, 1.75, { arrow: true });
            overlay.line(gizmo.position, gizmo.routePoints[0], routeColor, 1.25, { dash: 5 });
        }

        // Look-at path: camera to the start view point, then on to the end view point.
        overlay.line(gizmo.position, gizmo.viewStart, faint, 1.25, { dash: 5 });
        const hasViewEnd = gizmo.viewEnd.x !== gizmo.viewStart.x || gizmo.viewEnd.y !== gizmo.viewStart.y || gizmo.viewEnd.z !== gizmo.viewStart.z;
        if (hasViewEnd)
            overlay.line(gizmo.viewStart, gizmo.viewEnd, faint, 1.5, { arrow: true });
        if (!gizmo.selected)
            return;

        const start = overlay.project(this.editorOverlayProjected, gizmo.viewStart);
        if (start !== null)
            overlay.marker(start, 'crosshair', 6.5, color, { onTop: true });
        if (hasViewEnd) {
            const end = overlay.project(this.editorOverlayProjected, gizmo.viewEnd);
            if (end !== null)
                overlay.marker(end, 'crosshair', 5.5, brightenOverlayColor(color, 0.3), { onTop: true });
        }

        this.drawEditorCameraFrustum(gizmo.position, gizmo.viewStart, gizmo.zoomStart, color);
        if (Math.abs(gizmo.zoomEnd - gizmo.zoomStart) > 0.01 || hasViewEnd)
            this.drawEditorCameraFrustum(gizmo.position, hasViewEnd ? gizmo.viewEnd : gizmo.viewStart, gizmo.zoomEnd, faint);

        // A selected camera already has its name in Details, and the gizmo would sit on the text.
        const label = gizmo.openingOrder > 0 ? `${gizmo.openingOrder}. ${gizmo.label}` : gizmo.label;
        const anchor = gizmo.selected ? null : overlay.project(this.editorOverlayProjected, gizmo.position);
        if (anchor !== null) {
            const ratio = this.editorPixelRatio;
            this.renderHelper.debugDraw.drawScreenText(label, anchor.x, anchor.y - 30 * ratio, colorNewFromRGBA(1, 1, 1, 0.92), {
                flags: DebugDrawFlags.NoDepthTest,
                fontSize: Math.round(13 * ratio),
                textAlign: 'center',
            });
        }
    }

    private drawEditorCameraFrustum(
        position: { x: number; y: number; z: number },
        target: { x: number; y: number; z: number },
        fovDegrees: number,
        color: OverlayRgba,
    ): void {
        const apex = this.toScenePosition(this.editorOverlayScratchD, position);

        const forward = vec3.set(
            this.editorOverlayScratchE,
            (target.x - position.x) * scaleFactor,
            (target.y - position.y) * scaleFactor,
            (target.z - position.z) * scaleFactor,
        );
        if (vec3.squaredLength(forward) < 1e-8)
            vec3.set(forward, 0, 0, 1);
        const length = Math.min(editorCameraFrustumLength, Math.max(editorCameraFrustumMinLength, vec3.length(forward) * 0.3));
        vec3.normalize(forward, forward);

        const right = vec3.set(this.editorOverlayScratchF, -forward[2], 0, forward[0]);
        if (vec3.squaredLength(right) < 1e-8)
            vec3.set(right, 1, 0, 0);
        vec3.normalize(right, right);
        const up = vec3.cross(this.editorOverlayScratchG, right, forward);
        vec3.normalize(up, up);

        const halfHeight = Math.tan((Math.max(1, Math.min(179, fovDegrees)) * Math.PI) / 360) * length;
        const halfWidth = halfHeight * (16 / 9);
        const corners: vec3[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => vec3.fromValues(
            apex[0] + forward[0] * length + right[0] * halfWidth * sx + up[0] * halfHeight * sy,
            apex[1] + forward[1] * length + right[1] * halfWidth * sx + up[1] * halfHeight * sy,
            apex[2] + forward[2] * length + right[2] * halfWidth * sx + up[2] * halfHeight * sy,
        ));
        const overlay = this.editorOverlayRenderer;
        for (let i = 0; i < 4; i++) {
            const c = corners[i], n = corners[(i + 1) % 4];
            overlay.lineScene(apex[0], apex[1], apex[2], c[0], c[1], c[2], color, 1.25);
            overlay.lineScene(c[0], c[1], c[2], n[0], n[1], n[2], color, 1.25);
        }
    }

    private drawEditorCameraChainLink(link: EditorOverlayCameraChainLink): void {
        this.editorOverlayRenderer.line(link.from, link.to, [1.0, 0.9, 0.4, 0.55], 1.25, { arrow: true, dash: 7 });
    }

    //#endregion

    /**
     * Draws a mesh's outline as seen from the camera this frame: its open edges and its silhouette,
     * not every triangle edge. `matrix` places the mesh in the scene (null: already scene space).
     */
    private drawEditorOutline(mesh: OutlineMesh, matrix: mat4 | null, selected: boolean): void {
        if (this.editorOutlineLineBudget <= 0)
            return;
        const overlay = this.editorOverlayRenderer;
        const color = selected ? editorSelectionColor : editorHoverOutlineColor;
        const width = selected ? 2 : 1.25;
        const eye = this.editorOverlayScratchA;
        if (this.editorCameraOrthographic)
            vec3.copy(eye, this.editorCameraBack);
        else
            vec3.copy(eye, this.editorCameraWorldPosition);
        if (matrix !== null) {
            // Facing is tested in the mesh's own space, so bring the viewpoint there.
            if (mat4.invert(this.editorOutlineInverse, matrix) === null)
                return;
            if (this.editorCameraOrthographic) {
                const m = this.editorOutlineInverse;
                const x = eye[0], y = eye[1], z = eye[2];
                vec3.set(eye, m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z);
            } else {
                vec3.transformMat4(eye, eye, this.editorOutlineInverse);
            }
        }
        const p = mesh.positions;
        const a = this.editorOverlayScratchB;
        const b = this.editorOutlineScratch;
        collectOutlineEdges(mesh, { x: eye[0], y: eye[1], z: eye[2] }, this.editorCameraOrthographic, (i, j) => {
            if (this.editorOutlineLineBudget <= 0)
                return;
            this.editorOutlineLineBudget--;
            vec3.set(a, p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
            vec3.set(b, p[j * 3], p[j * 3 + 1], p[j * 3 + 2]);
            if (matrix !== null) {
                vec3.transformMat4(a, a, matrix);
                vec3.transformMat4(b, b, matrix);
            }
            overlay.lineScene(a[0], a[1], a[2], b[0], b[1], b[2], color, width);
        });
    }

    private drawEditorMeshHighlight(highlight: EditorOverlayMeshHighlight): void {
        for (const outline of highlight.outlines)
            this.drawEditorOutline(outline.mesh, outline.matrix, highlight.selected);
    }

    /** Selection box of an object with no model: airblock's 200-unit cube, bottom-face pivot. */
    private drawEditorObjectBounds(bounds: EditorOverlayObjectBounds): void {
        computeModelMatrixSRT(
            this.editorOverlayScratchMatrix,
            bounds.scale.x,
            bounds.scale.y,
            bounds.scale.z,
            bounds.rotation.x * MathConstants.DEG_TO_RAD,
            bounds.rotation.y * MathConstants.DEG_TO_RAD,
            bounds.rotation.z * MathConstants.DEG_TO_RAD,
            bounds.position.x,
            bounds.position.y,
            bounds.position.z,
        );
        mat4.mul(this.editorOverlayScratchMatrix, posMtx, this.editorOverlayScratchMatrix);
        const box = editorOverlayFallbackObjectBox;
        const matrix = this.editorOverlayScratchMatrix;
        const corner = (dst: vec3, i: number) => {
            vec3.set(dst, i & 1 ? box.max[0] : box.min[0], i & 2 ? box.max[1] : box.min[1], i & 4 ? box.max[2] : box.min[2]);
            return vec3.transformMat4(dst, dst, matrix);
        };
        this.drawEditorBoxEdges(corner, editorSelectionColor, 1.5);
    }

    /** The 12 edges of a box whose corner `i` (bit 0 = +x, bit 1 = +y, bit 2 = +z) `corner` writes. */
    private drawEditorBoxEdges(corner: (dst: vec3, i: number) => vec3, color: OverlayRgba, width: number): void {
        const overlay = this.editorOverlayRenderer;
        const a = this.editorOverlayScratchG, b = this.editorOverlayScratchH;
        for (let i = 0; i < 8; i++) {
            for (const bit of [1, 2, 4]) {
                if (i & bit)
                    continue;
                corner(a, i);
                corner(b, i | bit);
                overlay.lineScene(a[0], a[1], a[2], b[0], b[1], b[2], color, width);
            }
        }
    }

    private drawEditorCheckpointWall(wall: EditorOverlayCheckpointWall): void {
        const corners = wall.corners;
        const leftBottom = this.toScenePosition(this.editorOverlayScratchA, corners ? corners[0] : wall.left);
        const rightBottom = this.toScenePosition(this.editorOverlayScratchB, corners ? corners[1] : wall.right);
        const leftTop = this.toScenePosition(this.editorOverlayScratchC, corners ? corners[3] : { x: wall.left.x, y: wall.topY, z: wall.left.z });
        const rightTop = this.toScenePosition(this.editorOverlayScratchD, corners ? corners[2] : { x: wall.right.x, y: wall.topY, z: wall.right.z });
        const variant = wall.variant ?? 'normal';
        const base: OverlayRgba = wall.selected
            ? editorSelectionColor
            : wall.invalid
                ? editorInvalidColor
                : variant === 'lap'
                    ? editorCheckpointLapColor
                    : variant === 'key'
                        ? editorCheckpointKeyColor
                        : editorMarkerStyles.checkpoint.color;
        const fillAlpha = wall.selected ? 0.2 : wall.hovered ? 0.14 : variant === 'normal' ? 0.06 : 0.1;
        this.renderHelper.debugDraw.drawRectSolidP(leftTop, rightTop, leftBottom, rightBottom, colorNewFromRGBA(base[0], base[1], base[2], fillAlpha), editorOverlayPointOptions);
        const outline: OverlayRgba = wall.hovered && !wall.selected ? brightenOverlayColor(base) : [base[0], base[1], base[2], wall.selected ? 1 : variant === 'normal' ? 0.55 : 0.8];
        const width = wall.selected ? 2 : variant === 'normal' ? 1 : 1.5;
        const overlay = this.editorOverlayRenderer;
        const edge = (a: vec3, b: vec3, color: OverlayRgba) => overlay.lineScene(a[0], a[1], a[2], b[0], b[1], b[2], color, width);
        edge(leftBottom, rightBottom, outline);
        // Ordinary gates are a line on the road with a faint pane; only the gates that matter get posts.
        if (wall.selected || wall.hovered || variant !== 'normal') {
            edge(rightBottom, rightTop, outline);
            edge(rightTop, leftTop, outline);
            edge(leftTop, leftBottom, outline);
        } else {
            edge(rightTop, leftTop, [outline[0], outline[1], outline[2], 0.2]);
        }
    }

    /** Route width band of the selected route (ENPT/ITPT), or the strip between two checkpoints. */
    private drawEditorRouteDeviationSegment(segment: EditorOverlayRouteDeviationSegment): void {
        const kind = lineKindForSection(segment.section);
        const style = editorLineStyles[kind];
        const base: OverlayRgba = segment.color !== undefined ? [segment.color[0], segment.color[1], segment.color[2], 1] : style.color;
        const overlay = this.editorOverlayRenderer;
        const edge: OverlayRgba = [base[0], base[1], base[2], segment.selected ? 0.5 : 0.3];
        overlay.line(segment.aLeft, segment.bLeft, edge, 1, { dash: 4 });
        overlay.line(segment.aRight, segment.bRight, edge, 1, { dash: 4 });
        if (segment.section === 'CKPT') {
            const aLeft = this.toScenePosition(this.editorOverlayScratchA, segment.aLeft);
            const aRight = this.toScenePosition(this.editorOverlayScratchB, segment.aRight);
            const bLeft = this.toScenePosition(this.editorOverlayScratchC, segment.bLeft);
            const bRight = this.toScenePosition(this.editorOverlayScratchD, segment.bRight);
            const fill = colorNewFromRGBA(base[0], base[1], base[2], segment.selected ? 0.1 : 0.05);
            this.renderHelper.debugDraw.drawTriSolidP(aLeft, bLeft, bRight, fill, editorOverlayPointOptions);
            this.renderHelper.debugDraw.drawTriSolidP(aLeft, bRight, aRight, fill, editorOverlayPointOptions);
        }
    }

    private prepareEditorGravityOverlay(gravity: EditorOverlayGravity | undefined): PreparedGravityOverlay | null {
        if (gravity === undefined || (gravity.lines.length === 0 && gravity.triangles.length === 0 && gravity.flows.length === 0))
            return null;
        const toScene = (p: EditorOverlayVec) => vec3.fromValues(p.x * scaleFactor, p.y * scaleFactor, p.z * scaleFactor);
        const toColor = (c: EditorOverlayGravityRgba) => colorNewFromRGBA(c[0], c[1], c[2], c[3]);
        const flows: PreparedGravityFlow[] = [];
        for (const flow of gravity.flows) {
            if (flow.points.length < 2)
                continue;
            const points = flow.points.map(toScene);
            const distances = [0];
            for (let i = 1; i < points.length; i++)
                distances.push(distances[i - 1] + vec3.distance(points[i - 1], points[i]));
            const total = distances[distances.length - 1];
            if (total <= 0)
                continue;
            const arrowSize = flow.arrowSize * scaleFactor;
            // Roughly one arrowhead per 7 arrow lengths, so long streams stay readable.
            const heads = Math.max(1, Math.min(6, Math.round(total / (arrowSize * 7))));
            flows.push({ points, distances, color: toColor(flow.color), arrowSize, phase: flow.phase, heads });
        }
        return {
            lines: gravity.lines.map((line) => ({ a: toScene(line.a), b: toScene(line.b), color: toColor(line.color) })),
            triangles: gravity.triangles.map((tri) => ({ a: toScene(tri.a), b: toScene(tri.b), c: toScene(tri.c), color: toColor(tri.color) })),
            flows,
            labels: gravity.labels.map((label) => ({ position: toScene(label.position), text: label.text, color: toColor(label.color) })),
        };
    }

    private drawEditorGravityOverlay(gravity: PreparedGravityOverlay): void {
        const debugDraw = this.renderHelper.debugDraw;
        for (let i = 0; i < gravity.triangles.length; i++) {
            const tri = gravity.triangles[i];
            debugDraw.drawTriSolidP(tri.a, tri.b, tri.c, tri.color, editorOverlayPointOptions);
        }
        for (let i = 0; i < gravity.lines.length; i++) {
            const line = gravity.lines[i];
            debugDraw.drawLine(line.a, line.b, line.color, undefined, editorOverlayLineOptions);
        }
        const cycle = this.editorOverlayTimeMs / editorGravityFlowPeriodMs;
        for (let i = 0; i < gravity.flows.length; i++)
            this.drawEditorGravityFlow(gravity.flows[i], cycle);
        for (let i = 0; i < gravity.labels.length; i++) {
            const label = gravity.labels[i];
            debugDraw.drawWorldTextRU(label.text, label.position, label.color, undefined, undefined, { ...editorOverlayPointOptions, fontSize: 18, textAlign: 'center' });
        }
    }

    /** Arrowheads travelling along a flow line, fading in at its start and out at its end. */
    private drawEditorGravityFlow(flow: PreparedGravityFlow, cycle: number): void {
        const total = flow.distances[flow.distances.length - 1];
        const tip = this.editorOverlayScratchA;
        const direction = this.editorOverlayScratchB;
        for (let h = 0; h < flow.heads; h++) {
            let u = cycle + flow.phase + h / flow.heads;
            u -= Math.floor(u);
            const along = u * total;
            let k = 1;
            while (k < flow.distances.length - 1 && flow.distances[k] < along)
                k++;
            const d0 = flow.distances[k - 1];
            const span = flow.distances[k] - d0;
            const f = span > 0 ? (along - d0) / span : 0;
            vec3.lerp(tip, flow.points[k - 1], flow.points[k], f);
            vec3.sub(direction, flow.points[k], flow.points[k - 1]);
            if (vec3.squaredLength(direction) <= 1e-12)
                continue;
            vec3.normalize(direction, direction);
            const fade = Math.sin(Math.PI * u);
            const color = colorNewFromRGBA(flow.color.r, flow.color.g, flow.color.b, flow.color.a * fade);
            this.drawEditorGravityArrowhead(tip, direction, flow.arrowSize, color);
        }
    }

    private drawEditorGravityArrowhead(tip: vec3, direction: vec3, size: number, color: Color): void {
        const { right, up } = this.getEditorGizmoBasis(direction);
        const base = vec3.scaleAndAdd(this.editorOverlayScratchC, tip, direction, -size);
        const radius = size * 0.42;
        const debugDraw = this.renderHelper.debugDraw;
        const fill = colorNewFromRGBA(color.r, color.g, color.b, color.a * 0.55);
        const corner0 = this.editorOverlayScratchD;
        const corner1 = this.editorOverlayScratchE;
        const segments = 6;
        for (let i = 0; i < segments; i++) {
            const t0 = (i / segments) * MathConstants.TAU;
            const t1 = ((i + 1) / segments) * MathConstants.TAU;
            vec3.scaleAndAdd(corner0, base, right, Math.cos(t0) * radius);
            vec3.scaleAndAdd(corner0, corner0, up, Math.sin(t0) * radius);
            vec3.scaleAndAdd(corner1, base, right, Math.cos(t1) * radius);
            vec3.scaleAndAdd(corner1, corner1, up, Math.sin(t1) * radius);
            debugDraw.drawTriSolidP(tip, corner0, corner1, fill, editorOverlayPointOptions);
            debugDraw.drawLine(tip, corner0, color, undefined, editorOverlayLineOptions);
            debugDraw.drawLine(corner0, corner1, color, undefined, editorOverlayLineOptions);
        }
    }

    /** Fallback grid slot when the dummy karts could not load: a small facing triangle. */
    private drawEditorStartSlot(slot: EditorOverlayStartSlot): void {
        const overlay = this.editorOverlayRenderer;
        const yaw = slot.rotation.y * MathConstants.DEG_TO_RAD;
        const angle = overlay.screenAngle(slot.position, { x: Math.sin(yaw), y: 0, z: Math.cos(yaw) }, 400);
        const projected = overlay.project(this.editorOverlayProjected, slot.position);
        if (projected === null)
            return;
        const base = editorMarkerStyles.start.color;
        const fill = slot.selected ? editorSelectionColor : slot.hovered ? brightenOverlayColor(base) : [base[0], base[1], base[2], 0.75] as OverlayRgba;
        overlay.marker(projected, 'triangle', 5, fill, { angle: angle ?? -Math.PI / 2 });
    }

    private drawEditorCenterHandle(handle: EditorOverlayCenterHandle, length: number): void {
        const anchor = this.toScenePosition(this.editorOverlayScratchA, handle.position);
        const color = handle.active
            ? White
            : handle.hovered
                ? colorNewFromRGBA(1.0, 0.96, 0.72, 0.98)
                : colorNewFromRGBA(1.0, 0.9, 0.2, 0.9);
        const metrics = this.getEditorGizmoMetrics(length, handle.active, handle.hovered);
        const radius = metrics.centerRadius;
        this.renderHelper.debugDraw.drawSphereLine(anchor, radius, color, 20, editorOverlayAxisOptions);
    }

    private drawEditorPlaneHandle(plane: EditorOverlayPlane): void {
        const debugDraw = this.renderHelper.debugDraw;
        const a = this.toScenePosition(this.editorOverlayScratchA, plane.a);
        const b = this.toScenePosition(this.editorOverlayScratchB, plane.b);
        const c = this.toScenePosition(this.editorOverlayScratchC, plane.c);
        const d = this.toScenePosition(this.editorOverlayScratchD, plane.d);
        const baseColor = editorOverlayPlaneColors[plane.plane];
        const alpha = plane.active ? 0.34 : plane.hovered ? 0.28 : baseColor.a;
        const color = colorNewFromRGBA(baseColor.r, baseColor.g, baseColor.b, alpha);
        const outline = plane.active
            ? White
            : plane.hovered
                ? colorNewFromRGBA(1.0, 1.0, 1.0, 0.92)
                : colorNewFromRGBA(baseColor.r, baseColor.g, baseColor.b, 0.9);
        debugDraw.drawTriSolidP(a, b, c, color, editorOverlayAxisOptions);
        debugDraw.drawTriSolidP(a, c, d, color, editorOverlayAxisOptions);
        debugDraw.drawLine(a, b, outline, undefined, editorOverlayAxisOptions);
        debugDraw.drawLine(b, c, outline, undefined, editorOverlayAxisOptions);
        debugDraw.drawLine(c, d, outline, undefined, editorOverlayAxisOptions);
        debugDraw.drawLine(d, a, outline, undefined, editorOverlayAxisOptions);
    }

    private drawEditorLinearHandle(axis: EditorOverlayAxis, tool: 'translate' | 'scale'): void {
        const debugDraw = this.renderHelper.debugDraw;
        const color = this.getEditorGizmoColor(axis.axis, axis.hovered, axis.active);
        const center = this.toScenePosition(this.editorOverlayScratchA, axis.a);
        const endpoint = this.toScenePosition(this.editorOverlayScratchB, axis.b);
        const direction = vec3.sub(this.editorOverlayScratchC, endpoint, center);
        const length = vec3.length(direction);
        if (length < 0.001)
            return;
        vec3.scale(direction, direction, 1 / length);

        const metrics = this.getEditorGizmoMetrics(length, axis.active, axis.hovered);
        const shaftLength = tool === 'scale' ? length * 0.76 : length * 0.8;
        const shaftEnd = vec3.scaleAndAdd(this.editorOverlayScratchD, center, direction, shaftLength);
        const basis = this.getEditorGizmoBasis(direction);
        const offsets = [
            vec3.create(),
            vec3.scale(vec3.create(), basis.right, metrics.shaftThickness),
            vec3.scale(vec3.create(), basis.up, metrics.shaftThickness),
        ];
        for (let i = 0; i < offsets.length; i++) {
            const offset = offsets[i];
            const start = vec3.add(vec3.create(), center, offset);
            const end = vec3.add(vec3.create(), shaftEnd, offset);
            debugDraw.drawLine(start, end, color, undefined, editorOverlayAxisOptions);
            if (i > 0) {
                const mirroredOffset = vec3.scale(vec3.create(), offset, -1);
                debugDraw.drawLine(
                    vec3.add(vec3.create(), center, mirroredOffset),
                    vec3.add(vec3.create(), shaftEnd, mirroredOffset),
                    color,
                    undefined,
                    editorOverlayAxisOptions,
                );
            }
        }

        if (tool === 'translate')
            this.drawEditorArrowHead(shaftEnd, endpoint, basis.right, basis.up, color, metrics.arrowRadius);
        else
            this.drawEditorScaleHandle(shaftEnd, endpoint, direction, color, metrics.boxRadius);

    }

    private drawEditorRotateHandle(axis: EditorOverlayAxis): void {
        const debugDraw = this.renderHelper.debugDraw;
        const color = this.getEditorGizmoColor(axis.axis, axis.hovered, axis.active);
        const center = this.toScenePosition(this.editorOverlayScratchA, axis.a);
        const endpoint = this.toScenePosition(this.editorOverlayScratchB, axis.b);
        const radius = vec3.distance(center, endpoint);
        const metrics = this.getEditorGizmoMetrics(radius, axis.active, axis.hovered);
        const ringThickness = metrics.ringThickness;
        for (let i = -1; i <= 1; i++) {
            const radiusOffset = i * ringThickness;
            if (radius + radiusOffset <= 0)
                continue;
            debugDraw.drawDiscLineRU(center, rotateAxisRight[axis.axis], rotateAxisUp[axis.axis], radius + radiusOffset, color, 64, editorOverlayAxisOptions);
        }

        const theta = -Math.PI / 4;
        const cosTheta = Math.cos(theta);
        const sinTheta = Math.sin(theta);
        const basisRight = rotateAxisRight[axis.axis];
        const basisUp = rotateAxisUp[axis.axis];
        const arrowPoint = vec3.set(
            this.editorOverlayScratchC,
            center[0] + (basisRight[0] * cosTheta + basisUp[0] * sinTheta) * radius,
            center[1] + (basisRight[1] * cosTheta + basisUp[1] * sinTheta) * radius,
            center[2] + (basisRight[2] * cosTheta + basisUp[2] * sinTheta) * radius,
        );
        const tangent = vec3.set(
            this.editorOverlayScratchD,
            -basisRight[0] * sinTheta + basisUp[0] * cosTheta,
            -basisRight[1] * sinTheta + basisUp[1] * cosTheta,
            -basisRight[2] * sinTheta + basisUp[2] * cosTheta,
        );
        vec3.normalize(tangent, tangent);
        const radial = vec3.sub(this.editorOverlayScratchE, arrowPoint, center);
        vec3.normalize(radial, radial);
        const binormal = vec3.normalize(this.editorOverlayScratchF, vec3.cross(this.editorOverlayScratchF, tangent, radial));
        debugDraw.drawLine(center, arrowPoint, colorNewFromRGBA(color.r, color.g, color.b, 0.45), undefined, editorOverlayAxisOptions);
        this.drawEditorArrowHead(
            vec3.scaleAndAdd(vec3.create(), arrowPoint, tangent, -metrics.arrowLength),
            arrowPoint,
            radial,
            binormal,
            color,
            metrics.arrowRadius,
        );
    }

    private drawEditorArrowHead(base: vec3, tip: vec3, right: ReadonlyVec3, up: ReadonlyVec3, color: Color, radius: number): void {
        const debugDraw = this.renderHelper.debugDraw;
        const p0 = vec3.scaleAndAdd(vec3.create(), base, right, radius);
        vec3.scaleAndAdd(p0, p0, up, radius);
        const p1 = vec3.scaleAndAdd(vec3.create(), base, right, -radius);
        vec3.scaleAndAdd(p1, p1, up, radius);
        const p2 = vec3.scaleAndAdd(vec3.create(), base, right, -radius);
        vec3.scaleAndAdd(p2, p2, up, -radius);
        const p3 = vec3.scaleAndAdd(vec3.create(), base, right, radius);
        vec3.scaleAndAdd(p3, p3, up, -radius);
        const fill = colorNewFromRGBA(color.r, color.g, color.b, 0.28);
        debugDraw.drawTriSolidP(tip, p0, p1, fill, editorOverlayAxisOptions);
        debugDraw.drawTriSolidP(tip, p1, p2, fill, editorOverlayAxisOptions);
        debugDraw.drawTriSolidP(tip, p2, p3, fill, editorOverlayAxisOptions);
        debugDraw.drawTriSolidP(tip, p3, p0, fill, editorOverlayAxisOptions);
        debugDraw.drawLine(tip, p0, color, undefined, editorOverlayAxisOptions);
        debugDraw.drawLine(tip, p1, color, undefined, editorOverlayAxisOptions);
        debugDraw.drawLine(tip, p2, color, undefined, editorOverlayAxisOptions);
        debugDraw.drawLine(tip, p3, color, undefined, editorOverlayAxisOptions);
        debugDraw.drawLine(p0, p1, color, undefined, editorOverlayAxisOptions);
        debugDraw.drawLine(p1, p2, color, undefined, editorOverlayAxisOptions);
        debugDraw.drawLine(p2, p3, color, undefined, editorOverlayAxisOptions);
        debugDraw.drawLine(p3, p0, color, undefined, editorOverlayAxisOptions);
    }

    private drawEditorScaleHandle(shaftEnd: vec3, endpoint: vec3, direction: vec3, color: Color, radius: number): void {
        const center = vec3.scaleAndAdd(vec3.create(), endpoint, direction, -radius);
        const fill = colorNewFromRGBA(color.r, color.g, color.b, 0.18);
        this.drawEditorSolidCube(center, radius, fill, color);
        this.renderHelper.debugDraw.drawLine(shaftEnd, center, color, undefined, editorOverlayAxisOptions);
    }

    private drawEditorSolidCube(center: vec3, radius: number, fillColor: Color, lineColor: Color): void {
        const matrix = mat4.fromTranslation(this.editorOverlayScratchMatrix, center);
        mat4.scale(matrix, matrix, [radius, radius, radius]);
        this.transformAreaPoint(this.editorOverlayScratchA, matrix, -1, 1, -1);
        this.transformAreaPoint(this.editorOverlayScratchB, matrix, 1, 1, -1);
        this.transformAreaPoint(this.editorOverlayScratchC, matrix, 1, 1, 1);
        this.transformAreaPoint(this.editorOverlayScratchD, matrix, -1, 1, 1);
        this.transformAreaPoint(this.editorOverlayScratchE, matrix, -1, -1, -1);
        this.transformAreaPoint(this.editorOverlayScratchF, matrix, 1, -1, -1);
        this.transformAreaPoint(this.editorOverlayScratchG, matrix, 1, -1, 1);
        this.transformAreaPoint(this.editorOverlayScratchH, matrix, -1, -1, 1);
        const debugDraw = this.renderHelper.debugDraw;
        debugDraw.drawTriSolidP(this.editorOverlayScratchA, this.editorOverlayScratchB, this.editorOverlayScratchC, fillColor, editorOverlayAxisOptions);
        debugDraw.drawTriSolidP(this.editorOverlayScratchA, this.editorOverlayScratchC, this.editorOverlayScratchD, fillColor, editorOverlayAxisOptions);
        debugDraw.drawTriSolidP(this.editorOverlayScratchE, this.editorOverlayScratchH, this.editorOverlayScratchG, fillColor, editorOverlayAxisOptions);
        debugDraw.drawTriSolidP(this.editorOverlayScratchE, this.editorOverlayScratchG, this.editorOverlayScratchF, fillColor, editorOverlayAxisOptions);
        debugDraw.drawTriSolidP(this.editorOverlayScratchA, this.editorOverlayScratchE, this.editorOverlayScratchF, fillColor, editorOverlayAxisOptions);
        debugDraw.drawTriSolidP(this.editorOverlayScratchA, this.editorOverlayScratchF, this.editorOverlayScratchB, fillColor, editorOverlayAxisOptions);
        debugDraw.drawTriSolidP(this.editorOverlayScratchB, this.editorOverlayScratchF, this.editorOverlayScratchG, fillColor, editorOverlayAxisOptions);
        debugDraw.drawTriSolidP(this.editorOverlayScratchB, this.editorOverlayScratchG, this.editorOverlayScratchC, fillColor, editorOverlayAxisOptions);
        debugDraw.drawTriSolidP(this.editorOverlayScratchC, this.editorOverlayScratchG, this.editorOverlayScratchH, fillColor, editorOverlayAxisOptions);
        debugDraw.drawTriSolidP(this.editorOverlayScratchC, this.editorOverlayScratchH, this.editorOverlayScratchD, fillColor, editorOverlayAxisOptions);
        debugDraw.drawTriSolidP(this.editorOverlayScratchD, this.editorOverlayScratchH, this.editorOverlayScratchE, fillColor, editorOverlayAxisOptions);
        debugDraw.drawTriSolidP(this.editorOverlayScratchD, this.editorOverlayScratchE, this.editorOverlayScratchA, fillColor, editorOverlayAxisOptions);
        debugDraw.drawBoxLine(editorOverlayAreaUnitBox, matrix, lineColor, editorOverlayAxisOptions);
    }

    private getEditorGizmoColor(axis: 'x' | 'y' | 'z', hovered: boolean, active: boolean): Color {
        const base = editorOverlayAxisColors.get(axis) ?? White;
        if (active)
            return colorNewFromRGBA(1.0, 1.0, 1.0, 1.0);
        if (hovered)
            return colorNewFromRGBA(
                Math.min(1.0, base.r + 0.28),
                Math.min(1.0, base.g + 0.28),
                Math.min(1.0, base.b + 0.28),
                1.0,
            );
        return colorNewFromRGBA(base.r, base.g, base.b, 0.95);
    }

    private getEditorGizmoMetrics(length: number, active: boolean, hovered: boolean): {
        shaftThickness: number;
        arrowRadius: number;
        arrowLength: number;
        boxRadius: number;
        ringThickness: number;
        centerRadius: number;
    } {
        const emphasis = active ? 1.18 : hovered ? 1.08 : 1.0;
        return {
            shaftThickness: Math.max(1.8, Math.min(4.8, length * 0.025 * emphasis)),
            arrowRadius: Math.max(6.0, Math.min(10.5, length * 0.07 * emphasis)),
            arrowLength: Math.max(8.0, Math.min(14.0, length * 0.11 * emphasis)),
            boxRadius: Math.max(5.5, Math.min(9.5, length * 0.062 * emphasis)),
            ringThickness: Math.max(2.0, Math.min(4.8, length * 0.028 * emphasis)),
            centerRadius: Math.max(6.5, Math.min(11.0, length * 0.05 * emphasis)),
        };
    }

    private getEditorGizmoBasis(direction: ReadonlyVec3): { right: vec3; up: vec3; } {
        const fallback = Math.abs(direction[1]) > 0.92 ? vec3.fromValues(1, 0, 0) : vec3.fromValues(0, 1, 0);
        const right = vec3.normalize(vec3.create(), vec3.cross(vec3.create(), direction, fallback));
        const up = vec3.normalize(vec3.create(), vec3.cross(vec3.create(), direction, right));
        return { right, up };
    }

    private drawEditorAreaVolume(area: EditorOverlayAreaVolume): void {
        const base = editorMarkerStyles.area.color;
        const outline: OverlayRgba = area.selected
            ? editorSelectionColor
            : area.invalid
                ? editorInvalidColor
                : area.hovered
                    ? brightenOverlayColor(base)
                    : [base[0], base[1], base[2], 0.26];
        const width = area.selected ? 1.75 : area.hovered ? 1.5 : 1;
        // Only the selected or hovered volume gets a fill; the rest stay wireframes.
        const fill = area.selected || area.hovered ? colorNewFromRGBA(outline[0], outline[1], outline[2], area.selected ? 0.1 : 0.06) : null;
        const matrix = this.buildEditorAreaVolumeMatrix(this.editorOverlayScratchMatrix, area);
        if (area.shape === 1) {
            this.drawEditorAreaCylinder(matrix, outline, width, fill);
            return;
        }
        this.drawEditorAreaBox(matrix, outline, width, fill);
    }

    private buildEditorAreaVolumeMatrix(dst: mat4, area: EditorOverlayAreaVolume): mat4 {
        const halfX = Math.max(Math.abs(area.scale.x), 0.0001) * editorOverlayAreaHalfExtent;
        const halfY = Math.max(Math.abs(area.scale.y), 0.0001) * editorOverlayAreaHalfExtent;
        const halfZ = Math.max(Math.abs(area.scale.z), 0.0001) * editorOverlayAreaHalfExtent;
        mat4.identity(dst);
        mat4.translate(dst, dst, [area.position.x * scaleFactor, area.position.y * scaleFactor, area.position.z * scaleFactor]);
        // The game builds AREA axes with EGG::Quatf::fromRPY: R = Rz * Ry * Rx (X applied first).
        mat4.rotateZ(dst, dst, area.rotation.z * MathConstants.DEG_TO_RAD);
        mat4.rotateY(dst, dst, area.rotation.y * MathConstants.DEG_TO_RAD);
        mat4.rotateX(dst, dst, area.rotation.x * MathConstants.DEG_TO_RAD);
        mat4.translate(dst, dst, [0, halfY, 0]);
        mat4.scale(dst, dst, [halfX, halfY, halfZ]);
        return dst;
    }

    private drawEditorAreaBox(matrix: mat4, outline: OverlayRgba, width: number, fillColor: Color | null): void {
        const corner = (dst: vec3, i: number) => this.transformAreaPoint(dst, matrix, i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1);
        this.drawEditorBoxEdges(corner, outline, width);
        if (fillColor === null)
            return;
        const debugDraw = this.renderHelper.debugDraw;
        const p = [this.editorOverlayScratchA, this.editorOverlayScratchB, this.editorOverlayScratchC, this.editorOverlayScratchD, this.editorOverlayScratchE, this.editorOverlayScratchF];
        // Six faces, as corner-index quads.
        for (const face of [[0, 1, 3, 2], [4, 6, 7, 5], [0, 2, 6, 4], [1, 5, 7, 3], [0, 4, 5, 1], [2, 3, 7, 6]]) {
            corner(p[0], face[0]);
            corner(p[1], face[1]);
            corner(p[2], face[2]);
            corner(p[3], face[3]);
            debugDraw.drawTriSolidP(p[0], p[1], p[2], fillColor, editorOverlayPointOptions);
            debugDraw.drawTriSolidP(p[0], p[2], p[3], fillColor, editorOverlayPointOptions);
        }
    }

    private drawEditorAreaCylinder(matrix: mat4, outline: OverlayRgba, width: number, fillColor: Color | null): void {
        const topCenter = this.transformAreaPoint(this.editorOverlayScratchA, matrix, 0, 1, 0);
        const bottomCenter = this.transformAreaPoint(this.editorOverlayScratchB, matrix, 0, -1, 0);
        const topRight = this.transformAreaPoint(this.editorOverlayScratchC, matrix, 1, 1, 0);
        const topForward = this.transformAreaPoint(this.editorOverlayScratchD, matrix, 0, 1, 1);
        const right = vec3.sub(this.editorOverlayScratchE, topRight, topCenter);
        const forward = vec3.sub(this.editorOverlayScratchF, topForward, topCenter);
        if (fillColor !== null) {
            this.drawEditorAreaEllipseFill(topCenter, right, forward, fillColor);
            this.drawEditorAreaEllipseFill(bottomCenter, right, forward, fillColor);
            this.drawEditorAreaCylinderSides(topCenter, bottomCenter, right, forward, fillColor);
        }
        this.drawEditorAreaEllipseLine(topCenter, right, forward, outline, width);
        this.drawEditorAreaEllipseLine(bottomCenter, right, forward, outline, width);
        const overlay = this.editorOverlayRenderer;
        const a = this.editorOverlayScratchG, b = this.editorOverlayScratchH;
        for (let i = 0; i < 4; i++) {
            const theta = (i / 4) * MathConstants.TAU;
            this.setEditorAreaEllipsePoint(a, topCenter, right, forward, theta);
            this.setEditorAreaEllipsePoint(b, bottomCenter, right, forward, theta);
            overlay.lineScene(a[0], a[1], a[2], b[0], b[1], b[2], outline, width);
        }
    }

    private drawEditorAreaEllipseLine(center: vec3, right: vec3, forward: vec3, color: OverlayRgba, width: number): void {
        const segments = 32;
        const overlay = this.editorOverlayRenderer;
        const a = this.editorOverlayScratchG, b = this.editorOverlayScratchH;
        for (let i = 0; i < segments; i++) {
            const theta0 = (i / segments) * MathConstants.TAU;
            const theta1 = ((i + 1) / segments) * MathConstants.TAU;
            this.setEditorAreaEllipsePoint(a, center, right, forward, theta0);
            this.setEditorAreaEllipsePoint(b, center, right, forward, theta1);
            overlay.lineScene(a[0], a[1], a[2], b[0], b[1], b[2], color, width);
        }
    }

    private drawEditorAreaEllipseFill(center: vec3, right: vec3, forward: vec3, color: Color): void {
        const segments = 24;
        for (let i = 0; i < segments; i++) {
            const theta0 = (i / segments) * MathConstants.TAU;
            const theta1 = ((i + 1) / segments) * MathConstants.TAU;
            this.setEditorAreaEllipsePoint(this.editorOverlayScratchG, center, right, forward, theta0);
            this.setEditorAreaEllipsePoint(this.editorOverlayScratchH, center, right, forward, theta1);
            this.renderHelper.debugDraw.drawTriSolidP(center, this.editorOverlayScratchG, this.editorOverlayScratchH, color, editorOverlayPointOptions);
        }
    }

    private drawEditorAreaCylinderSides(topCenter: vec3, bottomCenter: vec3, right: vec3, forward: vec3, color: Color): void {
        const segments = 24;
        for (let i = 0; i < segments; i++) {
            const theta0 = (i / segments) * MathConstants.TAU;
            const theta1 = ((i + 1) / segments) * MathConstants.TAU;
            this.setEditorAreaEllipsePoint(this.editorOverlayScratchC, topCenter, right, forward, theta0);
            this.setEditorAreaEllipsePoint(this.editorOverlayScratchD, topCenter, right, forward, theta1);
            this.setEditorAreaEllipsePoint(this.editorOverlayScratchG, bottomCenter, right, forward, theta0);
            this.setEditorAreaEllipsePoint(this.editorOverlayScratchH, bottomCenter, right, forward, theta1);
            this.renderHelper.debugDraw.drawTriSolidP(this.editorOverlayScratchC, this.editorOverlayScratchG, this.editorOverlayScratchH, color, editorOverlayPointOptions);
            this.renderHelper.debugDraw.drawTriSolidP(this.editorOverlayScratchC, this.editorOverlayScratchH, this.editorOverlayScratchD, color, editorOverlayPointOptions);
        }
    }

    private setEditorAreaEllipsePoint(dst: vec3, center: vec3, right: vec3, forward: vec3, theta: number): vec3 {
        const cosTheta = Math.cos(theta);
        const sinTheta = Math.sin(theta);
        dst[0] = center[0] + right[0] * cosTheta + forward[0] * sinTheta;
        dst[1] = center[1] + right[1] * cosTheta + forward[1] * sinTheta;
        dst[2] = center[2] + right[2] * cosTheta + forward[2] * sinTheta;
        return dst;
    }

    private transformAreaPoint(dst: vec3, matrix: mat4, x: number, y: number, z: number): vec3 {
        vec3.set(dst, x, y, z);
        vec3.transformMat4(dst, dst, matrix);
        return dst;
    }

    private toScenePosition(dst: vec3, position: { x: number; y: number; z: number; }): vec3 {
        vec3.set(dst, position.x * scaleFactor, position.y * scaleFactor, position.z * scaleFactor);
        return dst;
    }

    private projectEditorOverlayPoint(position: { x: number; y: number; z: number; }): { x: number; y: number; depth: number } | null {
        if (this.editorOverlayViewportWidth <= 0 || this.editorOverlayViewportHeight <= 0)
            return null;

        const clip = vec4.set(
            this.editorOverlayScratchClip,
            position.x * scaleFactor,
            position.y * scaleFactor,
            position.z * scaleFactor,
            1,
        );
        vec4.transformMat4(clip, clip, this.editorOverlayClipFromWorldMatrix);
        if (clip[3] <= 0.00001)
            return null;

        const invW = 1 / clip[3];
        const ndcX = clip[0] * invW;
        const ndcY = clip[1] * invW;
        const ndcZ = clip[2] * invW;
        if (!Number.isFinite(ndcX) || !Number.isFinite(ndcY) || !Number.isFinite(ndcZ))
            return null;

        return {
            x: (ndcX * 0.5 + 0.5) * this.editorOverlayViewportWidth,
            y: (0.5 - ndcY * 0.5) * this.editorOverlayViewportHeight,
            depth: clip[3],
        };
    }

    private scoreAxisPick(axis: EditorOverlayAxis, targetX: number, targetY: number): number | null {
        const a = this.projectEditorOverlayPoint(axis.a);
        const b = this.projectEditorOverlayPoint(axis.b);
        if (a === null || b === null)
            return null;

        const distanceSq = distanceSqToSegment2D(targetX, targetY, a.x, a.y, b.x, b.y);
        const tipDistanceSq = (b.x - targetX) * (b.x - targetX) + (b.y - targetY) * (b.y - targetY);
        const thresholdSq = ((axis.active ? 17 : axis.hovered ? 15 : 13) * this.editorPixelRatio) ** 2;
        if (Math.min(distanceSq, tipDistanceSq) > thresholdSq)
            return null;

        return Math.min(distanceSq, tipDistanceSq * 0.8) + Math.min(a.depth, b.depth) * 0.0001;
    }

    private scorePlanePick(plane: EditorOverlayPlane, targetX: number, targetY: number): number | null {
        const a = this.projectEditorOverlayPoint(plane.a);
        const b = this.projectEditorOverlayPoint(plane.b);
        const c = this.projectEditorOverlayPoint(plane.c);
        const d = this.projectEditorOverlayPoint(plane.d);
        if (a === null || b === null || c === null || d === null)
            return null;
        if (!pointInTriangle2D(targetX, targetY, a.x, a.y, b.x, b.y, c.x, c.y) && !pointInTriangle2D(targetX, targetY, a.x, a.y, c.x, c.y, d.x, d.y))
            return null;
        return Math.min(a.depth, b.depth, c.depth, d.depth) * 0.0001;
    }

    private scoreRotateRingPick(axis: EditorOverlayAxis, targetX: number, targetY: number): number | null {
        const center = this.toScenePosition(this.editorOverlayScratchA, axis.a);
        const radius = vec3.distance(center, this.toScenePosition(this.editorOverlayScratchB, axis.b));
        let best: number | null = null;
        const basisRight = rotateAxisRight[axis.axis];
        const basisUp = rotateAxisUp[axis.axis];
        const samples = 48;
        for (let i = 0; i < samples; i++) {
            const theta0 = (i / samples) * MathConstants.TAU;
            const theta1 = ((i + 1) / samples) * MathConstants.TAU;
            const p0 = vec3.set(
                this.editorOverlayScratchB,
                center[0] + (basisRight[0] * Math.cos(theta0) + basisUp[0] * Math.sin(theta0)) * radius,
                center[1] + (basisRight[1] * Math.cos(theta0) + basisUp[1] * Math.sin(theta0)) * radius,
                center[2] + (basisRight[2] * Math.cos(theta0) + basisUp[2] * Math.sin(theta0)) * radius,
            );
            const p1 = vec3.set(
                this.editorOverlayScratchC,
                center[0] + (basisRight[0] * Math.cos(theta1) + basisUp[0] * Math.sin(theta1)) * radius,
                center[1] + (basisRight[1] * Math.cos(theta1) + basisUp[1] * Math.sin(theta1)) * radius,
                center[2] + (basisRight[2] * Math.cos(theta1) + basisUp[2] * Math.sin(theta1)) * radius,
            );
            const projected0 = this.projectScenePoint(p0);
            const projected1 = this.projectScenePoint(p1);
            if (projected0 === null || projected1 === null)
                continue;

            const distanceSq = distanceSqToSegment2D(targetX, targetY, projected0.x, projected0.y, projected1.x, projected1.y);
            const thresholdSq = ((axis.active ? 15 : axis.hovered ? 13 : 11) * this.editorPixelRatio) ** 2;
            if (distanceSq > thresholdSq)
                continue;

            const score = distanceSq + Math.min(projected0.depth, projected1.depth) * 0.0001;
            if (best === null || score < best)
                best = score;
        }

        return best;
    }

    private projectScenePoint(position: vec3): { x: number; y: number; depth: number } | null {
        if (this.editorOverlayViewportWidth <= 0 || this.editorOverlayViewportHeight <= 0)
            return null;

        const clip = vec4.set(this.editorOverlayScratchClip, position[0], position[1], position[2], 1);
        vec4.transformMat4(clip, clip, this.editorOverlayClipFromWorldMatrix);
        if (clip[3] <= 0.00001)
            return null;

        const invW = 1 / clip[3];
        const ndcX = clip[0] * invW;
        const ndcY = clip[1] * invW;
        const ndcZ = clip[2] * invW;
        if (!Number.isFinite(ndcX) || !Number.isFinite(ndcY) || !Number.isFinite(ndcZ))
            return null;

        return {
            x: (ndcX * 0.5 + 0.5) * this.editorOverlayViewportWidth,
            y: (0.5 - ndcY * 0.5) * this.editorOverlayViewportHeight,
            depth: clip[3],
        };
    }
}

function distanceSqToSegment2D(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
    const abx = bx - ax;
    const aby = by - ay;
    const lengthSq = abx * abx + aby * aby;
    if (lengthSq <= 0.000001) {
        const dx = px - ax;
        const dy = py - ay;
        return dx * dx + dy * dy;
    }

    const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lengthSq));
    const dx = px - (ax + abx * t);
    const dy = py - (ay + aby * t);
    return dx * dx + dy * dy;
}

function pointInTriangle2D(px: number, py: number, ax: number, ay: number, bx: number, by: number, cx: number, cy: number): boolean {
    const ab = signedArea2D(px, py, ax, ay, bx, by);
    const bc = signedArea2D(px, py, bx, by, cx, cy);
    const ca = signedArea2D(px, py, cx, cy, ax, ay);
    const hasNeg = ab < 0 || bc < 0 || ca < 0;
    const hasPos = ab > 0 || bc > 0 || ca > 0;
    return !(hasNeg && hasPos);
}

function signedArea2D(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
    return (px - bx) * (ay - by) - (ax - bx) * (py - by);
}

interface GOBJ {
    editorIndex: number;
    objectId: number;
    routeId: number;
    objectArg0: number;
    objectArg1: number;
    objectArg2: number;
    objectArg3: number;
    objectArg4: number;
    objectArg5: number;
    objectArg6: number;
    objectArg7: number;
    presenceFlags: number;
    translationX: number;
    translationY: number;
    translationZ: number;
    rotationX: number;
    rotationY: number;
    rotationZ: number;
    scaleX: number;
    scaleY: number;
    scaleZ: number;
}

interface POTIPoint {
    x: number;
    y: number;
    z: number;
    setting1: number;
    setting2: number;
}

interface POTIRoute {
    index: number;
    setting1: number;
    setting2: number;
    points: POTIPoint[];
}

interface KMP {
    gobj: GOBJ[];
    poti: POTIRoute[];
}

function parseKMP(buffer: ArrayBufferSlice): KMP {
    const view = buffer.createDataView();

    assert(readString(buffer, 0x00, 0x04) === 'RKMD');
    const sectionCount = view.getUint16(0x08);
    const headerSize = view.getUint16(0x0A);
    const offsetsStart = 0x10;
    const findSectionOffset = (sectionName: string): number | null => {
        for (let i = 0; i < sectionCount; i++) {
            const relativeOffset = view.getUint32(offsetsStart + i * 0x04);
            const absoluteOffset = headerSize + relativeOffset;
            if (absoluteOffset < 0 || absoluteOffset + 0x08 > buffer.byteLength)
                continue;
            if (readString(buffer, absoluteOffset + 0x00, 0x04) === sectionName)
                return absoluteOffset;
        }
        return null;
    };

    const gobjOffs = findSectionOffset('GOBJ');
    assert(gobjOffs !== null);
    assert(readString(buffer, gobjOffs + 0x00, 0x04) === 'GOBJ');
    const gobjTableCount = view.getUint16(gobjOffs + 0x04);
    let gobjTableIdx = gobjOffs + 0x08;

    const gobj: GOBJ[] = [];
    for (let i = 0; i < gobjTableCount; i++) {
        const objectId = view.getUint16(gobjTableIdx + 0x00);
        const translationX = view.getFloat32(gobjTableIdx + 0x04);
        const translationY = view.getFloat32(gobjTableIdx + 0x08);
        const translationZ = view.getFloat32(gobjTableIdx + 0x0C);
        const rotationX = view.getFloat32(gobjTableIdx + 0x10) * MathConstants.DEG_TO_RAD;
        const rotationY = view.getFloat32(gobjTableIdx + 0x14) * MathConstants.DEG_TO_RAD;
        const rotationZ = view.getFloat32(gobjTableIdx + 0x18) * MathConstants.DEG_TO_RAD;
        const scaleX = view.getFloat32(gobjTableIdx + 0x1C);
        const scaleY = view.getFloat32(gobjTableIdx + 0x20);
        const scaleZ = view.getFloat32(gobjTableIdx + 0x24);
        const routeId = view.getUint16(gobjTableIdx + 0x28);
        const objectArg0 = view.getUint16(gobjTableIdx + 0x2A);
        const objectArg1 = view.getUint16(gobjTableIdx + 0x2C);
        const objectArg2 = view.getUint16(gobjTableIdx + 0x2E);
        const objectArg3 = view.getUint16(gobjTableIdx + 0x30);
        const objectArg4 = view.getUint16(gobjTableIdx + 0x32);
        const objectArg5 = view.getUint16(gobjTableIdx + 0x34);
        const objectArg6 = view.getUint16(gobjTableIdx + 0x36);
        const objectArg7 = view.getUint16(gobjTableIdx + 0x38);

        const presenceFlags = view.getUint16(gobjTableIdx + 0x3A);
        gobj.push({
            editorIndex: i, objectId, routeId, objectArg0, objectArg1, objectArg2, objectArg3, objectArg4, objectArg5, objectArg6, objectArg7, presenceFlags,
            translationX, translationY, translationZ, rotationX, rotationY, rotationZ, scaleX, scaleY, scaleZ,
        });

        gobjTableIdx += 0x3C;
    }

    const poti: POTIRoute[] = [];
    const potiOffs = findSectionOffset('POTI');
    if (potiOffs === null)
        return { gobj, poti };

    assert(readString(buffer, potiOffs + 0x00, 0x04) === 'POTI');
    const potiRouteCount = view.getUint16(potiOffs + 0x04);
    let potiTableIdx = potiOffs + 0x08;
    for (let i = 0; i < potiRouteCount; i++) {
        const pointCount = view.getUint16(potiTableIdx + 0x00);
        const setting1 = view.getUint8(potiTableIdx + 0x02);
        const setting2 = view.getUint8(potiTableIdx + 0x03);
        potiTableIdx += 0x04;

        const points: POTIPoint[] = [];
        for (let j = 0; j < pointCount; j++) {
            points.push({
                x: view.getFloat32(potiTableIdx + 0x00),
                y: view.getFloat32(potiTableIdx + 0x04),
                z: view.getFloat32(potiTableIdx + 0x08),
                setting1: view.getUint16(potiTableIdx + 0x0C),
                setting2: view.getUint16(potiTableIdx + 0x0E),
            });
            potiTableIdx += 0x10;
        }

        poti.push({ index: i, setting1, setting2, points });
    }

    return { gobj, poti };
}

const scaleFactor = 0.1;
const editorOverlayAreaHalfExtent = 5000 * scaleFactor;
const posMtx = mat4.fromScaling(mat4.create(), [scaleFactor, scaleFactor, scaleFactor]);
const previewDummyDriverAssetPath = './Preview/fk_lb_driver_model.brres';
const previewDummyKartAssetPath = './Preview/fk_lb_kart_model.brres';

function computeGobjModelMatrix(dst: mat4, gobj: GOBJ): void {
    computeModelMatrixSRT(dst, gobj.scaleX, gobj.scaleY, gobj.scaleZ, gobj.rotationX, gobj.rotationY, gobj.rotationZ, gobj.translationX, gobj.translationY, gobj.translationZ);
    mat4.mul(dst, posMtx, dst);
}

/** GOBJ settings 1-8 as the game reads them (`settings[0..7]`). */
function gobjSettings(gobj: GOBJ): number[] {
    return [gobj.objectArg0, gobj.objectArg1, gobj.objectArg2, gobj.objectArg3, gobj.objectArg4, gobj.objectArg5, gobj.objectArg6, gobj.objectArg7];
}

function gobjScale(gobj: GOBJ): RouteV3 {
    return [gobj.scaleX, gobj.scaleY, gobj.scaleZ];
}

function gobjPosition(gobj: GOBJ): RouteV3 {
    return [gobj.translationX, gobj.translationY, gobj.translationZ];
}

/** The placed rotation axes, as the game reads them from the object's matrix. */
function gobjBasis(gobj: GOBJ): RouteBasis {
    const m = mat4.create();
    computeModelMatrixSRT(m, 1, 1, 1, gobj.rotationX, gobj.rotationY, gobj.rotationZ, 0, 0, 0);
    return [[m[0], m[1], m[2]], [m[4], m[5], m[6]], [m[8], m[9], m[10]]];
}

const routeFloorProbes = new WeakMap<ArrayBufferLike, Map<number, FloorProbe | null>>();

/** Floor checks for moving objects, from the track's collision (parsed once per KCL file). */
function getRouteFloorProbe(arc: U8.U8Archive): FloorProbe | null {
    const data = arc.findFileData(`./course.kcl`);
    if (data === null)
        return null;
    let byOffset = routeFloorProbes.get(data.arrayBuffer);
    if (byOffset === undefined) {
        byOffset = new Map();
        routeFloorProbes.set(data.arrayBuffer, byOffset);
    }
    const key = data.byteOffset * 0x100000000 + data.byteLength;
    let probe = byOffset.get(key);
    if (probe === undefined) {
        try {
            probe = createKclFloorProbe(parseKcl(data.createTypedArray(Uint8Array)));
        } catch {
            probe = null;
        }
        byOffset.set(key, probe);
    }
    return probe;
}

function getRresChr0(rres: BRRES.RRES, name: string): BRRES.CHR0 | null {
    return rres.chr0.find((chr0) => chr0.name === name) ?? null;
}

// Some course archives only carry jump. The standalone start CHR0 comes from farm_course.
let moleStart: BRRES.CHR0 | null = null;
function getMoleAnimations(rres: BRRES.RRES): BRRES.RRES {
    if (getRresChr0(rres, 'start'))
        return rres;
    if (!moleStart) {
        const bytes = Uint8Array.from(atob(choropuClips.split(',')[1]), c => c.charCodeAt(0));
        moleStart = getRresChr0(BRRES.parse(new ArrayBufferSlice(bytes.buffer)), 'start');
    }
    return moleStart ? { ...rres, chr0: [...rres.chr0, moleStart] } : rres;
}

function getRresPat0(rres: BRRES.RRES, name: string): BRRES.PAT0 | null {
    return rres.pat0.find((pat0) => pat0.name === name) ?? null;
}

function getRresSrt0(rres: BRRES.RRES, name: string): BRRES.SRT0 | null {
    return rres.srt0.find((srt0) => srt0.name === name) ?? null;
}

class CourseBGRenderer implements BaseObject {
    public visible = true;
    public modelMatrix = mat4.create();

    constructor(public modelInstance: MDL0ModelInstance, public archivePath: string = '') {
    }

    public setVertexColorsEnabled(v: boolean): void {
        this.modelInstance.setVertexColorsEnabled(v);
    }

    public setTexturesEnabled(v: boolean): void {
        this.modelInstance.setTexturesEnabled(v);
    }

    public bindLightSetting(lightSetting: BRRES.LightSetting): void {
        this.modelInstance.bindLightSetting(lightSetting);
    }

    public prepareToRender(device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        if (!this.visible)
            return;
        mat4.copy(this.modelInstance.modelMatrix, this.modelMatrix);
        this.modelInstance.prepareToRender(device, renderInstManager, viewerInput);
    }

    public destroy(device: GfxDevice): void {
    }
}

/**
 * A model imported from the content browser and dropped into the scene as course
 * geometry. Rendered with the same lighting/sort layer as `course_model.brres` so it
 * blends in with the track; the BRRES writer bakes it into the course model on export.
 */
class EditorImportedModelRenderer implements BaseObject {
    public visible = true;
    public modelMatrix = mat4.create();

    constructor(public id: string, public archivePath: string, public modelInstance: MDL0ModelInstance) {
    }

    public setVertexColorsEnabled(v: boolean): void {
        this.modelInstance.setVertexColorsEnabled(v);
    }

    public setTexturesEnabled(v: boolean): void {
        this.modelInstance.setTexturesEnabled(v);
    }

    public bindLightSetting(lightSetting: BRRES.LightSetting): void {
        this.modelInstance.bindLightSetting(lightSetting);
    }

    public prepareToRender(device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        if (!this.visible)
            return;
        mat4.copy(this.modelInstance.modelMatrix, this.modelMatrix);
        this.modelInstance.prepareToRender(device, renderInstManager, viewerInput);
    }

    public destroy(device: GfxDevice): void {
    }
}

abstract class GobjPreviewRenderer implements BaseObject {
    public conditionActive = true;
    public readonly particleStates: (string | undefined)[] = [];
    public visible = true;
    public modelMatrix = mat4.create();

    constructor(public gobj: GOBJ) {
        computeGobjModelMatrix(this.modelMatrix, gobj);
    }

    public abstract getModelInstances(): MDL0ModelInstance[];

    public abstract prepareToRender(device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void;

    public setEditorTransform(translation: { x: number; y: number; z: number }, rotation: { x: number; y: number; z: number }, scale: { x: number; y: number; z: number }): void {
        const oldBase = mat4.create();
        const nextBase = mat4.create();
        computeGobjModelMatrix(oldBase, this.gobj);
        this.gobj.translationX = translation.x;
        this.gobj.translationY = translation.y;
        this.gobj.translationZ = translation.z;
        this.gobj.rotationX = rotation.x * MathConstants.DEG_TO_RAD;
        this.gobj.rotationY = rotation.y * MathConstants.DEG_TO_RAD;
        this.gobj.rotationZ = rotation.z * MathConstants.DEG_TO_RAD;
        this.gobj.scaleX = scale.x;
        this.gobj.scaleY = scale.y;
        this.gobj.scaleZ = scale.z;
        computeGobjModelMatrix(nextBase, this.gobj);

        const inverseOldBase = mat4.invert(mat4.create(), oldBase);
        if (inverseOldBase === null) {
            mat4.copy(this.modelMatrix, nextBase);
            return;
        }
        const localAdjustment = mat4.mul(mat4.create(), this.modelMatrix, inverseOldBase);
        mat4.mul(this.modelMatrix, localAdjustment, nextBase);
    }

    public setVertexColorsEnabled(v: boolean): void {
        for (const modelInstance of this.getModelInstances())
            modelInstance.setVertexColorsEnabled(v);
    }

    public setTexturesEnabled(v: boolean): void {
        for (const modelInstance of this.getModelInstances())
            modelInstance.setTexturesEnabled(v);
    }

    public bindLightSetting(lightSetting: BRRES.LightSetting): void {
        for (const modelInstance of this.getModelInstances())
            modelInstance.bindLightSetting(lightSetting);
    }

    public destroy(device: GfxDevice): void {
        for (const modelInstance of this.getModelInstances())
            modelInstance.releaseMorphBuffers(device);
    }
}

const movingScenery = new Set([0x13c, 0x16f, 0x170, 0x1f7, 0x1f8, 0x1f9, 0x1fb, 0x1fc, 0x1fe, 0x1ff, 0x208, 0x209]);

class SimpleObjectRenderer extends GobjPreviewRenderer {
    private livePose: PlaytestObjectPose | null = null;

    public updateLivePose(read: PlaytestRuntime['readObjectPose']): void {
        if (movingScenery.has(this.gobj.objectId))
            this.livePose = read?.(this.gobj.editorIndex, this.gobj.objectId) ?? null;
    }

    constructor(public modelInstance: MDL0ModelInstance, gobj: GOBJ) {
        super(gobj);
    }

    public override getModelInstances(): MDL0ModelInstance[] {
        return [this.modelInstance];
    }

    public prepareToRender(device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        if (!this.visible || this.livePose?.state)
            return;
        if (this.livePose) {
            const { pos, basis, scale } = this.livePose;
            poseMatrix(this.modelInstance.modelMatrix, pos, basis, scale);
            mat4.mul(this.modelInstance.modelMatrix, posMtx, this.modelInstance.modelMatrix);
        } else {
            mat4.copy(this.modelInstance.modelMatrix, this.modelMatrix);
        }
        this.modelInstance.prepareToRender(device, renderInstManager, viewerInput);
    }
}

class MultiObjectRenderer extends GobjPreviewRenderer {
    constructor(public modelInstances: MDL0ModelInstance[], gobj: GOBJ) {
        super(gobj);
    }

    public override getModelInstances(): MDL0ModelInstance[] {
        return this.modelInstances;
    }

    public prepareToRender(device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        if (!this.visible)
            return;
        for (const modelInstance of this.modelInstances) {
            mat4.copy(modelInstance.modelMatrix, this.modelMatrix);
            modelInstance.prepareToRender(device, renderInstManager, viewerInput);
        }
    }
}

/**
 * Preview of an object the game moves frame by frame. A controller ported from the game is
 * stepped once per 60 Hz frame of the preview clock; the subclass draws its pose.
 */
abstract class GameMotionRenderer<T extends MotionController> extends GobjPreviewRenderer {
    protected livePose: PlaytestObjectPose | null = null;
    private readPose?: PlaytestRuntime['readObjectPose'];

    public updateLivePose(read: PlaytestRuntime['readObjectPose']): void {
        this.readPose = read;
        this.livePose = read?.(this.gobj.editorIndex, this.gobj.objectId) ?? null;
    }

    protected partPose(index: number): PlaytestObjectPose | null {
        return this.readPose?.(this.gobj.editorIndex, this.gobj.objectId, index) ?? null;
    }

    public firstDrawn: MDL0ModelInstance | null = null;
    private controller: T | null = null;
    private frame = 0;
    private random: MotionRandom | null = null;

    constructor(gobj: GOBJ, protected readonly modelInstances: MDL0ModelInstance[]) {
        super(gobj);
    }

    public override getModelInstances(): MDL0ModelInstance[] {
        return this.modelInstances;
    }

    protected abstract createController(random: MotionRandom): T;

    public resetMotion(random: MotionRandom): void {
        this.random = random;
        this.controller = this.createController(random);
        this.frame = 0;
    }

    private readonly readCrate = (part?: number): PlaytestObjectPose | null =>
        this.readPose?.(this.gobj.editorIndex, this.gobj.objectId, part) ?? null;

    public stepMotion(kart?: MotionKart): void {
        if (kart && this.readPose && (this.controller instanceof WoodboxController || this.controller instanceof ItemboxWController))
            this.controller.step(kart, this.readCrate);
        else
            this.controller?.step(kart);
        this.frame++;
    }

    protected abstract drawController(controller: T, frame: number, device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void;

    public override setEditorTransform(translation: { x: number; y: number; z: number }, rotation: { x: number; y: number; z: number }, scale: { x: number; y: number; z: number }): void {
        super.setEditorTransform(translation, rotation, scale);
        // rebuild the pose without rewinding the animation clock while dragging
        if (this.random)
            this.controller = this.createController(this.random);
    }

    public prepareToRender(device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        if (!this.visible || !this.controller)
            return;
        this.firstDrawn = null;
        this.drawController(this.controller, this.frame, device, renderInstManager, viewerInput);
    }

    /** Draws `instance` at a game pose (position plus rotation columns), scaled like the object. */
    protected drawPose(instance: MDL0ModelInstance, pos: RouteV3, basis: RouteBasis, device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput, scale = gobjScale(this.gobj)): void {
        this.firstDrawn ??= instance;
        poseMatrix(instance.modelMatrix, pos, basis, scale);
        mat4.mul(instance.modelMatrix, posMtx, instance.modelMatrix);
        mat4.copy(this.modelMatrix, instance.modelMatrix);
        instance.prepareToRender(device, renderInstManager, viewerInput);
    }

    /** Draws `instance` at `pos` with the object's placed rotation and a yaw override (radians). */
    protected drawPlaced(instance: MDL0ModelInstance, pos: RouteV3, yaw: number, device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput, scale = gobjScale(this.gobj)): void {
        this.firstDrawn ??= instance;
        const g = this.gobj;
        computeModelMatrixSRT(instance.modelMatrix, scale[0], scale[1], scale[2], g.rotationX, yaw, g.rotationZ, pos[0], pos[1], pos[2]);
        mat4.mul(instance.modelMatrix, posMtx, instance.modelMatrix);
        mat4.copy(this.modelMatrix, instance.modelMatrix);
        instance.prepareToRender(device, renderInstManager, viewerInput);
    }
}

// keep the named joint, shape, visibility and material tracks on one clock.
class ClipPlayer {
    private readonly controller = new AnimationController(60);
    private boundName: string | null = null;

    constructor(private readonly instance: MDL0ModelInstance, private readonly rres: BRRES.RRES) {
    }

    public play(name: string | null, frame: number): void {
        if (name !== null && name !== this.boundName) {
            this.instance.bindRRESAnimations(this.controller, this.rres, name);
            if (name === 'bombCore') {
                this.instance.bindCLR0(this.controller, this.rres.clr0.find(c => c.name === 'bombCoreRed') ?? null);
            }
            this.boundName = name;
        }
        this.controller.setTimeInFrames(frame);
    }
}

type HighwayCarKind = 'car' | 'truck' | 'bomb';

/** Moonview Highway traffic: car_body, kart_truck, K_bomb_car, K_bomb_car1 (ObjCarTGE). */
class HighwayCarRenderer extends GameMotionRenderer<CarTgeController> {
    private readonly lightController = new AnimationController(60);
    private readonly keyClip: ClipPlayer | null;
    private keyFrame = 0;
    private lastFrame = 0;
    private readonly blinkLeft: string;
    private readonly blinkRight: string;
    private boundBlinker: string | null = null;
    private blinkerSince = 0;

    constructor(
        gobj: GOBJ,
        private readonly kind: HighwayCarKind,
        private readonly rail: Rail,
        private readonly floor: FloorProbe | null,
        private readonly bodyInstances: MDL0ModelInstance[],
        private readonly lightInstance: MDL0ModelInstance | null,
        private readonly rres: BRRES.RRES,
        private readonly collisionRadius: number,
        private readonly blast: { instance: MDL0ModelInstance; clip: ClipPlayer } | null,
    ) {
        const extra = lightInstance ?? blast?.instance;
        super(gobj, extra ? [...bodyInstances, extra] : bodyInstances);
        const key = bodyInstances.find(instance => instance.mdl0Model.mdl0.name === 'Kbomneji');
        this.keyClip = key ? new ClipPlayer(key, rres) : null;
        this.blinkLeft = kind === 'truck' ? 'K_truck_light_left' : 'K_car_light_left';
        this.blinkRight = kind === 'truck' ? 'K_truck_light_right' : 'K_car_light';
    }

    protected createController(): CarTgeController {
        this.boundBlinker = null;
        this.keyFrame = this.lastFrame = 0;
        return new CarTgeController(this.rail, {
            kind: this.kind, settings: gobjSettings(this.gobj), scaleZ: this.gobj.scaleZ, floor: this.floor,
            scaleX: this.gobj.scaleX, collisionRadius: this.collisionRadius,
        });
    }

    protected drawController(car: CarTgeController, frame: number, device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        const { pos, basis } = this.livePose ?? car;
        const scale = this.livePose?.scale ?? car.reviveScale ?? gobjScale(this.gobj);
        if (this.blast) {
            const age = this.livePose?.frame ?? car.bombFrame;
            // PAL freezes the wind-up key through the blast and the whole revival.
            this.keyFrame += Math.max(0, frame - this.lastFrame - Math.max(0, age));
            this.lastFrame = frame;
            this.keyClip?.play('Kbomneji', this.keyFrame);
            this.particleStates[0] = age < 0 ? undefined : 'off';
            if (CarTgeController.blasting(age)) {
                // 0x806D9D9C uses the same fixed scale for bombCore and rk_bombHei.
                const size = 1250 / 900;
                this.particleStates[0] = 'rk_bombHei';
                this.blast.clip.play('bombCore', age);
                this.drawPose(this.blast.instance, pos, basis, device, renderInstManager, viewerInput, [size, size, size]);
                return;
            }
            if (CarTgeController.hidden(age))
                return;
        }
        for (const instance of this.bodyInstances)
            this.drawPose(instance, pos, basis, device, renderInstManager, viewerInput, scale);
        if (this.lightInstance === null || car.blinker === 'off') {
            this.boundBlinker = null;
            return;
        }
        if (car.blinker !== this.boundBlinker) {
            // HighwayManager starts both the pattern and texture transform (0x806D469C, 0x806D4930).
            const name = car.blinker === 'left' ? this.blinkLeft : this.blinkRight;
            this.lightInstance.bindPAT0(this.lightController, getRresPat0(this.rres, name));
            this.lightInstance.bindSRT0(this.lightController, getRresSrt0(this.rres, name));
            this.boundBlinker = car.blinker;
            this.blinkerSince = frame;
        }
        this.lightController.setTimeInFrames(frame - this.blinkerSince);
        this.drawPose(this.lightInstance, pos, basis, device, renderInstManager, viewerInput, scale);
    }
}

/** Coconut Mall's parked-and-reversing cars (ObjCarA: CarA1, CarA2, CarA3). */
class CoconutMallCarRenderer extends GameMotionRenderer<CarAController> {
    private readonly wheelController = new AnimationController(60);

    constructor(gobj: GOBJ, private readonly rail: Rail, instances: MDL0ModelInstance[], wheels: BRRES.SRT0 | null) {
        super(gobj, instances);
        if (wheels !== null)
            for (const instance of instances)
                instance.bindSRT0(this.wheelController, wheels);
    }

    protected createController(): CarAController {
        return new CarAController(this.rail, { settings: gobjSettings(this.gobj) });
    }

    protected drawController(car: CarAController, frame: number, device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        this.wheelController.setTimeInFrames(car.wheelFrame);
        const { pos, basis } = this.livePose ?? car;
        for (const instance of this.modelInstances)
            this.drawPose(instance, pos, basis, device, renderInstManager, viewerInput, this.livePose?.scale);
    }
}

class RouteCritterRenderer<T extends RoutedPose & { step(): void; anim?: AnimState; scale?: RouteV3 }> extends GameMotionRenderer<T> {
    private readonly clips: ClipPlayer[];

    constructor(gobj: GOBJ, instances: MDL0ModelInstance[], rres: BRRES.RRES, private readonly create: (gobj: GOBJ, random: MotionRandom) => T) {
        super(gobj, instances);
        this.clips = instances.map((instance) => new ClipPlayer(instance, rres));
    }

    protected createController(random: MotionRandom): T {
        return this.create(this.gobj, random);
    }

    protected drawController(critter: T, frame: number, device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        if (this.livePose && (critter instanceof CataquackController || critter instanceof KuriboController)) {
            const { pos, basis, scale, state, frame } = this.livePose;
            if (critter instanceof KuriboController && frame < 0)
                return;
            const clip = critter instanceof KuriboController ? (state ? 'walk_r' : 'walk_l') : (state ? 'throw' : 'walk');
            this.clips[0].play(clip, frame);
            this.drawPose(this.modelInstances[0], pos, basis, device, renderInstManager, viewerInput, scale);
            return;
        }
        const pose = critter instanceof RollingChompController ? this.partPose(0) : this.livePose;
        if (pose && critter instanceof WoodboxController ? pose.state !== 0 : !critter.visible)
            return;
        if (critter instanceof PenguinController)
            this.particleStates[0] = critter.anim.name === 'slider' ? undefined : 'off';
        else if (critter instanceof CrabController)
            this.particleStates[0] = critter.anim.name === 'wait' ? 'off' : undefined;
        else if (critter instanceof MoleController)
            this.particleStates[0] = critter.anim.name === 'jump' ? 'rk_choropuJump' : undefined;
        for (let i = 0; i < this.modelInstances.length; i++) {
            if (critter.anim !== undefined)
                this.clips[i].play(critter.anim.name, critter.anim.frame);
            const { pos, basis, scale } = pose ?? critter;
            this.drawPose(this.modelInstances[i], pos, critter instanceof MoleController ? critter.basis : basis, device, renderInstManager, viewerInput,
                critter instanceof SunController ? critter.scale : scale);
        }
    }
}

class MushroomRenderer extends GameMotionRenderer<MushroomController> {
    protected createController(): MushroomController {
        const g = this.gobj;
        return new MushroomController(g.objectId === 0x1f6, gobjPosition(g), [g.rotationX, g.rotationY, g.rotationZ], gobjScale(g), gobjSettings(g));
    }

    protected drawController(controller: MushroomController, frame: number, device: GfxDevice, manager: GfxRenderInstManager, input: Viewer.ViewerRenderInput): void {
        const { pos, basis, scale } = this.livePose ?? controller;
        const [stem, cap] = this.modelInstances;
        this.drawPose(cap, pos, basis, device, manager, input, scale);
        this.drawPose(stem, gobjPosition(this.gobj), this.gobj.objectId === 0x1f6 ? basis : gobjBasis(this.gobj), device, manager, input);
    }
}

// ObjectPylon motion and neighbor contacts run in Kinoko. PAL 0x8082D044 hides state 2.
class PylonRenderer extends GameMotionRenderer<MotionController> {
    protected createController(): MotionController {
        return { step() {} };
    }

    protected drawController(_controller: MotionController, _frame: number, device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        const pose = this.livePose;
        if (!pose)
            this.drawPlaced(this.modelInstances[0], gobjPosition(this.gobj), this.gobj.rotationY, device, renderInstManager, viewerInput);
        else if (pose.state !== 2)
            this.drawPose(this.modelInstances[0], pose.pos, pose.basis, device, renderInstManager, viewerInput, pose.scale);
    }
}

class BackgroundBooRenderer extends GameMotionRenderer<BackgroundBooController> {
    public showWhenHidden = true;

    protected createController(random: MotionRandom): BackgroundBooController {
        return new BackgroundBooController(gobjPosition(this.gobj), random);
    }

    protected drawController(boo: BackgroundBooController, frame: number, device: GfxDevice, manager: GfxRenderInstManager, input: Viewer.ViewerRenderInput): void {
        if (!boo.alpha && !this.showWhenHidden)
            return;
        const model = this.modelInstances[0];
        const color = model.mdl0Model.mdl0.materials[0]?.colorConstants[3] ?? White;
        const alpha = this.showWhenHidden ? Math.max(80, boo.alpha) : boo.alpha;
        model.setColorOverride(ColorKind.K3, { ...color, a: alpha / 255 });
        this.drawPlaced(model, boo.pos, this.gobj.rotationY, device, manager, input);
    }
}

class PakkunRenderer extends GameMotionRenderer<MotionController> {
    public previewStart: number | null = null;
    public attackFrame = 0;
    public readonly hasAttack: boolean;
    private readonly duration: number;
    private readonly player: ClipPlayer;

    constructor(gobj: GOBJ, model: MDL0ModelInstance, rres: BRRES.RRES, public readonly radius: number) {
        super(gobj, [model]);
        this.player = new ClipPlayer(model, rres);
        this.duration = rres.chr0.find(clip => clip.name === 'attack')?.duration ?? 0;
        this.hasAttack = this.duration > 0;
    }

    protected createController(): MotionController {
        return { step() {} };
    }

    protected drawController(_controller: MotionController, frame: number, device: GfxDevice, manager: GfxRenderInstManager, input: Viewer.ViewerRenderInput): void {
        const pose = this.livePose;
        if (pose) {
            this.previewStart = null;
            this.player.play(pose.state && this.hasAttack ? 'attack' : 'wait', pose.frame);
            this.drawPose(this.modelInstances[0], pose.pos, pose.basis, device, manager, input, pose.scale);
            return;
        }
        const manual = this.previewStart === null ? undefined : Math.floor((input.time - this.previewStart) * 0.06);
        if (manual !== undefined && manual >= this.duration + PAKKUN_RECOVERY)
            this.previewStart = null;
        const clip = pakkunClip(frame, this.gobj.objectArg0, this.duration, manual);
        this.attackFrame = clip.name === 'attack' ? clip.frame : 0;
        this.player.play(clip.name, clip.frame);
        this.drawPlaced(this.modelInstances[0], gobjPosition(this.gobj), this.gobj.rotationY, device, manager, input);
    }
}

class RingRenderer extends GameMotionRenderer<RingController> {
    private readonly clock = new AnimationController(60);
    private phase = -1;

    constructor(gobj: GOBJ, instance: MDL0ModelInstance, private readonly rres: BRRES.RRES, private readonly name: string) {
        super(gobj, [instance]);
        instance.bindCLR0(null, null);
    }

    protected createController(): RingController {
        return new RingController(gobjSettings(this.gobj), gobjPosition(this.gobj), gobjBasis(this.gobj));
    }

    protected drawController(ring: RingController, frame: number, device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        if (!ring.visible)
            return;
        const model = this.modelInstances[0];
        if (this.phase !== ring.phase) {
            this.phase = ring.phase;
            const name = this.name + (ring.phase === 1 ? '_Roop' : '_Fin');
            const clip = ring.phase > 0 ? this.rres.clr0.find(c => c.name === name) : null;
            model.bindCLR0(clip ? this.clock : null, clip ?? null);
        }
        this.clock.setTimeInFrames(ring.timer + (ring.phase >= 3 ? this.gobj.objectArg3 + 1 : 0));
        this.drawPose(model, ring.pos, ring.basis, device, renderInstManager, viewerInput);
    }
}

class RouteGroupRenderer extends GameMotionRenderer<MovingGroup> {
    private readonly clips: ClipPlayer[];

    constructor(gobj: GOBJ, instances: MDL0ModelInstance[], rres: BRRES.RRES, private readonly create: (gobj: GOBJ, random: MotionRandom) => MovingGroup) {
        super(gobj, instances);
        this.clips = instances.map(instance => new ClipPlayer(instance, rres));
    }

    protected createController(random: MotionRandom): MovingGroup {
        return this.create(this.gobj, random);
    }

    protected drawController(group: MovingGroup, frame: number, device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        const anchored = group instanceof ChompController;
        const hopping = group instanceof HoppingChompController;
        const head = anchored ? this.livePose : hopping ? this.partPose(0) : null;
        const offset = head ? routeVec.sub(head.pos, group.parts[0].pos) : null;
        for (let i = 0; i < group.parts.length; i++) {
            const part = group.parts[i];
            const pose = anchored || hopping ? (i === 0 ? head : null) :
                group instanceof RollingController ? (i === 0 ? this.livePose : null) : this.partPose(i);
            this.particleStates[i] = undefined;
            if (pose ? pose.state !== 0 : !part.visible) {
                this.particleStates[i] = 'hidden';
                continue;
            }
            if (group instanceof VolcanoController)
                this.particleStates[i] = group.parts[i].landed ? 'rk_volcBrk' : undefined;
            else if (group instanceof RollingController)
                this.particleStates[i] = i === 1 ? 'rk_koopaBall' : 'off';
            else if (group instanceof WigglerController)
                this.particleStates[i] = i !== 0 ? 'off' : part.anim?.name === 'head_wait2' ? 'rk_hanaPun' : 'rk_hanaBlow';
            if (part.anim)
                this.clips[i].play(part.anim.name, part.anim.frame);
            let pos = pose?.pos ?? part.pos;
            if (offset && anchored && i >= 2)
                pos = routeVec.add(pos, routeVec.scale(offset, (group.parts.length - i) / (group.parts.length - 2)));
            if (offset && hopping && i > 0 && i < group.boxStart)
                pos = routeVec.add(pos, offset);
            this.drawPose(this.modelInstances[i], pos, pose?.basis ?? part.basis, device, renderInstManager, viewerInput, pose?.scale ?? part.scale);
        }
    }
}

// The ship steps the shots together. Each target keeps its own editor index and effect origin.
class HeyhoBallRenderer extends MultiObjectRenderer {
    public ball?: HeyhoBallController;
    public firstDrawn: MDL0ModelInstance | null = null;
    private readonly blink = new AnimationController(60);
    private readonly blast: ClipPlayer;

    constructor(gobj: GOBJ, shell: MDL0ModelInstance, core: MDL0ModelInstance, rres: BRRES.RRES, bomb: BRRES.RRES) {
        super([shell, core], gobj);
        shell.bindCLR0(this.blink, rres.clr0.find(c => c.name === 'HeyhoBallGBA_blink') ?? null);
        this.blast = new ClipPlayer(core, bomb);
    }

    public override prepareToRender(device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        const ball = this.ball;
        this.firstDrawn = null;
        this.particleStates[0] = ball?.effect ?? 'off';
        if (!this.visible || !ball?.visible)
            return;

        const exploding = ball.state === 'blast';
        const model = this.firstDrawn = this.modelInstances[exploding ? 1 : 0];
        mat4.translate(this.modelMatrix, posMtx, ball.input.pos);
        if (exploding) {
            const scale = 1500 / 900;
            mat4.scale(this.modelMatrix, this.modelMatrix, [scale, scale, scale]);
            mat4.copy(model.modelMatrix, this.modelMatrix);
            this.blast.play('bombCore', ball.frame);
        } else {
            this.blink.setTimeInFrames(ball.blinkFrame);
            const g = this.gobj;
            computeModelMatrixSRT(model.modelMatrix, g.scaleX, g.scaleY, g.scaleZ, g.rotationX, g.rotationY, g.rotationZ, ...ball.pos);
            mat4.mul(model.modelMatrix, posMtx, model.modelMatrix);
        }
        model.prepareToRender(device, renderInstManager, viewerInput);
    }
}

/** Ships and balloons cruising a route (ObjFloating, ObjHeyhoShip, ObjShip64). */
class RouteCruiserRenderer extends GameMotionRenderer<FloatingController | HeyhoShipController | Ship64Controller> {
    constructor(gobj: GOBJ, instances: MDL0ModelInstance[], private readonly create: (gobj: GOBJ) => FloatingController | HeyhoShipController | Ship64Controller) {
        super(gobj, instances);
    }

    protected createController(): FloatingController | HeyhoShipController | Ship64Controller {
        return this.create(this.gobj);
    }

    protected drawController(ship: FloatingController | HeyhoShipController | Ship64Controller, frame: number, device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        const placed = ship instanceof FloatingController && !ship.turns;
        const pos = this.livePose?.pos ?? ship.pos;
        // the launcher updates its position only. the ship animates aim and recoil.
        const basis = ship instanceof HeyhoShipController ? ship.basis : this.livePose?.basis ?? ship.basis;
        for (const instance of this.modelInstances) {
            if (placed)
                this.drawPlaced(instance, pos, this.gobj.rotationY, device, renderInstManager, viewerInput);
            else
                this.drawPose(instance, pos, basis, device, renderInstManager, viewerInput, this.livePose?.scale);
        }
    }
}

type ThwompController = DossunNormalController | DossunSyuukaiController | DossunYokoMoveController | DossunTsuibiController;

/** Thwomps (dossunc): stomping in place, patrolling a route, gliding, or the chasing pair. */
class ThwompRenderer extends GameMotionRenderer<ThwompController> {
    private readonly patControllers: AnimationController[];
    private readonly patFrames: number;
    private readonly wakeClock = new AnimationController(60);
    private readonly wakeFrames: number;

    constructor(gobj: GOBJ, instances: MDL0ModelInstance[], rres: BRRES.RRES, private readonly rail: Rail | null, private readonly floor: FloorProbe | null) {
        super(gobj, instances);
        const pat0 = getRresPat0(rres, 'dossun');
        const wake = getRresChr0(rres, 'wake_up');
        this.wakeFrames = wake?.duration ?? 0;
        if (wake && (gobj.objectId === 0x162 || (rail && gobj.objectArg1 === 3)))
            instances[0].bindCHR0(this.wakeClock, wake);
        this.patFrames = pat0 !== null ? pat0.duration : 1;
        this.patControllers = instances.map((instance) => {
            const controller = new AnimationController(60);
            if (pat0 !== null)
                instance.bindPAT0(controller, pat0);
            return controller;
        });
    }

    protected createController(): ThwompController {
        const options = { settings: gobjSettings(this.gobj), position: gobjPosition(this.gobj), yaw: this.gobj.rotationY, floor: this.floor, patFrames: this.patFrames };
        const type = this.gobj.objectArg1;
        if (this.rail !== null && type === 1)
            return new DossunSyuukaiController(this.rail, options);
        if (this.rail !== null && type === 2)
            return new DossunTsuibiController(this.rail, options);
        if (this.gobj.objectId === 0x162 || (this.rail !== null && type === 3))
            return new DossunYokoMoveController(this.rail, { ...options, wakeFrames: this.wakeFrames });
        return new DossunNormalController(options);
    }

    protected drawController(thwomp: ThwompController, frame: number, device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        const bodies = thwomp instanceof DossunTsuibiController ? thwomp.bodies : [thwomp.body];
        if (thwomp instanceof DossunYokoMoveController)
            this.wakeClock.setTimeInFrames(thwomp.wakeFrame);
        for (let i = 0; i < this.modelInstances.length && i < bodies.length; i++) {
            const body = bodies[i];
            this.particleStates[i] = body.stomping === 'grounded' ? 'rk_dossun' : 'off';
            this.patControllers[i].setTimeInFrames(body.patFrame ?? 0);
            const pose = this.partPose(i);
            if (pose)
                this.drawPose(this.modelInstances[i], pose.pos, pose.basis, device, renderInstManager, viewerInput, pose.scale);
            else
                this.drawPlaced(this.modelInstances[i], body.pos, body.yaw, device, renderInstManager, viewerInput);
        }
    }
}

class ItemboxRenderer extends GameMotionRenderer<ItemboxController> {
    constructor(gobj: GOBJ, instance: MDL0ModelInstance, private readonly create: (gobj: GOBJ) => ItemboxController) {
        super(gobj, [instance]);
    }

    protected createController(): ItemboxController {
        return this.create(this.gobj);
    }

    protected drawController(box: ItemboxController, frame: number, device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        if (box.visible)
            this.drawPlaced(this.modelInstances[0], box.drawPos, this.gobj.rotationY, device, renderInstManager, viewerInput, box.scale);
    }
}

/** Item boxes and wooden crates released onto a conveyor. */
class ConveyorItemboxRenderer extends GameMotionRenderer<ItemboxWController> {
    constructor(gobj: GOBJ, instances: MDL0ModelInstance[], private readonly rail: Rail, private readonly kind: 'itembox' | 'woodbox', private readonly radius: number) {
        super(gobj, instances);
    }

    protected createController(): ItemboxWController {
        const scale = this.kind === 'woodbox' ? this.gobj.scaleX : ITEMBOX_SCALE[0];
        return new ItemboxWController(this.rail, gobjSettings(this.gobj), this.kind, this.radius * scale);
    }

    protected drawController(conveyor: ItemboxWController, frame: number, device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        for (let i = 0; i < conveyor.boxes.length && i < this.modelInstances.length; i++) {
            const box = conveyor.boxes[i];
            const pose = this.kind === 'woodbox' ? this.partPose(i) : null;
            if (pose && !pose.state)
                this.drawPose(this.modelInstances[i], pose.pos, pose.basis, device, renderInstManager, viewerInput, pose.scale);
            else if (!pose && box.active)
                this.drawPlaced(this.modelInstances[i], box.pos, this.gobj.rotationY, device, renderInstManager, viewerInput, this.kind === 'itembox' ? ITEMBOX_SCALE : undefined);
        }
    }
}

class PressRenderer extends GameMotionRenderer<PressController> {
    private readonly clip = new AnimationController(60);
    private readonly duration: number;

    constructor(gobj: GOBJ, model: MDL0ModelInstance, rres: BRRES.RRES, private readonly floor: FloorProbe | null) {
        super(gobj, [model]);
        const chr = getRresChr0(rres, 'Press');
        this.duration = chr?.duration ?? 31;
        if (chr)
            model.bindCHR0(this.clip, chr);
    }

    protected createController(): PressController {
        return new PressController(gobjPosition(this.gobj), gobjSettings(this.gobj), this.floor, this.duration);
    }

    protected drawController(press: PressController, frame: number, device: GfxDevice, manager: GfxRenderInstManager, input: Viewer.ViewerRenderInput): void {
        const pose = this.livePose;
        if (pose?.state)
            return;
        this.clip.setTimeInFrames(pose?.frame ?? press.animation);
        this.drawPose(this.modelInstances[0], pose?.pos ?? press.pos, pose?.basis ?? gobjBasis(this.gobj), device, manager, input, pose?.scale);
    }
}

class RotorRenderer extends GameMotionRenderer<RotorController> {
    protected createController(): RotorController {
        return new RotorController(this.gobj.objectId === 0x1a1, gobjPosition(this.gobj), gobjBasis(this.gobj), gobjSettings(this.gobj));
    }

    protected drawController(rotor: RotorController, frame: number, device: GfxDevice, manager: GfxRenderInstManager, input: Viewer.ViewerRenderInput): void {
        const firstBall = rotor.ring ? 0 : 1;
        if (firstBall)
            this.drawPlaced(this.modelInstances[0], gobjPosition(this.gobj), this.gobj.rotationY, device, manager, input);
        const m = input.camera.worldMatrix;
        const facing: RouteBasis = [[m[0], m[1], m[2]], [m[4], m[5], m[6]], [m[8], m[9], m[10]]];
        for (let i = firstBall; i < this.modelInstances.length; i++) {
            const part = i - firstBall;
            const pose = this.partPose(part);
            if (pose?.state || (!pose && this.livePose))
                continue;
            this.drawPose(this.modelInstances[i], pose?.pos ?? rotor.position(part), facing, device, manager, input, pose?.scale);
        }
    }
}

class FireSnakeRenderer extends GameMotionRenderer<FireSnakeController> {
    constructor(gobj: GOBJ, models: MDL0ModelInstance[], private readonly floor: FloorProbe | null,
        private readonly sun?: () => SunController) {
        super(gobj, models);
    }

    protected createController(random: MotionRandom): FireSnakeController {
        return new FireSnakeController(this.gobj.objectId === 0x1a8, gobjPosition(this.gobj), gobjBasis(this.gobj),
            gobjSettings(this.gobj), this.floor, random.copy(), this.sun?.());
    }

    protected drawController(snake: FireSnakeController, frame: number, device: GfxDevice, manager: GfxRenderInstManager, input: Viewer.ViewerRenderInput): void {
        const head = this.livePose;
        if (head ? head.state !== 0 : !snake.visible)
            return;
        const { pos, basis } = head ?? snake;
        this.drawPose(this.modelInstances[0], pos, basis, device, manager, input, head?.scale);
        if (this.modelInstances[3])
            this.drawPose(this.modelInstances[3], pos, basis, device, manager, input, head?.scale);
        for (let i = 0; i < 2; i++) {
            const pose = this.partPose(i);
            const kid = head ? pose : snake.child(i);
            if (!kid || pose?.state)
                continue;
            const s = this.gobj.scaleY * (0.75 - i * 0.25);
            this.drawPose(this.modelInstances[1 + i], kid.pos, kid.basis, device, manager, input, pose?.scale ?? [s, s, s]);
        }
    }
}

class PressLineRenderer extends GameMotionRenderer<ItemboxLineController> {
    private readonly pressController = new AnimationController(60);
    private readonly pressFrames: number;

    constructor(
        gobj: GOBJ,
        private readonly blockInstances: MDL0ModelInstance[],
        private readonly itemInstances: MDL0ModelInstance[],
        private readonly pressInstance: MDL0ModelInstance,
        pressRres: BRRES.RRES,
        private readonly rail: Rail,
        private readonly floor: FloorProbe | null,
    ) {
        super(gobj, [...blockInstances, ...itemInstances, pressInstance]);
        const chr0 = getRresChr0(pressRres, 'Press');
        this.pressFrames = chr0 !== null ? chr0.duration : 1;
        if (chr0 !== null)
            pressInstance.bindCHR0(this.pressController, chr0);
    }

    protected createController(): ItemboxLineController {
        return new ItemboxLineController(this.rail, gobjSettings(this.gobj), gobjPosition(this.gobj), this.floor, this.pressFrames);
    }

    protected drawController(line: ItemboxLineController, frame: number, device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        const yaw = this.gobj.rotationY;
        for (let i = 0; i < line.boxes.length; i++) {
            const box = line.boxes[i];
            if (box.state === 2 && i < this.blockInstances.length)
                this.drawPlaced(this.blockInstances[i], box.pos, yaw, device, renderInstManager, viewerInput);
            else if (box.state === 1 && i < this.itemInstances.length)
                this.drawPlaced(this.itemInstances[i], box.pos, yaw, device, renderInstManager, viewerInput, ITEMBOX_SCALE);
        }
        const press = this.partPose(0);
        if (press?.state)
            return;
        this.pressController.setTimeInFrames(press?.frame ?? line.pressFrame);
        if (press)
            this.drawPose(this.pressInstance, press.pos, press.basis, device, renderInstManager, viewerInput, press.scale);
        else
            this.drawPlaced(this.pressInstance, line.pressPos, yaw, device, renderInstManager, viewerInput);
    }
}

class EditorStartPreviewRenderer implements BaseObject {
    public visible = true;
    public modelMatrix = mat4.create();

    constructor(public driverInstance: MDL0ModelInstance, public kartInstances: MDL0ModelInstance[], public slotIndex: number) {
    }

    public setTransform(position: { x: number; y: number; z: number; }, rotation: { x: number; y: number; z: number; }): void {
        computeModelMatrixSRT(this.modelMatrix, 1, 1, 1, rotation.x * MathConstants.DEG_TO_RAD, rotation.y * MathConstants.DEG_TO_RAD, rotation.z * MathConstants.DEG_TO_RAD, position.x, position.y, position.z);
        mat4.mul(this.modelMatrix, posMtx, this.modelMatrix);
    }

    /**
     * Same as {@link setTransform} but from a quaternion, which is what the playtest physics
     * runtime reports. Position is still in game units; `posMtx` applies the 0.1 scene scale.
     */
    public setTransformFromQuat(position: { x: number; y: number; z: number; }, rotation: { x: number; y: number; z: number; w: number; }): void {
        quat.set(startPreviewScratchQuat, rotation.x, rotation.y, rotation.z, rotation.w);
        quat.normalize(startPreviewScratchQuat, startPreviewScratchQuat);
        vec3.set(startPreviewScratchPos, position.x, position.y, position.z);
        mat4.fromRotationTranslation(this.modelMatrix, startPreviewScratchQuat, startPreviewScratchPos);
        mat4.mul(this.modelMatrix, posMtx, this.modelMatrix);
    }

    public setVertexColorsEnabled(v: boolean): void {
        this.driverInstance.setVertexColorsEnabled(v);
        for (let i = 0; i < this.kartInstances.length; i++)
            this.kartInstances[i].setVertexColorsEnabled(v);
    }

    public setTexturesEnabled(v: boolean): void {
        this.driverInstance.setTexturesEnabled(v);
        for (let i = 0; i < this.kartInstances.length; i++)
            this.kartInstances[i].setTexturesEnabled(v);
    }

    public bindLightSetting(lightSetting: BRRES.LightSetting): void {
        this.driverInstance.bindLightSetting(lightSetting);
        for (let i = 0; i < this.kartInstances.length; i++)
            this.kartInstances[i].bindLightSetting(lightSetting);
    }

    public prepareToRender(device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        if (!this.visible)
            return;

        const bodyInstance = this.kartInstances.find((instance) => instance.mdl0Model.mdl0.name === 'body') ?? this.kartInstances[0];
        mat4.copy(bodyInstance.modelMatrix, this.modelMatrix);
        bodyInstance.prepareToRender(device, renderInstManager, viewerInput);

        for (let i = 0; i < this.kartInstances.length; i++) {
            const kartInstance = this.kartInstances[i];
            if (kartInstance === bodyInstance)
                continue;

            const modelName = kartInstance.mdl0Model.mdl0.name;
            if (modelName === 'shadow')
                continue;

            const attachmentMatrix = this.findKartAttachmentMatrix(bodyInstance, modelName);
            if (attachmentMatrix)
                mat4.copy(kartInstance.modelMatrix, attachmentMatrix);
            else
                placePreviewBikePart(kartInstance.modelMatrix, this.modelMatrix, modelName);
            kartInstance.prepareToRender(device, renderInstManager, viewerInput);
        }

        placePreviewBikePart(this.driverInstance.modelMatrix, this.modelMatrix, 'driver');
        this.driverInstance.prepareToRender(device, renderInstManager, viewerInput);
    }

    public destroy(device: GfxDevice): void {
    }

    private findKartAttachmentMatrix(bodyInstance: MDL0ModelInstance, modelName: string): mat4 | null {
        const attachmentNames = kartModelAttachmentNames.get(modelName) ?? [modelName];
        for (let i = 0; i < attachmentNames.length; i++) {
            const node = bodyInstance.mdl0Model.mdl0.nodes.find((candidate) => candidate.name === attachmentNames[i]);
            if (node !== undefined)
                return bodyInstance.getNodeToWorldMatrixReference(node.mtxId);
        }
        return null;
    }
}

const startPreviewScratchQuat = quat.create();
const startPreviewScratchPos = vec3.create();

const kartModelAttachmentNames = new Map<string, string[]>([
    ['handle', ['handle', 'handle_all', 'handle_drive']],
    ['swingarm', ['swingarm', 'r_sus']],
    ['tire_f', ['tire_f', 'f_sus', 'tire']],
    ['tire_r', ['tire_r', 'r_sus', 'swingarm']],
    ['tire_r1', ['tire_r1', 'r_sus', 'swingarm']],
]);

class Aurora extends SimpleObjectRenderer {
    private nodeIndices: number[] = [];
    private raceTime?: number;

    constructor(modelInstance: MDL0ModelInstance, gobj: GOBJ, private readonly clock: AnimationController) {
        super(modelInstance, gobj);

        // Nintendo is really cool lol
        for (let i = 0; i < 37; i++) {
            const nodeName = 'joint' + (i + 2);
            this.nodeIndices.push(this.modelInstance.mdl0Model.mdl0.nodes.findIndex((node) => node.name === nodeName)!);
        }
    }

    public override updateLivePose(read: PlaytestRuntime['readObjectPose']): void {
        this.raceTime = read?.(this.gobj.editorIndex, this.gobj.objectId)?.frame;
    }

    public override prepareToRender(device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        if (!this.visible)
            return;

        const timeInFrames = this.raceTime ?? this.clock.getTimeInFrames();
        const jointDist = 416.66000366;

        for (let i = 0; i < this.nodeIndices.length; i++) {
            const nodeIndex = this.nodeIndices[i];
            if (nodeIndex < 0)
                continue;
            const node = this.modelInstance.mdl0Model.mdl0.nodes[nodeIndex];
            const dst = node.modelMatrix;

            dst[12] = (i + 2) * jointDist;
            dst[13] = auroraHeight(jointDist * i, timeInFrames);
            dst[14] = 0;
        }

        super.prepareToRender(device, renderInstManager, viewerInput);
    }
}

async function loadSZS(buffer: ArrayBufferSlice): Promise<U8.U8Archive> {
    return U8.parse(await Yaz0.decompress(buffer));
}

class MarioKartWiiSceneDesc implements Viewer.SceneDesc {
    constructor(public id: string, public name: string) {}

    private static createModelInstanceFromRRES(renderer: MarioKartWiiRenderer, rres: BRRES.RRES, objectName: string, coursePath?: string): MDL0ModelInstance {
        const modelCache = renderer.modelCache;
        // Look the model up in *this* archive first: a placed model of the same name loaded later
        // must not take over every object preview that uses the name.
        const mdl0Model = assertExists(modelCache.modelsByRRES.get(rres)?.get(objectName) ?? modelCache.modelCache.get(objectName));
        const mdl0Instance = new MDL0ModelInstance(renderer.textureHolder, mdl0Model, objectName);
        mdl0Instance.setSortKeyLayer(GfxRendererLayer.OPAQUE + 1);
        if (coursePath) {
            renderer.registerCoursePlayback(coursePath, rres);
            renderer.bindEditorAnimations(mdl0Instance, rres, coursePath);
        } else {
            mdl0Instance.bindRRESAnimations(renderer.animationController, rres, null);
        }
        return mdl0Instance;
    }

    public static spawnObjectFromKMP(device: GfxDevice, renderer: MarioKartWiiRenderer, arc: U8.U8Archive, gobj: GOBJ, routes: POTIRoute[], allGobjs: readonly GOBJ[] = []): void {
        const getRRES = (objectName: string): BRRES.RRES => {
            const arcPath = `./${objectName}.brres`;
            const file = arc.findFileData(arcPath) ?? renderer.commonCache.findFileData(arcPath);
            renderer.modelCache.ensureRRES(device, renderer, arcPath, file);
            return assertExists(renderer.modelCache.rresCache.get(arcPath));
        };

        const createModelInstance = (rresName: string, mdl0Name: string = rresName): MDL0ModelInstance => {
            return this.createModelInstanceFromRRES(renderer, getRRES(rresName), mdl0Name);
        };

        const spawnSimpleObject = (rresName: string, mdl0Name: string = rresName): SimpleObjectRenderer => {
            const rres = getRRES(rresName);
            const b = this.createModelInstanceFromRRES(renderer, rres, mdl0Name);
            if (rres.chr0.length > 1) {
                const name = mdl0Name === 'crab' ? 'wait' : mdl0Name === 'sanbo' ? 'move' : mdl0Name === 'penguin_s' ? 'walk' : mdl0Name;
                if (rres.chr0.some(clip => clip.name === name))
                    b.bindRRESAnimations(renderer.animationController, rres, name);
            }
            const obj = new SimpleObjectRenderer(b, gobj);
            renderer.baseObjects.push(obj);
            return obj;
        };

        const spawnCompositeObject = (instances: MDL0ModelInstance[]): MultiObjectRenderer => {
            const obj = new MultiObjectRenderer(instances, gobj);
            renderer.baseObjects.push(obj);
            return obj;
        };

        const getRoute = (): POTIRoute | null => {
            if (gobj.routeId === 0xFFFF)
                return null;
            return routes[gobj.routeId] ?? null;
        };

        const getRail = (): Rail | null => railFromRoute(getRoute());
        const hasModel = (rres: BRRES.RRES, name: string): boolean => rres.mdl0.some((model) => model.name === name);

        const spawnGroup = (resource: string, create: (g: GOBJ, random: MotionRandom) => MovingGroup, modelName = resource): void => {
            const liftStart = resource === 'heyho2' ? renderer.setupRandom.copy() : null;
            const group = create(gobj, liftStart ? renderer.setupRandom : new MotionRandom());
            if (!group.parts.length) {
                spawnSimpleObject(resource, modelName);
                return;
            }
            const instances = group.parts.map((_, i) => {
                if (group instanceof HoppingChompController && i > 0)
                    return i < group.boxStart ? createModelInstance(resource, 'wanwan_chn') : createModelInstance('itembox');
                if (group instanceof ChompController && i > 0)
                    return createModelInstance(resource, i === 1 ? 'pile' : 'wanwan_chn');
                if (group instanceof RollingController && i > 0)
                    return i === 1 ? createModelInstance('bombCore') : createModelInstance(resource, 'ef_koopaBall');
                const model = group instanceof LiftController ? group.models[i] : group instanceof WigglerController ? wigglerModels[i] : modelName;
                return createModelInstance(resource, model);
            });
            const clips = getRRES(resource === 'koopaBall' ? 'bombCore' : resource);
            renderer.baseObjects.push(new RouteGroupRenderer(gobj, instances, clips, liftStart ? g => create(g, liftStart.copy()) : create));
        };

        const spawnHighwayCar = (kind: HighwayCarKind, resourceName: string): void => {
            const rres = getRRES(resourceName);
            let bodyNames: string[];
            let lightName: string | null = null;
            if (kind === 'bomb') {
                bodyNames = [resourceName, `K_bomb_tire00`, `Kbomneji`];
            } else {
                // ObjCarTGE picks the body by setting 4: car blue/red/yellow, truck blue/orange/green.
                const prefix = kind === 'truck' ? `K_truck` : `K_car`;
                const colours = kind === 'truck' ? ['_b', '_o', '_g'] : ['_b', '_r', '_y'];
                bodyNames = [prefix + colours[clampIndex(s16(gobj.objectArg3), colours.length)], `${prefix}_tire`];
                lightName = `${prefix}_light`;
            }
            const bodyInstances = bodyNames.filter((name) => hasModel(rres, name)).map((name) => createModelInstance(resourceName, name));
            const rail = getRail();
            if (rail === null) {
                spawnCompositeObject(bodyInstances);
                return;
            }
            const lightInstance = lightName !== null && hasModel(rres, lightName) ? createModelInstance(resourceName, lightName) : null;
            const core = kind === 'bomb' ? createModelInstance('bombCore') : null;
            const blast = core ? { instance: core, clip: new ClipPlayer(core, getRRES('bombCore')) } : null;
            renderer.baseObjects.push(new HighwayCarRenderer(gobj, kind, rail, renderer.routeFloor(arc), bodyInstances, lightInstance, rres, obj.collisionRadius, blast));
        };

        const spawnItembox = (create?: (rail: Rail) => (g: GOBJ) => ItemboxController): void => {
            const rail = create ? getRail() : null;
            const height = ITEMBOX_HEIGHT + (objName === 'itembox' ? s16(gobj.objectArg6) : 0);
            renderer.baseObjects.push(new ItemboxRenderer(gobj, createModelInstance('itembox'), rail && create ? create(rail) : g =>
                new ItemboxController([g.translationX, g.translationY + height, g.translationZ], gobjSettings(g), obj.collisionRadius)));
        };

        const spawnRouteCruiser = (resourceName: string, create: (rail: Rail) => (g: GOBJ) => FloatingController | HeyhoShipController | Ship64Controller): void => {
            const rail = getRail();
            if (rail === null) {
                spawnSimpleObject(resourceName);
                return;
            }
            renderer.baseObjects.push(new RouteCruiserRenderer(gobj, [createModelInstance(resourceName)], create(rail)));
        };

        const spawnFloating = (kind: FloatingKind): void => {
            spawnRouteCruiser(kind, (rail) => (g) => new FloatingController(rail, gobjSettings(g), kind));
        };

        const spawnGenericObject = (): boolean => {
            const candidates = getObjFlowResourceNames(obj)
                .map((resource) => resource.replace(/\.brres$/i, ''))
                .filter((resource) => resource.length > 0);
            for (const resourceName of candidates) {
                try {
                    const rres = getRRES(resourceName);
                    const mdl0Name = rres.mdl0.find((model) => model.name === objName)?.name ?? rres.mdl0[0]?.name;
                    if (!mdl0Name)
                        continue;
                    spawnSimpleObject(resourceName, mdl0Name);
                    return true;
                } catch {
                }
            }
            return false;
        };

        const obj = renderer.commonCache.objFlow.objects[gobj.objectId];
        if (obj === undefined)
            return;

        const objName = obj.name;
        // ObjItembox constructors consume m_random2, also used to choose lift models.
        const boxCount = objName === 'itembox' || objName === 'sin_itembox' || objName === 'f_itembox' ? 1 :
            objName === 'w_itembox' || objName === 'w_itemboxline' ? Math.max(1, Math.min(64, s16(gobj.objectArg6) || 5)) :
            objName === 'Hwanwan' ? Math.min(64, gobj.objectArg1 & 255) : 0;
        for (let i = 0; i < boxCount; i++)
            renderer.setupRandom.integer(180);
        const placedEffect = renderer.objectEffects.register(gobj.editorIndex, objName, gobjSettings(gobj),
            path => arc.findFileData(path) ?? renderer.commonCache.findFileData(path));
        if (placedEffect && !arc.findFileData(`./${objName}.brres`)) {
            spawnCompositeObject([]);
            return;
        }

        function animFrame(frame: number): AnimationController { const a = new AnimationController(); a.setTimeInFrames(frame); return a; }
        const clampIndex = (value: number, count: number): number => Math.max(0, Math.min(count - 1, value));

        if (objName === `Psea`) {
            const b1 = spawnSimpleObject(`Psea`, `Psea1sand`);
            const b2 = spawnSimpleObject(`Psea`, `Psea2dark`);
            const b3 = spawnSimpleObject(`Psea`, `Psea3nami`);
            const b4 = spawnSimpleObject(`Psea`, `Psea4tex`);
            const b5 = spawnSimpleObject(`Psea`, `Psea5spc`);
        } else if (objName === `lensFX`) {
            // Lens flare effect -- runtime determined, not a BRRES.
        } else if (objName === `sound_Mii`) {
            // sound generator
        } else if (objName === `skyship`) {
            spawnFloating(`skyship`);
        } else if (objName === `itembox`) {
            spawnItembox();
        } else if (objName === 'woodbox') {
            renderer.baseObjects.push(new RouteCritterRenderer(gobj, [createModelInstance('woodbox')], getRRES('woodbox'), g =>
                new WoodboxController(gobjPosition(g), gobjBasis(g), g.objectArg3 !== 0, obj.collisionRadius * g.scaleX)));
        } else if (objName === `sun`) {
            // TODO(jstpierre): Sun doesn't show up? Need to figure out what this is...
            spawnSimpleObject(`sun`);
        } else if (objName === `KmoonZ`) {
            spawnSimpleObject(`KmoonZ`);
        } else if (objName === 'sunDS' || objName === 'boble' || objName === 'moray' || objName === 'cruiserR' || objName === 'heyho') {
            const rail = getRail();
            const name = objName === 'cruiserR' ? 'cruiser' : objName;
            if (!rail) {
                spawnSimpleObject(name);
                return;
            }
            const rres = getRRES(name);
            const instance = createModelInstance(name);
            const floor = objName === 'heyho' ? renderer.routeFloor(arc) : null;
            if (objName === 'heyho')
                instance.bindPAT0(animFrame(gobj.objectArg1), getRresPat0(rres, 'body_color'));
            const index = objName === 'cruiserR' ? allGobjs.filter(g => g.objectId === gobj.objectId && g.editorIndex < gobj.editorIndex).length : 0;
            renderer.baseObjects.push(new RouteCritterRenderer(gobj, [instance], rres, g => {
                if (objName === 'sunDS')
                    return new SunController(rail, gobjSettings(g), gobjPosition(g), gobjBasis(g));
                if (objName === 'heyho')
                    return new SkierController(rail, gobjSettings(g), floor, getRresChr0(rres, 'jump_ed')?.duration ?? 0);
                if (objName === 'cruiserR')
                    return new CruiserController(rail, g.objectArg0, index);
                return new SwimController(rail, g.objectArg0, gobjBasis(g)[1], objName === 'moray');
            }));
        } else if (objName === `coin`) {
            const b = spawnSimpleObject(`coin`);
            b.modelMatrix[13] += 15;
            // pull it out the ground, doesn't spin still
        } else if (objName === `MashBalloonGC`) {
            spawnFloating(`MashBalloonGC`);
        } else if (objName === `WLwallGC`) {
            spawnSimpleObject(`WLwallGC`);
        } else if (objName === `CarA1` || objName === `CarA2` || objName === `CarA3`) {
            const rail = getRail();
            if (rail !== null) {
                const rres = getRRES(objName);
                // The -shadow model is a shadow volume; drawn as a mesh it covers the car in a grey slab.
                const instances = [createModelInstance(objName)];
                renderer.baseObjects.push(new CoconutMallCarRenderer(gobj, rail, instances, getRresSrt0(rres, objName)));
            } else {
                spawnSimpleObject(objName);
            }
        } else if (objName === 'basabasa' || objName === 'bird' || objName === 'seagull' || objName === 'cow' || objName === 'heyho2') {
            const rail = getRail();
            if (!rail) {
                spawnSimpleObject(objName);
                return;
            }
            const rres = getRRES(objName);
            const floor = renderer.routeFloor(arc);
            // Riders use the second race stream during construction (0x80829764).
            spawnGroup(objName, (g, random) => {
                if (objName === 'cow')
                    return new HerdController(rail, gobjSettings(g), gobjPosition(g), random, floor);
                if (objName === 'heyho2')
                    return new LiftController(rail, random);
                if (objName === 'basabasa')
                    return new BatController(rail, gobjSettings(g), random);
                return new FlockController(rail, gobjSettings(g), random, getRresChr0(rres, 'flying')?.duration ?? 0, floor);
            });
        } else if (objName === 'HeyhoBallGBA') {
            renderer.baseObjects.push(new HeyhoBallRenderer(gobj, createModelInstance(objName), createModelInstance('bombCore'), getRRES(objName), getRRES('bombCore')));
        } else if (objName === 'HeyhoShipGBA') {
            spawnRouteCruiser(objName, rail => g => {
                const targets = renderer.baseObjects.filter((obj): obj is HeyhoBallRenderer =>
                    obj instanceof HeyhoBallRenderer && !!(obj.gobj.presenceFlags & 1));
                const inputs = targets.map(({ gobj }) => ({ pointIdx: gobj.objectArg0, airtime: s16(gobj.objectArg1), pos: gobjPosition(gobj) }));
                const ship = new HeyhoShipController(rail, gobjSettings(g), inputs);
                if (g.presenceFlags & 1) {
                    for (let i = 0; i < targets.length; i++) {
                        const shot = ship.balls.get(inputs[i].pointIdx);
                        targets[i].ball = shot?.input === inputs[i] ? shot : undefined;
                    }
                }
                return ship;
            });
        } else if (objName === `car_body`) {
            spawnHighwayCar('car', `K_car_body`);
        } else if (objName === `kart_truck`) {
            spawnHighwayCar('truck', `K_truck`);
        } else if (objName === `penguin_s` || objName === `penguin_m` || objName === `penguin_l`) {
            const rail = getRail();
            if (rail !== null) {
                const rres = getRRES(objName);
                const clipFrames = Object.fromEntries(rres.chr0.map((chr0) => [chr0.name, chr0.duration]));
                const sliding = objName === `penguin_s`;
                renderer.baseObjects.push(new RouteCritterRenderer(gobj, [createModelInstance(objName)], rres, (g) => new PenguinController(rail, { settings: gobjSettings(g), sliding, clipFrames })));
            } else {
                spawnSimpleObject(objName);
            }
        } else if (objName === `castleballoon1`) {
            spawnFloating(`castleballoon1`);
        } else if (objName === `dossunc`) {
            const rres = getRRES(`dossun`);
            const rail = getRail();
            const pair = rail !== null && gobj.objectArg1 === 2;
            const instances = pair ? [createModelInstance(`dossun`), createModelInstance(`dossun`)] : [createModelInstance(`dossun`)];
            renderer.baseObjects.push(new ThwompRenderer(gobj, instances, rres, rail, renderer.routeFloor(arc)));
        } else if (objName === `K_bomb_car` || objName === `K_bomb_car1`) {
            spawnHighwayCar('bomb', objName);
        } else if (objName === 'hanachan' || objName === 'TruckWagon') {
            const rail = getRail();
            const rres = getRRES(objName);
            const floor = renderer.routeFloor(arc);
            if (rail === null) {
                spawnSimpleObject(objName);
            } else if (objName === 'hanachan') {
                const waitFrames = getRresChr0(rres, 'head_wait2')?.duration ?? 0;
                spawnGroup(objName, g => new WigglerController(rail, g.objectArg0, floor, waitFrames));
            } else {
                const lod = gobj.objectArg3 !== 0;
                const model = lod && hasModel(rres, 'TruckWagon_LOD') ? 'TruckWagon_LOD' : objName;
                spawnGroup(objName, g => new MineCartController(rail, gobjSettings(g), floor), model);
            }
        } else if (objName === `crab`) {
            const rail = getRail();
            if (rail !== null) {
                const rres = getRRES(`crab`);
                renderer.baseObjects.push(new RouteCritterRenderer(gobj, [createModelInstance(`crab`)], rres, (g) => new CrabController(rail, { settings: gobjSettings(g) })));
            } else {
                spawnSimpleObject(`crab`);
            }
        } else if (objName === 'Hwanwan' || objName === 'Twanwan') {
            const rail = getRail();
            const floor = renderer.routeFloor(arc);
            if (!rail)
                spawnSimpleObject(objName === 'Hwanwan' ? 'wanwan' : objName);
            else if (objName === 'Hwanwan')
                spawnGroup('wanwan', g => new HoppingChompController(rail, gobjSettings(g), gobjPosition(g), floor));
            else
                renderer.baseObjects.push(new RouteCritterRenderer(gobj, [createModelInstance(objName)], getRRES(objName),
                    g => new RollingChompController(rail, gobjSettings(g), gobjPosition(g), gobjBasis(g), g.scaleX, floor)));
        } else if (objName === `dokan_sfc`) {
            spawnSimpleObject(`dokan_sfc`);
        } else if (objName === `castletree1`) {
            spawnSimpleObject(`castletree1`);
        } else if (objName === `castletree1c`) {
            spawnSimpleObject(`castletree1`);
        } else if (objName === `castletree2`) {
            spawnSimpleObject(`castletree2`);
        } else if (objName === `castleflower1`) {
            spawnSimpleObject(`castleflower1`);
        } else if (objName === `mariotreeGC`) {
            spawnSimpleObject(`mariotreeGC`);
        } else if (objName === `mariotreeGCc`) {
            spawnSimpleObject(`mariotreeGC`);
        } else if (objName === `donkytree1GC`) {
            spawnSimpleObject(`donkytree1GC`);
        } else if (objName === `donkytree2GC`) {
            spawnSimpleObject(`donkytree2GC`);
        } else if (objName === `peachtreeGC`) {
            spawnSimpleObject(`peachtreeGC`);
        } else if (objName === `peachtreeGCc`) {
            spawnSimpleObject(`peachtreeGC`);
        } else if (objName === `obakeblockSFCc`) {
            spawnSimpleObject(`obakeblockSFC`);
        } else if (objName === `WLarrowGC`) {
            spawnSimpleObject(`WLarrowGC`);
        } else if (objName === `WLscreenGC`) {
            spawnSimpleObject(`WLscreenGC`);
        } else if (objName === `WLdokanGC`) {
            spawnSimpleObject(`WLdokanGC`);
        } else if (objName === `MarioGo64c`) {
            spawnSimpleObject(`MarioGo64`);
        } else if (objName === `PeachHunsuiGC`) {
            spawnSimpleObject(`PeachHunsuiGC`);
        } else if (objName === `kinokoT1`) {
            spawnSimpleObject(`kinokoT1`);
        } else if (objName === `pylon01`) {
            const model = createModelInstance('pylon01');
            const rres = getRRES(`pylon01`);
            model.bindCLR0(animFrame(gobj.objectArg0), assertExists(rres.clr0.find((clr0) => clr0.name === `pylon01`)));
            renderer.baseObjects.push(new PylonRenderer(gobj, [model]));
        } else if (objName === `PalmTree`) {
            spawnSimpleObject(`PalmTree`);
        } else if (objName === `parasol`) {
            spawnSimpleObject(`parasol`);
        } else if (objName === `cruiser`) {
            spawnSimpleObject(`cruiser`);
        } else if (objName === `K_sticklift00`) {
            spawnSimpleObject(`K_sticklift00`);
        } else if (objName === `HeyhoTreeGBAc`) {
            spawnSimpleObject(`HeyhoTreeGBA`);
        } else if (objName === `truckChimSmk`) {
            spawnSimpleObject(`truckChimSmk`);
        } else if (objName === `MiiObj01`) {
            // Don't spawn the MiiObj's as they have placeholder textures for faces that don't look good.
            // spawnObject(`MiiObj01`);
        } else if (objName === `MiiObj02`) {
            // spawnObject(`MiiObj02`);
        } else if (objName === `MiiObj03`) {
            // spawnObject(`MiiObj03`);
        } else if (objName === `gardentreeDS`) {
            spawnSimpleObject(`gardentreeDS`);
        } else if (objName === `gardentreeDSc`) {
            spawnSimpleObject(`gardentreeDS`);
        } else if (objName === `FlagA1`) {
            spawnSimpleObject(`FlagA1`);
        } else if (objName === `FlagA2`) {
            spawnSimpleObject(`FlagA2`);
        } else if (objName === `FlagB1`) {
            spawnSimpleObject(`FlagB1`);
        } else if (objName === `FlagB2`) {
            spawnSimpleObject(`FlagB2`);
        } else if (objName === `FlagA3`) {
            spawnSimpleObject(`FlagA3`);
        } else if (objName === `DKtreeA64`) {
            spawnSimpleObject(`DKtreeA64`);
        } else if (objName === `DKtreeA64c`) {
            spawnSimpleObject(`DKtreeA64`);
        } else if (objName === `DKtreeB64`) {
            spawnSimpleObject(`DKtreeB64`);
        } else if (objName === `DKtreeB64c`) {
            spawnSimpleObject(`DKtreeB64`);
        } else if (objName === `TownTreeDSc`) {
            spawnSimpleObject(`TownTreeDS`);
        } else if (objName === `Piston`) {
            spawnSimpleObject(`Piston`);
        } else if (objName === `oilSFC`) {
            spawnSimpleObject(`oilSFC`);
        } else if (objName === `mii_balloon`) {
            spawnSimpleObject(`mii_balloon`);
        } else if (objName === `windmill`) {
            spawnSimpleObject(`windmill`);
        } else if (objName === `dossun`) {
            renderer.baseObjects.push(new ThwompRenderer(gobj, [createModelInstance('dossun')], getRRES('dossun'), null, null));
        } else if (objName === `TownTreeDS`) {
            spawnSimpleObject(`TownTreeDS`);
        } else if (objName === `Ksticketc`) {
            spawnSimpleObject(`Ksticketc`);
        } else if (objName === `monte_a`) {
            renderer.baseObjects.push(new RouteCritterRenderer(gobj, [createModelInstance(objName)], getRRES(objName),
                g => new MonteController(gobjPosition(g), gobjBasis(g), gobjSettings(g))));
        } else if (objName === `MiiStatueM1`) {
            spawnSimpleObject(`MiiStatueM1`);
        } else if (objName === `ShMiiObj01`) {
            spawnSimpleObject(`ShMiiObj01`);
        } else if (objName === `ShMiiObj02`) {
            spawnSimpleObject(`ShMiiObj02`);
        } else if (objName === `ShMiiObj03`) {
            spawnSimpleObject(`ShMiiObj03`);
        } else if (objName === `miiposter`) {
            spawnSimpleObject(`miiposter`);
        } else if (objName === `dk_miiobj00`) {
            spawnSimpleObject(`dk_miiobj00`);
        } else if (objName === `light_house`) {
            spawnSimpleObject(`light_house`);
        } else if (objName === `r_parasol`) {
            const rres = getRRES(objName);
            const model = spawnSimpleObject(objName).modelInstance;
            const name = gobj.objectArg0 === 0 ? 'open' : 'close';
            const clip = getRresChr0(rres, name) ?? rres.shp0?.find(c => c.name === name);
            if (clip)
                model.bindRRESAnimations(animFrame(clip.duration), rres, name);
        } else if (objName === `obakeblock2SFCc`) {
            spawnSimpleObject(`obakeblockSFC`);
        } else if (objName === `obakeblock3SFCc`) {
            spawnSimpleObject(`obakeblockSFC`);
        } else if (objName === `koopaFigure`) {
            spawnSimpleObject(`koopaFigure`);
        } else if (objName === `pukupuku`) {
            spawnSimpleObject(`pukupuku`);
        } else if (objName === `karehayama`) {
            spawnSimpleObject(`karehayama`);
        } else if (objName === `EarthRing`) {
            spawnSimpleObject(`EarthRing`);
        } else if (objName === `SpaceSun`) {
            spawnSimpleObject(`SpaceSun`);
        } else if (objName === `StarRing`) {
            spawnSimpleObject(`StarRing`);
        } else if (objName === `M_obj_kanban`) {
            spawnSimpleObject(`M_obj_kanban`);
        } else if (objName === `M_obj_kanban_y`) {
            // Yellow tournament barrier. It is a separate GOBJ entry even though it shares
            // most of its geometry with the regular Mii-kanban barrier.
            spawnSimpleObject(`M_obj_kanban_y`);
        } else if (objName === `MiiStatueL1`) {
            spawnSimpleObject(`MiiStatueL1`);
        } else if (objName === `MiiStatueD1`) {
            spawnSimpleObject(`MiiStatueD1`);
        } else if (objName === `MiiSphinxY1`) {
            spawnSimpleObject(`MiiSphinxY1`);
        } else if (objName === `MiiSphinxY2`) {
            spawnSimpleObject(`MiiSphinxY2`);
        } else if (objName === `FlagA5`) {
            spawnSimpleObject(`FlagA5`);
        } else if (objName === `CarB`) {
            spawnSimpleObject(`CarB`);
        } else if (objName === `group_monte_a`) {
            spawnSimpleObject(`group_monte_a`);
        } else if (objName === `MiiStatueL2`) {
            spawnSimpleObject(`MiiStatueL2`);
        } else if (objName === `MiiStatueD2`) {
            spawnSimpleObject(`MiiStatueD2`);
        } else if (objName === `MiiStatueP1`) {
            spawnSimpleObject(`MiiStatueP1`);
        } else if (objName === `SentakuDS`) {
            spawnSimpleObject(`SentakuDS`);
        } else if (objName === `fks_screen_wii`) {
            spawnSimpleObject(`fks_screen_wii`);
        } else if (objName === `KoopaFigure64`) {
            spawnSimpleObject(`KoopaFigure64`);
        } else if (objName === `b_teresa`) {
            spawnSimpleObject(`b_teresa`);
        } else if (objName === `MiiKanban`) {
            spawnSimpleObject(`MiiKanban`);
        } else if (objName === `BGteresaSFC`) {
            const model = createModelInstance(objName);
            model.bindRRESAnimations(renderer.animationController, getRRES(objName), objName);
            renderer.baseObjects.push(new BackgroundBooRenderer(gobj, [model]));
        } else if (objName === `kuribo`) {
            const rres = getRRES(`kuribo`);
            const rail = getRail();
            if (rail !== null) {
                const walkFrames = getRresChr0(rres, 'walk_l')?.duration ?? 60;
                const floor = renderer.routeFloor(arc);
                renderer.baseObjects.push(new RouteCritterRenderer(gobj, [createModelInstance(`kuribo`)], rres, (g) => new KuriboController(rail, {
                    settings: gobjSettings(g),
                    position: gobjPosition(g),
                    forward: gobjBasis(g)[2],
                    walkFrames,
                    floor,
                })));
            } else {
                const b = spawnSimpleObject(`kuribo`);
                b.modelInstance.bindCHR0(renderer.animationController, assertExists(rres.chr0.find((chr0) => chr0.name === 'walk_l')));
            }
        } else if (objName === `sin_itembox`) {
            spawnItembox((rail) => (g) => new ItemboxSinController(rail, gobjSettings(g), gobjPosition(g), obj.collisionRadius));
        } else if (objName === `f_itembox`) {
            spawnItembox((rail) => (g) => new ItemboxFController(rail, gobjSettings(g), obj.collisionRadius));
        } else if (objName === `w_itembox` || objName === `w_woodbox`) {
            const rail = getRail();
            const kind = objName === 'w_itembox' ? 'itembox' : 'woodbox';
            if (rail !== null) {
                const count = Math.max(1, Math.min(64, s16(gobj.objectArg6) || 5));
                const instances = Array.from({ length: count }, () => createModelInstance(kind));
                renderer.baseObjects.push(new ConveyorItemboxRenderer(gobj, instances, rail, kind, obj.collisionRadius));
            } else if (kind === 'woodbox') {
                spawnSimpleObject(kind);
            } else {
                spawnItembox();
            }
        } else if (objName === `w_itemboxline`) {
            const rail = getRail();
            if (rail !== null) {
                const count = Math.max(1, Math.min(64, s16(gobj.objectArg6) || 5));
                const blockInstances = Array.from({ length: count }, () => createModelInstance(`Block`, `Block`));
                const itemInstances = Array.from({ length: count }, () => createModelInstance(`itembox`));
                const pressInstance = createModelInstance(`Press`, `Press`);
                renderer.baseObjects.push(new PressLineRenderer(gobj, blockInstances, itemInstances, pressInstance, getRRES(`Press`), rail, renderer.routeFloor(arc)));
            } else {
                spawnSimpleObject(`Block`, `Block`);
            }
        } else if (objName === 'choropu' || objName === 'choropu2') {
            const rail = objName === 'choropu' ? getRail() : null;
            const rres = getMoleAnimations(getRRES('choropu'));
            if (objName === 'choropu' && !rail)
                spawnSimpleObject('choropu');
            else
                renderer.baseObjects.push(new RouteCritterRenderer(gobj, [createModelInstance('choropu')], rres, g =>
                    new MoleController(rail, gobjSettings(g), gobjPosition(g), gobjBasis({ ...g, rotationY: rail ? 0 : g.rotationY, rotationZ: 0 }), obj.collisionRadius * g.scaleX)));
        } else if (objName === `pakkun_f`) {
            renderer.baseObjects.push(new PakkunRenderer(gobj, createModelInstance(objName), getRRES(objName), obj.collisionRadius));
        } else if (objName === 'WLfirebarGC' || objName === 'WLfireringGC' || objName === 'koopaFirebar') {
            const ring = objName === 'WLfireringGC';
            const models = ring ? [] : [createModelInstance(objName)];
            const count = fireballCount(ring, gobjSettings(gobj));
            for (let i = 0; i < count; i++)
                models.push(createModelInstance('WLfirebarGC', 'fireBPlane'));
            renderer.baseObjects.push(new RotorRenderer(gobj, models));
        } else if (objName === `wanwan`) {
            const floor = renderer.routeFloor(arc);
            spawnGroup('wanwan', (g, random) => new ChompController(gobjSettings(g), gobjPosition(g), gobjBasis(g), random, floor));
        } else if (objName === `poihana`) {
            const rres = getRRES('poihana');
            const model = createModelInstance('poihana');
            const color = getRresPat0(rres, 'body_color');
            if (color)
                model.bindPAT0(animFrame(gobj.objectArg0), color);
            const floor = renderer.routeFloor(arc);
            renderer.baseObjects.push(new RouteCritterRenderer(gobj, [model], rres, (g, random) =>
                new CataquackController(gobjPosition(g), s16(g.objectArg1) > 0 ? s16(g.objectArg1) : 4000, obj.collisionRadius * g.scaleX, random, floor)));
        } else if (objName === 'DKrockGC' || objName === 'koopaBall' || objName === 'VolcanoBall1') {
            const rail = getRail();
            if (!rail) {
                spawnSimpleObject(objName);
            } else if (objName === 'VolcanoBall1') {
                spawnGroup(objName, g => new VolcanoController(rail, gobjSettings(g)));
            } else {
                const floor = renderer.routeFloor(arc);
                const frames = objName === 'koopaBall' ? getRresChr0(getRRES('bombCore'), 'bombCore')?.duration ?? 0 : undefined;
                spawnGroup(objName, g => new RollingController(rail, gobjSettings(g), gobjPosition(g), g.scaleX, floor, frames, obj.collisionRadius));
            }
        } else if (objName === `sanbo`) {
            const rail = getRail();
            if (rail !== null) {
                const floor = renderer.routeFloor(arc);
                renderer.baseObjects.push(new RouteCritterRenderer(gobj, [createModelInstance(`sanbo`)], getRRES(`sanbo`), (g) => new SanboController(rail, {
                    settings: gobjSettings(g),
                    position: gobjPosition(g),
                    forward: gobjBasis(g)[2],
                    radius: obj.collisionRadius * g.scaleX,
                    height: obj.collisionHeight * g.scaleY,
                    floor,
                })));
            } else {
                spawnSimpleObject(`sanbo`);
            }
        } else if (objName === `Press`) {
            renderer.baseObjects.push(new PressRenderer(gobj, createModelInstance('Press'), getRRES('Press'), renderer.routeFloor(arc)));
        } else if (objName === `pakkun_dokan`) {
            spawnSimpleObject(`pakkun_dokan`);
        //} else if (objName === `begoman_spike`) {
        //    spawnSimpleObject(`begoman_spike`);
        } else if (objName === 'FireSnake' || objName === 'FireSnake_v') {
            const models = Array.from({ length: 3 }, () => createModelInstance('FireSnake'));
            if (hasModel(getRRES('FireSnake'), 'FireSnake_eye'))
                models.push(createModelInstance('FireSnake', 'FireSnake_eye'));
            const sun = objName === 'FireSnake' && allGobjs.find(g => g.objectId === 0x72);
            const rail = sun && railFromRoute(routes[sun.routeId]);
            const launcher = sun && rail ? () => new SunController(rail, gobjSettings(sun), gobjPosition(sun), gobjBasis(sun)) : undefined;
            renderer.baseObjects.push(new FireSnakeRenderer(gobj, models, renderer.routeFloor(arc), launcher));
        } else if (objName === `Epropeller`) {
            spawnSimpleObject(`Epropeller`);
        } else if (objName === `puchi_pakkun`) {
            spawnSimpleObject(`puchi_pakkun`);
        } else if (objName === 'kinoko_ud' || objName === 'kinoko_bend') {
            const prefix = gobj.objectArg0 === 1 ? 'kinoko_d_' : 'kinoko_';
            renderer.baseObjects.push(new MushroomRenderer(gobj, [
                createModelInstance('kinoko', prefix + 'kuki'),
                createModelInstance('kinoko', prefix + 'r'),
            ]));
        } else if (objName === `VolcanoRock1`) {
            spawnSimpleObject(`VolcanoRock1`);
        } else if (objName === `bulldozer_left`) {
            spawnSimpleObject(`bulldozer_left`);
        } else if (objName === `bulldozer_right`) {
            spawnSimpleObject(`bulldozer_right`);
        } else if (objName === `kinoko_nm`) {
            if (gobj.objectArg0 === 0) {
                spawnSimpleObject(`kinoko`, `kinoko_kuki`);
                spawnSimpleObject(`kinoko`, `kinoko_g`);
            } else if (gobj.objectArg0 === 1) {
                spawnSimpleObject(`kinoko`, `kinoko_d_kuki`);
                spawnSimpleObject(`kinoko`, `kinoko_d_g`);
            } else {
                throw "whoops";
            }
        } else if (objName === `Crane`) {
            spawnSimpleObject(`Crane`);
        } else if (objName === `VolcanoPiece`) {
            spawnSimpleObject(`VolcanoPiece1`, `VolcanoPiece${gobj.objectArg0}`);
        } else if (objName === `FlamePole`) {
            spawnSimpleObject(`FlamePole`);
        } else if (objName === `TwistedWay`) {
            spawnSimpleObject(`TwistedWay`);
        } else if (objName === `TownBridgeDSc`) {
            spawnSimpleObject(`TownBridgeDS`);
        } else if (objName === `DKship64`) {
            spawnRouteCruiser(`DKship64`, (rail) => (g) => new Ship64Controller(rail, gobjSettings(g)));
        } else if (objName === `DKturibashiGCc`) {
            spawnSimpleObject(`DKturibashiGC`);
        } else if (objName === `aurora`) {
            const aurora = new Aurora(createModelInstance(`aurora`), gobj, renderer.animationController);
            renderer.baseObjects.push(aurora);
        } else if (objName === `venice_saku`) {
            spawnSimpleObject(`venice_saku`);
        } else if (objName === `casino_roulette`) {
            spawnSimpleObject(`casino_roulette`);
        } else if (objName === `dc_sandcone`) {
            spawnSimpleObject(`dc_sandcone`);
        } else if (objName === `venice_hasi `) {
            spawnSimpleObject(`venice_hasi`);
        } else if (objName === `bblock`) {
            spawnSimpleObject(`bblock1`);
        } else if (objName === `ami`) {
            spawnSimpleObject(`ami`);
        } else if (objName === `RM_ring1`) {
            const ringNames = ['RM_ring1', 'RM_ring2', 'RM_ring3'];
            const ringName = ringNames[clampIndex(gobj.objectArg0 - 1, ringNames.length)];
            const instance = createModelInstance('RM_ring1', ringName);
            const rres = getRRES(`RM_ring1`);
            instance.bindRRESAnimations(renderer.animationController, rres, ringName);
            renderer.baseObjects.push(new RingRenderer(gobj, instance, rres, ringName));
        //} else if (objName === `FlamePole_v`) {
        //    spawnObject(`FlamePole_v`);
        } else if (objName === `InsekiA`) {
            spawnSimpleObject(`InsekiA`);
        } else if (objName === `InsekiB`) {
            spawnSimpleObject(`InsekiB`);
        //} else if (objName === `FlamePole_v_big`) {
        //    spawnObject(`FlamePole_v_big`);
        } else if (objName === `Mdush`) {
            spawnSimpleObject(`Mdush`);
        } else if (objName === `DonkyCannonGC`) {
            spawnSimpleObject(`DonkyCannonGC`);
        } else if (objName === `BeltEasy`) {
            spawnSimpleObject(`BeltEasy`);
        } else if (objName === `BeltCrossing`) {
            spawnSimpleObject(`BeltCrossing`);
        } else if (objName === `BeltCurveA`) {
            spawnSimpleObject(`BeltCurveA`);
        } else if (objName === `escalator`) {
            spawnSimpleObject(`escalator`);
        } else if (objName === `DonkyCannon_wii`) {
            spawnSimpleObject(`DonkyCannon_wii`);
        } else if (objName === `escalator_group`) {
            const left = spawnSimpleObject(`escalator`);
            mat4.translate(left.modelMatrix, left.modelMatrix, [-1450, 250, -600]);
            const right = spawnSimpleObject(`escalator`);
            mat4.translate(right.modelMatrix, right.modelMatrix, [1450, 250, -600]);
        } else if (objName === `tree_cannon`) {
            spawnSimpleObject(`tree_cannon`);
        } else if (objName === `group_enemy_b`) {
            spawnSimpleObject(`group_enemy_b`);
        } else if (objName === `group_enemy_c`) {
            spawnSimpleObject(`group_enemy_c`);
        } else if (objName === `truckChimSmkW`) {
            spawnSimpleObject(`truckChimSmkW`);
        } else if (objName === `dkmonitor`) {
            spawnSimpleObject(`dkmonitor`);
        } else if (objName === `group_enemy_a`) {
            spawnSimpleObject(`group_enemy_a`);
        } else if (objName === `FlagB3`) {
            spawnSimpleObject(`FlagB3`);
        } else if (objName === `spot`) {
            spawnSimpleObject(`spot`);
        } else if (objName === `FlagB4`) {
            spawnSimpleObject(`FlagB4`);
        } else if (objName === `group_enemy_e`) {
            spawnSimpleObject(`group_enemy_e`);
        } else if (objName === `group_monte_L`) {
            spawnSimpleObject(`group_monte_a`);
        } else if (objName === `group_enemy_f`) {
            spawnSimpleObject(`group_enemy_f`);
        } else if (objName === `ridgemii00`) {
            spawnSimpleObject(`ridgemii00`);
        } else if (objName === `MiiSignNoko`) {
            const b = spawnSimpleObject(`MiiSignNoko`);
            const rres = getRRES(`MiiSignNoko`);
            b.modelInstance.bindPAT0(animFrame(0), rres.pat0[0]);
        } else if (objName === `UtsuboDokan`) {
            spawnSimpleObject(`UtsuboDokan`);
        } else if (objName === `Spot64`) {
            spawnSimpleObject(`Spot64`);
        } else if (objName === `MiiStatueM2`) {
            spawnSimpleObject(`MiiStatueM2`);
        } else if (objName === `RhMiiKanban`) {
            spawnSimpleObject(`RhMiiKanban`);
        } else if (objName === `MiiStatueL3`) {
            spawnSimpleObject(`MiiStatueL3`);
        } else if (objName === `MiiSignWario`) {
            const b = spawnSimpleObject(`MiiSignWario`);
            const rres = getRRES(`MiiSignWario`);
            b.modelInstance.bindPAT0(animFrame(0), rres.pat0[0]);
        } else if (objName === `MiiStatueBL1`) {
            spawnSimpleObject(`MiiStatueBL1`);
        } else if (objName === `MiiStatueBD1`) {
            spawnSimpleObject(`MiiStatueBD1`);
        } else if (objName === `Crescent64`) {
            spawnSimpleObject(`Crescent64`);
        } else if (objName === `MiiSighKino`) {
            const b = spawnSimpleObject(`MiiSighKino`);
            const rres = getRRES(`MiiSighKino`);
            b.modelInstance.bindPAT0(animFrame(0), rres.pat0[0]);
        } else if (objName === `MiiObjD01`) {
            spawnSimpleObject(`MiiObjD01`);
        } else if (objName === `MiiObjD02`) {
            spawnSimpleObject(`MiiObjD02`);
        } else if (objName === `MiiObjD03`) {
            spawnSimpleObject(`MiiObjD03`);
        } else if (objName === `mare_a`) {
            spawnSimpleObject(`mare_a`);
        } else if (objName === `mare_b`) {
            spawnSimpleObject(`mare_b`);
        } else {
            if (!spawnGenericObject())
                console.warn(`Unimplemented object ${hexzero(gobj.objectId, 4)}`);
        }
    }

    public static async createSceneFromU8Archive(context: SceneContext, arc: U8.U8Archive): Promise<MarioKartWiiRenderer> {
        const build = new SceneBuildReporter(context.onProgress);
        build.report('scene-common', 'Loading the shared game objects', 0.02);
        const commonCache = await context.dataShare.ensureObject(`MarioKartWii/CommonCache`, async () => {
            const buffer = await context.dataFetcher.fetchData(`MarioKartWii/Race/Common.szs`);
            build.report('scene-common', 'Loading the shared game objects', 0.04, 'Unpacking Common.szs');
            await build.yieldNow();
            const commonArc = await loadSZS(buffer);
            const extraArcs: U8.U8Archive[] = [];
            try {
                const extractedAssetBuffer = await context.dataFetcher.fetchData(`MarioKartWii/Race/Course/ExtractedAssets.u8`);
                build.report('scene-common', 'Loading the shared game objects', 0.07, 'Reading the extracted assets');
                await build.yieldNow();
                extraArcs.push(U8.parse(extractedAssetBuffer));
            } catch {
            }
            try {
                const previewDummyBuffer = await context.dataFetcher.fetchData(`MarioKartWii/Race/PreviewDummies.u8`);
                await build.yieldNow();
                extraArcs.push(U8.parse(previewDummyBuffer));
            } catch {
            }
            return new CommonCache(commonArc, extraArcs);
        });

        const device = context.device;
        // Not "reading the track layout" -- the worker already said that. This is the object list.
        build.report('scene-course', 'Reading the objects to place', 0.1);
        await build.yieldNow();
        const kmp = parseKMP(assertExists(arc.findFileData(`./course.kmp`)));
        const renderer = new MarioKartWiiRenderer(context, commonCache, arc, arc.findFileData(`./posteffect/posteffect.blight`) === null);
        const modelCache = renderer.modelCache, cache = renderer.renderHelper.renderCache;

        // The course model is the single heaviest step: one BRRES parse plus every track texture
        // uploaded to the GPU. Announce it before it starts and give the page a frame to draw
        // that, so the overlay is not frozen on the previous label for a second and a half.
        build.report('scene-course', 'Building the track model', 0.14);
        await build.yieldNow();
        const addBackground = (path: string, model: string) => {
            const data = arc.findFileData(path);
            if (!data) return;
            const rres = modelCache.ensureRRES(device, renderer, path, data);
            const instance = new CourseBGRenderer(this.createModelInstanceFromRRES(renderer, rres, model, path), path);
            instance.modelInstance.setSortKeyLayer(GfxRendererLayer.OPAQUE);
            renderer.baseObjects.push(instance);
            mat4.copy(instance.modelMatrix, posMtx);
        };
        addBackground('./course_model.brres', 'course');

        build.report('scene-sky', 'Building the sky', 0.3);
        await build.yieldNow();
        addBackground('./vrcorn_model.brres', 'vrcorn');

        build.report('scene-objects', 'Placing objects', 0.4, kmp.gobj.length > 0 ? `Object 1 of ${kmp.gobj.length}` : undefined);
        await build.yieldNow();
        for (let i = 0; i < kmp.gobj.length; i++) {
            try {
                this.spawnObjectFromKMP(device, renderer, arc, kmp.gobj[i], kmp.poti, kmp.gobj);
            } catch (error) {
                console.warn(`Failed to spawn scene object ${hexzero(kmp.gobj[i].objectId, 4)}`, error);
            }
            // The first object of a kind parses a whole BRRES and uploads its textures; the rest
            // are cheap. Yielding on a time budget keeps the stall near one frame either way.
            if (build.yieldDue()) {
                build.report('scene-objects', 'Placing objects', 0.4 + (0.5 * (i + 1)) / kmp.gobj.length, `Object ${i + 1} of ${kmp.gobj.length}`);
                await build.yieldNow();
            }
        }

        build.report('scene-effects', 'Applying the lighting and effects', 0.92);
        await build.yieldNow();
        const blightData = arc.findFileData(`./posteffect/posteffect.blight`);
        if (blightData !== null) {
            const blightRes = parseBLIGHT(blightData);
            const eggLightManager = new EggLightManager(blightRes);
            renderer.eggLightManager = eggLightManager;
        }

        const bfgData = arc.findFileData(`./posteffect/posteffect.bfg`);
        if (bfgData !== null)
            renderer.setFogTable(parseBFG(bfgData));

        const bblmData = arc.findFileData(`./posteffect/posteffect.bblm`);
        if (bblmData !== null) {
            const bblmRes = parseBBLM(bblmData);
            const eggBloom = new EggDrawPathBloom(device, cache, bblmRes);
            renderer.eggBloom = eggBloom;
        }

        const bdofData = arc.findFileData(`./posteffect/posteffect.bdof`);
        if (bdofData !== null) {
            const bdofRes = parseBDOF(bdofData);
            const eggDOF = new EggDrawPathDOF(device, cache, bdofRes);
            renderer.eggDOF = eggDOF;
            renderer.setEditorDOFMode('off');

            const warpTex = arc.findFileData(`./posteffect/posteffect.bti`);
            if (warpTex !== null) {
                const warpTexBTIData = new BTIData(device, cache, BTI.parse(warpTex, `posteffect.bti`).texture);
                context.destroyablePool.push(warpTexBTIData);
                warpTexBTIData.fillTextureMapping(eggDOF.getIndTextureMapping());
            }
        }

        build.report('scene-finishing', 'Finishing the track', 1);
        return renderer;
    }

    public async createScene(device: GfxDevice, context: SceneContext): Promise<Viewer.SceneGfx> {
        const courseSZS = await context.dataFetcher.fetchData(`MarioKartWii/Race/Course/${this.id}.szs`);
        return MarioKartWiiSceneDesc.createSceneFromU8Archive(context, await loadSZS(courseSZS));
    }
}

export async function createMarioKartWiiSceneFromU8Archive(context: SceneContext, arc: U8.U8Archive) {
    return MarioKartWiiSceneDesc.createSceneFromU8Archive(context, arc);
}

const id = 'mkwii';
const name = 'Mario Kart Wii';
// Courses named and organized by Starschulz
const sceneDescs = [
    "Mushroom Cup",
    new MarioKartWiiSceneDesc('beginner_course', "Luigi Circuit"),
    new MarioKartWiiSceneDesc('farm_course', "Moo Moo Meadows"),
    new MarioKartWiiSceneDesc('kinoko_course', "Mushroom Gorge"),
    new MarioKartWiiSceneDesc('factory_course', "Toad's Factory"),
    "Flower Cup",
    new MarioKartWiiSceneDesc('castle_course', "Mario Circuit"),
    new MarioKartWiiSceneDesc('shopping_course', "Coconut Mall"),
    new MarioKartWiiSceneDesc('boardcross_course', "DK Summit"),
    new MarioKartWiiSceneDesc('truck_course', "Wario's Gold Mine"),
    "Star Cup",
    new MarioKartWiiSceneDesc('senior_course', "Daisy Circuit"),
    new MarioKartWiiSceneDesc('water_course', "Koopa Cape"),
    new MarioKartWiiSceneDesc('treehouse_course', "Maple Treeway"),
    new MarioKartWiiSceneDesc('volcano_course', "Grumble Volcano"),
    "Special Cup",
    new MarioKartWiiSceneDesc('desert_course', "Dry Dry Ruins"),
    new MarioKartWiiSceneDesc('ridgehighway_course', "Moonview Highway"),
    new MarioKartWiiSceneDesc('koopa_course', "Bowser's Castle"),
    new MarioKartWiiSceneDesc('rainbow_course', "Rainbow Road"),
    "Shell Cup",
    new MarioKartWiiSceneDesc('old_peach_gc', "GCN Peach Beach"),
    new MarioKartWiiSceneDesc('old_falls_ds', "DS Yoshi Falls"),
    new MarioKartWiiSceneDesc('old_obake_sfc', "SNES Ghost Valley 2"),
    new MarioKartWiiSceneDesc('old_mario_64', "N64 Mario Raceway"),
    "Banana Cup",
    new MarioKartWiiSceneDesc('old_sherbet_64', "N64 Sherbet Land"),
    new MarioKartWiiSceneDesc('old_heyho_gba', "GBA Shy Guy Beach"),
    new MarioKartWiiSceneDesc('old_town_ds', "DS Delfino Square"),
    new MarioKartWiiSceneDesc('old_waluigi_gc', "GCN Waluigi Stadium"),
    "Leaf Cup",
    new MarioKartWiiSceneDesc('old_desert_ds', "DS Desert Hills"),
    new MarioKartWiiSceneDesc('old_koopa_gba', "GBA Bowser Castle 3"),
    new MarioKartWiiSceneDesc('old_donkey_64', "N64 DK's Jungle Parkway"),
    new MarioKartWiiSceneDesc('old_mario_gc', "GCN Mario Circuit"),
    "Lightning Cup",
    new MarioKartWiiSceneDesc('old_mario_sfc', "SNES Mario Circuit 3"),
    new MarioKartWiiSceneDesc('old_garden_ds', "DS Peach Gardens"),
    new MarioKartWiiSceneDesc('old_donkey_gc', "GCN DK Mountain"),
    new MarioKartWiiSceneDesc('old_koopa_64', "N64 Bowser's Castle"),
    "Battle Courses",
    new MarioKartWiiSceneDesc('block_battle', "Block Plaza"),
    new MarioKartWiiSceneDesc('venice_battle', "Delfino Pier"),
    new MarioKartWiiSceneDesc('skate_battle', "Funky Stadium"),
    new MarioKartWiiSceneDesc('casino_battle', "Chain Chomp Wheel"),
    new MarioKartWiiSceneDesc('sand_battle', "Thwomp Desert"),
    new MarioKartWiiSceneDesc('old_battle4_sfc', "SNES Battle Course 4"),
    new MarioKartWiiSceneDesc('old_battle3_gba', "GBA Battle Course 3"),
    new MarioKartWiiSceneDesc('old_matenro_64', "N64 Skyscraper"),
    new MarioKartWiiSceneDesc('old_CookieLand_gc', "GCN Cookie Land"),
    new MarioKartWiiSceneDesc('old_House_ds', "DS Twilight House"),
    "Extra",
    new MarioKartWiiSceneDesc('ring_mission', "Galaxy Colosseum"),
    new MarioKartWiiSceneDesc('ending_demo', "Luigi Circuit (Credits)"),
];

export const sceneGroup: Viewer.SceneGroup = { id, name, sceneDescs };
