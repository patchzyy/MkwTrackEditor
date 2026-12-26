// The Model Studio's session: what is open, what is selected, and every edit made to it.
//
// Every edit (a material property, a look, a texture replacement, a graph edit, an animation
// edit) goes on one undo stack, in order. A history entry is a snapshot of everything an edit can
// touch: the document bytes, the decoded material documents and animations, the shader graphs
// and which of them drive their material. Only diagnostics are deferred. Finished edits are
// written before the next selection, export or undo can observe the document.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CompiledShader, GxArchiveMaterials, GxMaterialAnimDoc, GxMaterialDoc, GxMaterialRef } from '../../lib/gxMaterial';
import { buildPublicAssetUrl } from '../../lib/assetPaths';
import type { RgbaImage } from '../../lib/tex0Codec';
import type { ToastApi } from '../components/Toast';
import { autoLayout, countRawStages, type EditorShaderGraph } from '../material/graphModel';
import { applyLook, detectLook, detectLookFromStages, type MaterialContext, type MaterialEdit } from '../material/looks';
import { loadStoredGraph, loadStoredParameters, saveStoredGraph, saveStoredParameters, sessionGraphKey } from '../material/graphStore';
import { applyParameterRecords, parameterRecords } from '../material/parameters';
import { previewMaterialBytes } from '../material/viewportPreview';
import type { GraphEditOptions } from '../material/GraphEditor';
import type { ImportedTexture } from '../material/MaterialInspector';
import { animationWarning, prepareStudioEdit, shaderChanged } from './studioEdits';
import { carryArchiveMetadata } from '../../lib/archiveMetadata';
import { duplicateModelMaterial } from '../../lib/materialSlots';
import { instanceGraph, materialInstances, rememberInstances, resolveInstance, restoreInstances, writeInstances, type InstanceControls, type InstanceLink, type InstanceWrite } from '../material/instances';
import { compileMatches, compiledMaterialState, writeMaterialState, animDocEquals } from '../material/materialCommit';
import { loadMaterialLibrary, type GxMaterialLibrary } from '../material/materialLibrary';
import { materialRefKey } from '../material/materialOutlinerModel';
import type { SceneMeshEntry } from '../material/materialScene';
import { patchBrresTexture } from '../../lib/tex0Brres';
import { exportTextureAsPng, readImageFile } from '../visual/textureReplace';
import { advanceTransport, defaultStudioTransport, syncTransportFrame, type StudioTransport } from './animationTransport';
import {
  openStudioDocument,
  replaceStudioBrres,
  StudioOpenError,
  studioBrresLabel,
  type StudioDocument,
  type StudioOrigin,
} from './studioDocument';
import {
  activeStudioAnimations,
  findStudioMaterial,
  firstVisibleStudioMaterial,
  isHelperModelName,
  studioTimelineDuration,
  type StudioArchiveSummary,
} from './studioOutlinerModel';
import { findStudioMaterialMeshes, studioMeshKey, type StudioRendererScene } from './studioScene';
import type { StudioLaunchRequest } from './studioLaunch';
import { assignStudioMaterial, combineStudioRemaps, reverseRemap, type GeometryEdit, type StudioRemap } from './studioGeometry';
import { loadStudioRecents, rememberStudioFile, type StudioRecentRecord } from './studioRecent';
import { copyLookEdit, lookBadge } from './studioLooks';
import { describeStudioTextures, encodeStudioReplacement, mainTextureOf } from './studioTextures';

const COMPILE_DEBOUNCE_MS = 50;
const HISTORY_LIMIT = 100;

/** The bundled Funky Kong and Wario Bike model. */
export const DEMO_ARCHIVE_NAME = 'PreviewDummies.u8';
const DEMO_ARCHIVE_URL = 'data/MarioKartWii/Race/PreviewDummies.u8';

/** How the studio writes an edit back into a track the editor already has open. */
export interface StudioTrackBridge {
  origin: StudioOrigin;
  /** The archive bytes as the track holds them right now. */
  bytes: Uint8Array;
  /** Puts new bytes into the track document and the editor's undo history. */
  commit: (bytes: Uint8Array, status: string, remap?: StudioRemap) => void;
}

/** The viewport's one "Lit" menu. */
export type StudioViewMode = 'lit' | 'unlit' | 'vertexColors' | 'wireframe';

export interface StudioRenderSettings {
  viewMode: StudioViewMode;
  grid: boolean;
  /** The box around the selected and hovered part. */
  bounds: boolean;
  turntable: boolean;
}

export const defaultStudioRenderSettings: StudioRenderSettings = {
  viewMode: 'lit',
  grid: true,
  bounds: true,
  turntable: false,
};

/** Which material to select when a file opens: a track material by name, or the first one shown. */
export type StudioOpenFocus = NonNullable<StudioLaunchRequest['material']>;

export interface StudioTextureRef {
  archivePath: string;
  name: string;
}

interface StudioSnapshot {
  remap?: StudioRemap;
  meshKey: string | null;
  doc: StudioDocument;
  materials: Record<string, GxArchiveMaterials>;
  docs: Record<string, GxMaterialDoc>;
  anims: Record<string, GxMaterialAnimDoc | null>;
  graphs: Record<string, EditorShaderGraph>;
  editedGraphs: ReadonlySet<string>;
  originalNames: ReadonlyMap<string, string>;
  selectedTexture: StudioTextureRef | null;
  selectedRef: GxMaterialRef | null;
}

interface StudioHistoryEntry extends StudioSnapshot {
  label: string;
}

interface UpdateOptions {
  batchRemaps?: StudioRemap[];
  instance?: InstanceLink;
  transient?: boolean;
  status?: string;
  /** False when the caller records and publishes the batch as one step. */
  record?: boolean;
  /** The material to write; the selected one by default. */
  ref?: GxMaterialRef;
  graph?: EditorShaderGraph;
  newTextures?: ImportedTexture[];
  previousAnimations?: GxMaterialAnimDoc | null;
  reset?: boolean;
}

/** Archive notes that describe how an edit was stored, not anything the user has to act on. */
const QUIET_WARNINGS = [/no longer fits where it was/, /was given a copy of its own/, /It was already like that, so it was left alone/, /now draws in the (translucent|opaque) pass/];

function studioSrtTimebase(files: { kind: string; name: string; duration: number; loop: boolean; materials: string[] }[] | undefined, material?: string) {
  const clips = files?.filter(file => file.kind === 'srt0');
  const clip = clips?.find(file => material && file.materials.includes(material)) ?? clips?.[0];
  return clip && { file: clip.name, duration: clip.duration, loop: clip.loop };
}

export interface StudioSession {
  instance: InstanceControls | undefined;
  doc: StudioDocument | null;
  hasUnsavedChanges: boolean;
  markExported: (snapshot: StudioDocument) => void;
  loading: boolean;
  status: string;
  setStatus: (message: string) => void;
  library: GxMaterialLibrary | null;

  archives: StudioArchiveSummary[];
  materials: Record<string, GxArchiveMaterials>;

  selectedRef: GxMaterialRef | null;
  selectMaterial: (ref: GxMaterialRef | null) => void;
  selectedTexture: StudioTextureRef | null;
  selectTexture: (ref: StudioTextureRef | null) => void;
  materialDoc: GxMaterialDoc | null;
  /** The selected material's animations; null when it has none that could be read. */
  materialAnims: GxMaterialAnimDoc | null;
  srtTimebase?: { duration: number; loop: boolean; file: string };
  materialSummary: GxArchiveMaterials | null;
  selectedMeshes: SceneMeshEntry[];
  selectedMesh: SceneMeshEntry | null;
  selectMesh: (mesh: SceneMeshEntry) => void;
  isolated: boolean;
  setIsolated: (value: boolean) => void;
  assignMaterial: (mesh: SceneMeshEntry, ref: GxMaterialRef) => void;
  commitGeometry: (edit: GeometryEdit) => boolean;
  hoveredMesh: SceneMeshEntry | null;
  setHoveredMesh: (mesh: SceneMeshEntry | null) => void;
  updateMaterial: (next: GxMaterialDoc, options?: { transient?: boolean; status?: string }) => void;
  /** A compound edit from the Details panel (a look, a tint splice, an added scroll) as one undo step. */
  applyEdit: (edit: MaterialEdit) => boolean;
  /** Puts the selected material back the way it was when the file was opened, as one undo step. */
  resetMaterial: () => void;
  /** Gives these materials the selected material's look, as one undo step. */
  copyLookTo: (targets: readonly GxMaterialRef[]) => void;
  /** Bumped whenever texture pixels change, so thumbnails redraw. */
  textureRevision: number;
  /** Each material's look, by `materialRefKey`; filled in the background after a file opens. */
  lookBadges: Record<string, string>;
  /** Re-encodes an image into an existing texture, in place (or at `size`), as one undo step. */
  replaceTexture: (archivePath: string, textureName: string, image: File | RgbaImage, size?: { width: number; height: number }) => Promise<boolean>;
  /** The texture drawn on a material: what dropping an image on that part replaces. */
  replaceMaterialTexture: (ref: GxMaterialRef, file: File) => Promise<boolean>;
  exportTexturePng: (archivePath: string, textureName: string) => Promise<void>;
  /** Graph node whose output is temporarily shown on the model instead of the full material. */
  previewNodeId: string | null;
  setPreviewNodeId: (id: string | null) => void;

  graph: EditorShaderGraph | null;
  compiled: CompiledShader | null;
  graphDrivesMaterial: boolean;
  setGraph: (graph: EditorShaderGraph, options?: GraphEditOptions & { edited?: boolean }) => void;
  resetGraphFromStages: () => void;
  convertRawStages: () => void;
  rawStagesConvertible: boolean;
  applyPreset: (presetId: string) => void;
  runAutoLayout: () => void;

  transport: StudioTransport;
  setTransport: (next: StudioTransport) => void;
  timelineDuration: number;
  activeAnimations: Array<{ archivePath: string; kind: string; name: string; duration: number }>;
  toggleAnimation: (archivePath: string, kind: string, name: string, enabled: boolean) => void;
  /** Plays one skeletal clip from the start. */
  playClip: (archivePath: string, name: string) => void;

  renderSettings: StudioRenderSettings;
  setRenderSettings: (next: StudioRenderSettings) => void;
  wireframeSupported: boolean;
  setModelVisible: (archivePath: string, modelName: string, visible: boolean) => void;

  historyState: { undo: number; redo: number; undoLabel: string | null; redoLabel: string | null };
  undo: () => void;
  redo: () => void;

  recents: StudioRecentRecord[];
  openFile: (file: File) => Promise<void>;
  openBytes: (fileName: string, bytes: Uint8Array, origin?: StudioOrigin | null, remember?: boolean, focus?: StudioOpenFocus | null) => Promise<void>;
  openDemo: () => Promise<void>;

  attachScene: (scene: StudioRendererScene | null) => void;
  /** Changes when the animated pose changes. Diagnostics only (the browser probe reads it). */
  poseSignature: () => number | null;
  /** Bumped when the loaded set changed, so the viewport re-frames. */
  frameRequest: number;
}

function sceneFlags(mode: StudioViewMode): { textures: boolean; lighting: boolean; vertexColors: boolean; wireframe: boolean } {
  switch (mode) {
    case 'lit':
      return { textures: true, lighting: true, vertexColors: true, wireframe: false };
    case 'unlit':
      return { textures: true, lighting: false, vertexColors: true, wireframe: false };
    case 'vertexColors':
      return { textures: false, lighting: false, vertexColors: true, wireframe: false };
    case 'wireframe':
      return { textures: true, lighting: true, vertexColors: true, wireframe: true };
  }
}

export function useStudioSession({ toast, trackBridge }: { toast: ToastApi; trackBridge: StudioTrackBridge | null }): StudioSession {
  const [library, setLibrary] = useState<GxMaterialLibrary | null>(null);
  const [doc, setDoc] = useState<StudioDocument | null>(null);
  const [savedDoc, setSavedDoc] = useState<StudioDocument | null>(null);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('Ready.');
  const [materials, setMaterials] = useState<Record<string, GxArchiveMaterials>>({});
  const [sceneEpoch, setSceneEpoch] = useState(0);
  const [selectedRef, setSelectedRef] = useState<GxMaterialRef | null>(null);
  const [selectedTexture, setSelectedTexture] = useState<StudioTextureRef | null>(null);
  const [hoveredMesh, setHoveredMesh] = useState<SceneMeshEntry | null>(null);
  const [meshKey, setMeshKey] = useState<string | null>(null);
  const [isolated, setIsolated] = useState(false);
  const selectedMeshKey = useRef(meshKey);
  selectedMeshKey.current = meshKey;
  const [docs, setDocs] = useState<Record<string, GxMaterialDoc>>({});
  /** Each material's animations, decoded with its document; null when they could not be read. */
  const [anims, setAnims] = useState<Record<string, GxMaterialAnimDoc | null>>({});
  const [graphs, setGraphs] = useState<Record<string, EditorShaderGraph>>({});
  /** A compile is only trusted for the exact graph object it was made from. */
  const [compiledState, setCompiledState] = useState<{ graph: EditorShaderGraph; shader: CompiledShader } | null>(null);
  const [transport, setTransportState] = useState<StudioTransport>(defaultStudioTransport);
  const [renderSettings, setRenderSettingsState] = useState<StudioRenderSettings>(defaultStudioRenderSettings);
  const [frameRequest, setFrameRequest] = useState(0);
  const [recents, setRecents] = useState<StudioRecentRecord[]>([]);
  const [undoStack, setUndoStack] = useState<StudioHistoryEntry[]>([]);
  const [redoStack, setRedoStack] = useState<StudioHistoryEntry[]>([]);
  const [draft, setDraft] = useState<{ ref: GxMaterialRef; doc?: GxMaterialDoc; graph?: EditorShaderGraph } | null>(null);
  const [textureRevision, setTextureRevision] = useState(0);
  const [lookBadges, setLookBadges] = useState<Record<string, string>>({});

  const sceneRef = useRef<StudioRendererScene | null>(null);
  const editedGraphsRef = useRef(new Set<string>());
  const originalNamesRef = useRef<ReadonlyMap<string, string>>(new Map());
  const warnedRef = useRef(new Set<string>());
  /** Every archive's bytes as opened, for "Reset to original". */
  const originalBytesRef = useRef(new Map<string, Uint8Array>());
  const badgeCacheRef = useRef(new Map<string, { doc: GxMaterialDoc | null; graph: EditorShaderGraph | null; badge: string }>());
  const trackBridgeRef = useRef(trackBridge);
  trackBridgeRef.current = trackBridge;

  // The latest state, for callbacks that must not go stale between renders (undo, the dev hook).
  const latestRef = useRef({ doc, docs, anims, graphs, selectedRef, selectedTexture, materials, library, undoStack, redoStack });
  latestRef.current = { doc, docs, anims, graphs, selectedRef, selectedTexture, materials, library, undoStack, redoStack };

  // ------------------------------------------------------------------ library and recents

  useEffect(() => {
    let cancelled = false;
    void loadMaterialLibrary().then(
      (module) => {
        if (!cancelled) setLibrary(module);
      },
      (error: unknown) => {
        if (cancelled) return;
        toast.showToast({ tone: 'error', title: 'The material library could not be loaded', detail: error instanceof Error ? error.message : String(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [toast]);

  useEffect(() => {
    let cancelled = false;
    void loadStudioRecents().then((entries) => {
      if (!cancelled) setRecents(entries);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // ------------------------------------------------------------------ scene

  const applySceneSettings = useCallback((scene: StudioRendererScene, settings: StudioRenderSettings) => {
    const flags = sceneFlags(settings.viewMode);
    scene.setEditorTexturesEnabled?.(flags.textures);
    scene.setEditorVertexColorsEnabled?.(flags.vertexColors);
    scene.setEditorLightingEnabled?.(flags.lighting);
    scene.setEditorWireframe?.(flags.wireframe);
    scene.setStudioGridVisible?.(settings.grid);
  }, []);

  const loadDocIntoScene = useCallback(
    (scene: StudioRendererScene, next: StudioDocument) => {
      for (const archive of scene.listStudioArchives?.() ?? []) scene.unloadStudioArchive?.(archive.archivePath);
      for (const file of next.brresFiles) {
        try {
          scene.loadStudioArchive?.(file.path, file.bytes);
        } catch (error) {
          toast.showToast({ tone: 'warning', title: `${file.label} could not be drawn`, detail: error instanceof Error ? error.message : String(error) });
        }
      }
    },
    [toast],
  );

  const renderSettingsRef = useRef(renderSettings);
  renderSettingsRef.current = renderSettings;

  const attachScene = useCallback(
    (scene: StudioRendererScene | null) => {
      sceneRef.current = scene;
      if (scene) {
        applySceneSettings(scene, renderSettingsRef.current);
        // The file may have opened before the viewport finished starting.
        const current = latestRef.current.doc;
        if (current && (scene.listStudioArchives?.() ?? []).length === 0) {
          loadDocIntoScene(scene, current);
          setFrameRequest((value) => value + 1);
        }
      }
      setSceneEpoch((value) => value + 1);
    },
    [applySceneSettings, loadDocIntoScene],
  );

  // ------------------------------------------------------------------ opening

  const listArchives = useCallback(
    (next: StudioDocument, materialLibrary: GxMaterialLibrary): Record<string, GxArchiveMaterials> => {
      const listed: Record<string, GxArchiveMaterials> = {};
      for (const file of next.brresFiles) {
        try {
          listed[file.path] = materialLibrary.listArchiveMaterials(file.path, file.bytes);
        } catch (error) {
          toast.showToast({ tone: 'warning', title: `${file.label} could not be read`, detail: error instanceof Error ? error.message : String(error) });
        }
      }
      return listed;
    },
    [toast],
  );

  const openBytes = useCallback(
    async (fileName: string, bytes: Uint8Array, origin: StudioOrigin | null = null, remember = true, focus: StudioOpenFocus | null = null) => {
      setLoading(true);
      try {
        const materialLibrary = latestRef.current.library ?? (await loadMaterialLibrary());
        if (latestRef.current.library === null) setLibrary(materialLibrary);
        const next = openStudioDocument(fileName, bytes, origin);
        await Promise.all(next.brresFiles.map(file => restoreInstances(file.bytes)));
        // The viewport may attach its scene before this render lands; it loads whatever is here.
        latestRef.current = { ...latestRef.current, doc: next };
        const scene = sceneRef.current;
        if (scene) loadDocIntoScene(scene, next);
        const listed = listArchives(next, materialLibrary);

        // Pick what Details shows straight away, so it is never empty.
        const sceneModels = scene?.listStudioArchives?.() ?? [];
        const summaries: StudioArchiveSummary[] = next.brresFiles.map((file) => {
          const sceneArchive = sceneModels.find((entry) => entry.archivePath === file.path);
          const models = sceneArchive?.models.map((model) => ({ ...model })) ??
            (listed[file.path]?.models ?? []).map((model) => ({
              modelName: model.modelName,
              visible: !isHelperModelName(model.modelName),
              materialCount: model.materials.length,
              shapeCount: 0,
              nodeCount: 0,
            }));
          return { archivePath: file.path, label: file.label, visible: true, models, materials: listed[file.path] ?? null, animations: [] };
        });
        const initial = (focus ? findStudioMaterial(summaries, focus) : null) ?? firstVisibleStudioMaterial(summaries);

        setDoc(next);
        setSavedDoc(next);
        setMaterials(listed);
        setDocs({});
        setAnims({});
        setGraphs({});
        setSelectedRef(initial);
        setMeshKey(null);
        setIsolated(false);
        setSelectedTexture(null);
        setCompiledState(null);
        setUndoStack([]);
        setRedoStack([]);
        editedGraphsRef.current = new Set();
        setDraft(null);
        setHoveredMesh(null);
        scene?.setEditorSceneTimeFrames?.(0);
        warnedRef.current = new Set();
        originalNamesRef.current = new Map();
        originalBytesRef.current = new Map(next.brresFiles.map((file) => [file.path, file.bytes]));
        badgeCacheRef.current = new Map();
        setLookBadges({});
        setTransportState(defaultStudioTransport);
        setSceneEpoch((value) => value + 1);
        setFrameRequest((value) => value + 1);
        setStatus(
          origin === null
            ? `Opened ${next.fileName}.`
            : `Opened ${focus?.materialName ?? studioBrresLabel(origin.archivePath)} from ${origin.trackName}. Edits go straight back into the track.`,
        );
        if (remember && origin === null) {
          const record = await rememberStudioFile(fileName, bytes);
          if (record) setRecents((current) => [record, ...current.filter((entry) => entry.id !== record.id)].slice(0, 8));
        }
      } catch (error) {
        const message = error instanceof StudioOpenError ? error.message : error instanceof Error ? error.message : String(error);
        setStatus(message);
        toast.showToast({ tone: 'error', title: `${fileName} could not be opened`, detail: message });
      } finally {
        setLoading(false);
      }
    },
    [listArchives, loadDocIntoScene, toast],
  );

  const openFile = useCallback(
    async (file: File) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await openBytes(file.name, bytes);
    },
    [openBytes],
  );

  const openDemo = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(buildPublicAssetUrl(DEMO_ARCHIVE_URL));
      if (!response.ok) throw new Error(`The bundled demo character could not be fetched (${response.status}).`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      await openBytes(DEMO_ARCHIVE_NAME, bytes, null, false);
      setStatus('Opened Funky Kong on the Wario Bike.');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus(message);
      toast.showToast({ tone: 'error', title: 'The demo character could not be opened', detail: message });
    } finally {
      setLoading(false);
    }
  }, [openBytes, toast]);

  // ------------------------------------------------------------------ what is open

  const sceneArchives = useMemo(() => {
    void sceneEpoch;
    return sceneRef.current?.listStudioArchives?.() ?? [];
    // `sceneEpoch` is the change signal: the scene object is mutable and does not re-render on its own.
  }, [sceneEpoch]);

  const archives = useMemo<StudioArchiveSummary[]>(() => {
    if (doc === null) return [];
    return doc.brresFiles.map((file) => {
      const sceneArchive = sceneArchives.find((entry) => entry.archivePath === file.path) ?? null;
      const listing = materials[file.path] ?? null;
      const models =
        sceneArchive?.models.map((model) => ({
          modelName: model.modelName,
          visible: model.visible,
          materialCount: model.materialCount,
          shapeCount: model.shapeCount,
          nodeCount: model.nodeCount,
        })) ??
        (listing?.models ?? []).map((model) => ({
          modelName: model.modelName,
          visible: !isHelperModelName(model.modelName),
          materialCount: model.materials.length,
          shapeCount: 0,
          nodeCount: 0,
        }));
      return {
        archivePath: file.path,
        label: file.label,
        visible: models.length === 0 || models.some((model) => model.visible),
        models,
        materials: listing,
        animations: (sceneArchive?.animations ?? []).map((animation) => ({
          kind: animation.kind,
          name: animation.name,
          duration: animation.duration,
          enabled: animation.enabled,
          supported: animation.supported,
        })),
      };
    });
  }, [doc, materials, sceneArchives]);

  const timelineDuration = useMemo(() => studioTimelineDuration(archives), [archives]);
  const activeAnimations = useMemo(() => activeStudioAnimations(archives), [archives]);

  // ------------------------------------------------------------------ material selection

  const selectedKey = selectedRef ? materialRefKey(selectedRef) : null;
  const activeDraft = draft?.ref === selectedRef ? draft : null;
  const materialDoc = activeDraft?.doc ?? (selectedKey ? docs[selectedKey] ?? null : null);
  /** Undefined until decoded; null when they could not be. */
  const materialAnims = selectedKey && selectedKey in anims ? anims[selectedKey] : undefined;
  const materialSummary = selectedRef ? materials[selectedRef.archivePath] ?? null : null;
  const graphKey = selectedRef ? sessionGraphKey(selectedRef) : null;
  const graph = activeDraft?.graph ?? (graphKey ? graphs[graphKey] ?? null : null);
  const compiled = compiledState?.graph === graph ? compiledState.shader : null;

  const archiveBytes = useCallback(
    (archivePath: string): Uint8Array | null => latestRef.current.doc?.brresFiles.find((file) => file.path === archivePath)?.bytes ?? null,
    [],
  );

  useEffect(() => {
    if (!selectedRef || !library || !doc) return;
    const key = materialRefKey(selectedRef);
    if (docs[key]) return;
    const bytes = doc.brresFiles.find((file) => file.path === selectedRef.archivePath)?.bytes;
    if (!bytes) return;
    try {
      const decoded = library.decodeMaterial(bytes, selectedRef.modelName, selectedRef.materialName);
      let decodedAnims: GxMaterialAnimDoc | null = null;
      try {
        decodedAnims = library.decodeMaterialAnimations(bytes, selectedRef.modelName, selectedRef.materialName);
      } catch {
        setStatus(`The animations of ${selectedRef.materialName} could not be read, so they are left as they are.`);
      }
      setAnims((current) => ({ ...current, [key]: decodedAnims }));
      setDocs((current) => ({ ...current, [key]: decoded }));
    } catch {
      setStatus(`${selectedRef.materialName} could not be read, so it cannot be edited.`);
    }
  }, [doc, docs, library, selectedRef]);

  useEffect(() => {
    if (!selectedRef || !library || !materialDoc || materialAnims === undefined) return;
    const key = sessionGraphKey(selectedRef);
    if (graphs[key]) return;
    const storedParent = materialInstances(archiveBytes(selectedRef.archivePath))
      .find(link => link.model === selectedRef.modelName && link.parent === selectedRef.materialName);
    if (storedParent) {
      setGraphs(current => ({ ...current, [key]: storedParent.graph }));
      return;
    }
    let cancelled = false;
    const fallback = autoLayout(library.decompileShader(materialDoc, materialAnims ?? undefined));
    void Promise.all([loadStoredGraph(selectedRef, materialDoc, materialAnims), loadStoredParameters(selectedRef)]).then(([stored, names]) => {
      if (cancelled) return;
      // A graph stored before this build learned a node still holds read-only "Special step"
      // cards for steps it can now draw properly; prefer the fresh read and lose only the layout.
      const chosen = applyParameterRecords(stored && countRawStages(stored) <= countRawStages(fallback) ? stored : fallback, names);
      setGraphs((current) => (current[key] ? current : { ...current, [key]: chosen }));
    });
    return () => {
      cancelled = true;
    };
  }, [archiveBytes, graphs, library, materialAnims, materialDoc, selectedRef]);

  /** The archive's animation files, so a new scroll can join a length the model already plays. */
  const timebase = useMemo(() => {
    if (!library || !selectedRef || !doc) return undefined;
    const bytes = doc.brresFiles.find((file) => file.path === selectedRef.archivePath)?.bytes;
    if (!bytes) return undefined;
    try {
      return library.describeAnimationTimebase(bytes, selectedRef.archivePath);
    } catch {
      return undefined;
    }
  }, [doc, library, selectedRef]);

  useEffect(() => {
    if (!library || !graph || !materialDoc || materialAnims === undefined) return;
    const context = materialAnims ? { animations: materialAnims, timebase } : undefined;
    const timer = window.setTimeout(() => setCompiledState({ graph, shader: library.compileShaderGraph(graph, materialDoc, context) }), COMPILE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [graph, library, materialAnims, materialDoc, timebase]);

  const materialMeshes = useMemo<SceneMeshEntry[]>(() => {
    void sceneEpoch;
    if (!selectedRef) return [];
    return findStudioMaterialMeshes(sceneRef.current, selectedRef.archivePath, selectedRef.modelName, selectedRef.materialName);
  }, [sceneEpoch, selectedRef]);

  const selectedMesh = materialMeshes.find(mesh => studioMeshKey(mesh) === meshKey) ?? null;
  const selectedMeshes = useMemo(() => selectedMesh ? [selectedMesh] : materialMeshes, [selectedMesh, materialMeshes]);
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !isolated) return;
    if (!selectedMeshes.length || selectedTexture) {
      setIsolated(false);
      return;
    }
    const keep = new Set(selectedMeshes.map(studioMeshKey));
    const hidden = (scene.listEditorMeshes?.() ?? []).filter(mesh => !keep.has(studioMeshKey(mesh)));
    for (const mesh of hidden) scene.setEditorMeshVisible?.(mesh, false);
    return () => {
      for (const mesh of hidden) scene.setEditorMeshVisible?.(mesh, true);
    };
  }, [isolated, selectedMeshes, selectedTexture]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (!renderSettings.bounds) {
      scene.setEditorMeshHighlight?.([]);
      return;
    }
    const highlights = [
      ...(hoveredMesh && !selectedMeshes.some((mesh) => studioMeshKey(mesh) === studioMeshKey(hoveredMesh))
        ? [{ target: hoveredMesh, selected: false }]
        : []),
      ...selectedMeshes.map((mesh) => ({ target: mesh, selected: true })),
    ];
    scene.setEditorMeshHighlight?.(highlights);
  }, [hoveredMesh, renderSettings.bounds, selectedMeshes]);

  const selectMaterial = useCallback((ref: GxMaterialRef | null) => {
    setMeshKey(null);
    setDraft(null);
    setSelectedRef(ref);
    setSelectedTexture(null);
  }, []);

  const selectMesh = useCallback((mesh: SceneMeshEntry) => {
    selectMaterial({ archivePath: mesh.archivePath, modelName: mesh.modelName, materialName: mesh.materialName });
    setMeshKey(studioMeshKey(mesh));
  }, [selectMaterial]);

  const selectTexture = useCallback((ref: StudioTextureRef | null) => {
    setDraft(null);
    setSelectedTexture(ref);
  }, []);

  // ------------------------------------------------------------------ history

  const surfaceWarnings = useCallback(
    (warnings: readonly string[]) => {
      for (const message of warnings) {
        const note = animationWarning(message);
        if (QUIET_WARNINGS.some((pattern) => pattern.test(message)) || warnedRef.current.has(note ?? message)) continue;
        warnedRef.current.add(note ?? message);
        if (note) {
          setStatus(note);
          continue;
        }
        toast.showToast({ tone: 'warning', title: 'Model Studio', detail: message });
      }
    },
    [toast],
  );

  const snapshot = useCallback((): StudioSnapshot | null => {
    const latest = latestRef.current;
    if (!latest.doc) return null;
    return {
      doc: latest.doc,
      meshKey: selectedMeshKey.current,
      materials: latest.materials,
      docs: latest.docs,
      anims: latest.anims,
      graphs: latest.graphs,
      editedGraphs: new Set(editedGraphsRef.current),
      selectedRef: latest.selectedRef,
      selectedTexture: latest.selectedTexture,
      originalNames: originalNamesRef.current,
    };
  }, []);

  const pushHistory = useCallback(
    (label: string, entry = snapshot()) => {
      if (!entry) return;
      const undoStack = [...latestRef.current.undoStack.slice(-(HISTORY_LIMIT - 1)), { ...entry, label }];
      latestRef.current = { ...latestRef.current, undoStack, redoStack: [] };
      setUndoStack(undoStack);
      setRedoStack([]);
    },
    [snapshot],
  );

  /** A batch publishes its final bytes to the track once. */
  const commitArchive = useCallback(
    (archivePath: string, bytes: Uint8Array, message: string, publish = true, remap?: StudioRemap) => {
      const latest = latestRef.current;
      if (!latest.doc) return null;
      const before = latest.doc.brresFiles.find(file => file.path === archivePath)?.bytes;
      if (before) carryArchiveMetadata(before, bytes);
      const nextDoc = replaceStudioBrres(latest.doc, archivePath, bytes);
      latestRef.current = { ...latest, doc: nextDoc };
      setDoc(nextDoc);
      const bridge = trackBridgeRef.current;
      if (publish && bridge && bridge.origin.archivePath === nextDoc.origin?.archivePath) bridge.commit(bytes, message, remap);
      return nextDoc;
    },
    [],
  );

  // ------------------------------------------------------------------ editing

  const refreshListing = useCallback((archivePath: string, listing: GxArchiveMaterials) => {
    const materials = { ...latestRef.current.materials, [archivePath]: listing };
    latestRef.current = { ...latestRef.current, materials };
    setMaterials(materials);
  }, []);

  const commitGeometry = useCallback((edit: GeometryEdit) => {
    const { archivePath, bytes, label, mesh, remap } = edit;
    const before = snapshot();
    const latest = latestRef.current;
    if (!before || !latest.library || archiveBytes(archivePath) !== edit.before) {
      setStatus('The model changed. Preview the edit again.');
      return false;
    }
    try {
      const listing = latest.library.listArchiveMaterials(archivePath, bytes);
      sceneRef.current?.loadStudioArchive?.(archivePath, bytes);
      pushHistory(label, { ...before, remap: reverseRemap(remap) });
      commitArchive(archivePath, bytes, label, true, remap);
      refreshListing(archivePath, listing);
      setHoveredMesh(null);
      if (mesh) selectMesh(mesh);
      else if (!edit.preserveView) {
        setIsolated(false);
        setMeshKey(null);
        setFrameRequest(value => value + 1);
      }
      setTextureRevision(value => value + 1);
      setSceneEpoch(value => value + 1);
      setStatus(label + '.');
      return true;
    } catch (error) {
      toast.showToast({ tone: 'error', title: 'Could not update the mesh', detail: String(error) });
      return false;
    }
  }, [archiveBytes, commitArchive, pushHistory, refreshListing, selectMesh, snapshot, toast]);

  const assignMaterial = useCallback((mesh: SceneMeshEntry, ref: GxMaterialRef) => {
    const latest = latestRef.current;
    if (!latest.doc || !latest.library) return;
    try {
      const edit = assignStudioMaterial(latest.doc, latest.library, mesh, ref);
      if (edit) commitGeometry(edit);
      else selectMesh(mesh);
    } catch (error) {
      toast.showToast({ tone: 'error', title: 'Could not assign material', detail: String(error) });
    }
  }, [commitGeometry, selectMesh, toast]);

  const updateMaterialState = useCallback(
    (next: GxMaterialDoc, nextAnims: GxMaterialAnimDoc | null, options: UpdateOptions = {}): boolean => {
      const latest = latestRef.current;
      const ref = options.ref ?? latest.selectedRef;
      if (!ref || !latest.doc || !latest.library) return false;
      const key = materialRefKey(ref);
      if (options.transient) {
        setDraft({ ref, doc: next });
        return true;
      }
      setDraft(null);
      const bytes = archiveBytes(ref.archivePath);
      if (!bytes) return false;
      let result: ReturnType<typeof prepareStudioEdit>;
      let linked: InstanceWrite[];
      try {
        result = prepareStudioEdit(latest.library, bytes, ref, latest.docs[key], options.previousAnimations ?? latest.anims[key] ?? null, next, nextAnims, options.newTextures);
        const family = writeInstances(latest.library, bytes, result.brres, ref, next, nextAnims, options.graph ?? latest.graphs[key], options.instance, result.indexMap);
        result.indexMap = family.indexMap;
        linked = family.writes;
        if (linked.length) {
          result.brres = family.brres;
          result.warnings.push(...family.warnings);
          result.listing = latest.library.listArchiveMaterials(ref.archivePath, result.brres);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setStatus(`${ref.materialName} could not be saved. ${message}`);
        toast.showToast({ tone: 'error', title: `${ref.materialName} could not be saved`, detail: message });
        return false;
      }

      const message = options.status ?? `Edited ${ref.materialName}.`;
      const remap = result.indexMap ? { modelName: ref.modelName, indexMap: result.indexMap } : undefined;
      if (options.record !== false) {
        const before = snapshot();
        if (before) pushHistory(message.replace(/\.$/, ''), { ...before, remap: reverseRemap(remap) });
      } else if (remap) options.batchRemaps?.push(remap);
      if (remap) {
        const prefix = ref.archivePath + '|' + ref.modelName + '|';
        const current = selectedMeshKey.current;
        if (current?.startsWith(prefix)) {
          const index = remap.indexMap[Number(current.slice(prefix.length))];
          if (index !== undefined) {
            selectedMeshKey.current = prefix + index;
            setMeshKey(selectedMeshKey.current);
          }
        }
        setHoveredMesh(null);
      }
      const renamed = ref.materialName !== next.name;
      const target = renamed ? { ...ref, materialName: next.name } : ref;
      const targetKey = materialRefKey(target);
      const nextDocs = { ...latest.docs, [targetKey]: next };
      const nextAnimsByKey = { ...latest.anims, [targetKey]: nextAnims };
      const nextGraphs = { ...latest.graphs };
      for (const child of linked) {
        const childKey = materialRefKey(child.ref);
        nextGraphs[childKey] = child.graph;
        nextDocs[childKey] = child.doc;
        nextAnimsByKey[childKey] = child.animations;
      }
      if (renamed) {
        delete nextDocs[key];
        delete nextAnimsByKey[key];
        if (nextGraphs[key]) nextGraphs[targetKey] = nextGraphs[key];
        delete nextGraphs[key];
        if (editedGraphsRef.current.delete(key)) editedGraphsRef.current.add(targetKey);
        const names = new Map(originalNamesRef.current);
        names.set(targetKey, names.get(key) ?? ref.materialName);
        names.delete(key);
        originalNamesRef.current = names;
        badgeCacheRef.current.delete(key);
        setSelectedRef(target);
      }
      if (options.graph) {
        nextGraphs[targetKey] = options.graph;
        if (options.reset) editedGraphsRef.current.delete(targetKey);
        else editedGraphsRef.current.add(targetKey);
      }
      latestRef.current = {
        ...latestRef.current, docs: nextDocs, anims: nextAnimsByKey, graphs: nextGraphs,
        selectedRef: renamed ? target : latest.selectedRef,
      };
      setDocs(nextDocs);
      setAnims(nextAnimsByKey);
      setGraphs(nextGraphs);
      commitArchive(ref.archivePath, result.brres, message, options.record !== false, remap);
      if (result.listing) refreshListing(ref.archivePath, result.listing);
      if (options.newTextures?.length) setTextureRevision((value) => value + 1);
      setStatus(message);
      surfaceWarnings(result.warnings);
      const scene = sceneRef.current;
      try {
        const materialLive = !remap && !linked.length && !renamed && !options.newTextures?.length && scene?.reloadEditorMaterial?.(ref.archivePath, ref.modelName, ref.materialName, result.brres);
        const animationsLive = !result.animationsMoved || (materialLive && scene?.reloadEditorAnimations?.(ref.archivePath, result.brres));
        if (!(materialLive && animationsLive)) scene?.loadStudioArchive?.(ref.archivePath, result.brres);
      } catch (error) {
        toast.showToast({ tone: 'warning', title: 'The edit was saved, but the preview could not refresh', detail: error instanceof Error ? error.message : String(error) });
      }
      setSceneEpoch((value) => value + 1);
      return true;
    },
    [archiveBytes, commitArchive, pushHistory, refreshListing, snapshot, surfaceWarnings, toast],
  );

  /** An edit to the material alone (the Details panel's): its animations stay as they are. */
  const updateMaterial = useCallback(
    (next: GxMaterialDoc, options: UpdateOptions = {}) => {
      const latest = latestRef.current;
      const key = latest.selectedRef ? materialRefKey(latest.selectedRef) : null;
      updateMaterialState(next, key ? latest.anims[key] ?? null : null, options);
    },
    [updateMaterialState],
  );

  const replaceTexture = useCallback(
    async (archivePath: string, textureName: string, image: File | RgbaImage, size?: { width: number; height: number }): Promise<boolean> => {
      try {
        const opened = originalBytesRef.current;
        const rgba = image instanceof File ? await readImageFile(image) : image;
        if (opened !== originalBytesRef.current) return false;
        const latest = latestRef.current;
        const bytes = archiveBytes(archivePath);
        if (!bytes || !latest.library) return false;
        const info = describeStudioTextures(bytes, latest.materials[archivePath] ?? null).get(textureName);
        if (!info) throw new Error(`${textureName} is not in this file.`);
        const replacement = encodeStudioReplacement(rgba, info, size);
        const nextBytes = patchBrresTexture(bytes, textureName, { ...replacement, pixelData: replacement.data });
        const listing = latest.library.listArchiveMaterials(archivePath, nextBytes);
        pushHistory(`Replace ${textureName}`);
        commitArchive(archivePath, nextBytes, `Replaced ${textureName}.`);
        refreshListing(archivePath, listing);
        const scene = sceneRef.current;
        try {
          const live = scene?.reloadEditorTexture?.(textureName, replacement, archivePath);
          if (!live) scene?.loadStudioArchive?.(archivePath, nextBytes);
        } catch (error) {
          toast.showToast({ tone: 'warning', title: 'The image was replaced, but the preview could not refresh', detail: error instanceof Error ? error.message : String(error) });
        }
        setSceneEpoch((value) => value + 1);
        setTextureRevision((value) => value + 1);
        setStatus(`Replaced ${textureName} (${replacement.width}×${replacement.height}).`);
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setStatus(`${textureName} was not replaced: ${message}`);
        toast.showToast({ tone: 'error', title: `${textureName} was not replaced`, detail: message });
        return false;
      }
    },
    [archiveBytes, commitArchive, pushHistory, refreshListing, toast],
  );

  const replaceMaterialTexture = useCallback(
    async (ref: GxMaterialRef, file: File): Promise<boolean> => {
      const latest = latestRef.current;
      const texture = mainTextureOf(ref, latest.materials[ref.archivePath] ?? null, latest.docs[materialRefKey(ref)] ?? null);
      if (!texture) {
        setStatus(`${ref.materialName} has no texture to replace.`);
        return false;
      }
      return replaceTexture(ref.archivePath, texture, file);
    },
    [replaceTexture],
  );

  const exportTexturePng = useCallback(
    async (archivePath: string, textureName: string) => {
      const bytes = archiveBytes(archivePath);
      const info = describeStudioTextures(bytes, latestRef.current.materials[archivePath] ?? null).get(textureName);
      if (!bytes || !info) return;
      try {
        await exportTextureAsPng(bytes, info);
        setStatus(`Saved ${textureName}.png.`);
      } catch (error) {
        toast.showToast({ tone: 'error', title: `${textureName} could not be saved`, detail: error instanceof Error ? error.message : String(error) });
      }
    },
    [archiveBytes, toast],
  );

  // ------------------------------------------------------------------ graph

  const setGraph = useCallback(
    (next: EditorShaderGraph, options: GraphEditOptions & { edited?: boolean } = {}) => {
      const latest = latestRef.current;
      const ref = latest.selectedRef;
      if (!ref || !latest.library || ref !== selectedRef) return;
      const key = sessionGraphKey(ref);
      const family = materialInstances(archiveBytes(ref.archivePath)).filter(link => link.model === ref.modelName);
      if (family.some(link => link.child === ref.materialName)) return;
      if (options.newTextures?.length && latest.graphs[key] !== graph) return;
      const current = latest.docs[key];
      if (!current) return;
      if (options.record === false) {
        setDraft({ ref, graph: next });
        return;
      }
      setDraft(null);
      const before = latest.graphs[key];
      const compound = !!options.doc || !!options.newTextures?.length;
      const changed = options.edited !== false && (compound || shaderChanged(before, next));
      if (changed) {
        const doc = options.doc ?? current;
        const animations = latest.anims[key] ?? null;
        const shader = latest.library.compileShaderGraph(next, doc, { animations: animations ?? latest.library.createEmptyMaterialAnimDoc(), timebase });
        const error = shader.ok ? null : shader.diagnostics.find((entry) => entry.severity === 'error')?.message ?? 'The shader could not compile.';
        if (error && compound) {
          setStatus(error);
          return;
        }
        setCompiledState({ graph: next, shader });
        const state = compiledMaterialState(doc, animations, shader);
        if (state || compound) {
          updateMaterialState(state?.doc ?? doc, state?.animations ?? animations, {
            graph: next, newTextures: options.newTextures, status: options.status ?? `Updated the shader for ${doc.name}.`,
          });
          return;
        }
        setStatus(error ?? options.status ?? 'Edited the shader graph.');
      }
      if (!changed && before && family.some(link => link.parent === ref.materialName) &&
          JSON.stringify(parameterRecords(before)) !== JSON.stringify(parameterRecords(next))) {
        updateMaterialState(current, latest.anims[key] ?? null, { graph: next, status: 'Updated instance parameters.' });
        return;
      }
      pushHistory('Edit the shader graph');
      if (options.edited === false) editedGraphsRef.current.delete(key);
      else if (changed) editedGraphsRef.current.add(key);
      const nextGraphs = { ...latest.graphs, [key]: next };
      latestRef.current = { ...latestRef.current, graphs: nextGraphs };
      setGraphs(nextGraphs);
    },
    [archiveBytes, graph, pushHistory, selectedRef, timebase, updateMaterialState],
  );

  // Only ever store a graph that really compiles to the material as it is.
  useEffect(() => {
    if (!selectedRef || !graph || !materialDoc || materialAnims === undefined) return;
    if (activeDraft || compiledState?.graph !== graph || !compileMatches(materialDoc, materialAnims, compiled)) return;
    const timer = window.setTimeout(() => void saveStoredGraph(selectedRef, materialDoc, materialAnims, graph), 600);
    return () => window.clearTimeout(timer);
  }, [activeDraft, compiled, compiledState, graph, materialAnims, materialDoc, selectedRef]);

  // Parameter names are filed per material without the stage hash, so they outlive the graph.
  const savedNamesRef = useRef('');
  useEffect(() => {
    if (!selectedRef || !graph || activeDraft) return;
    const records = parameterRecords(graph);
    const key = `${sessionGraphKey(selectedRef)}#${JSON.stringify(records)}`;
    if (key === savedNamesRef.current) return;
    const timer = window.setTimeout(() => {
      savedNamesRef.current = key;
      void saveStoredParameters(selectedRef, records);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [activeDraft, graph, selectedRef]);

  // "Preview this node": the viewport shows the material as if that node fed the Material node.
  // Only the renderer sees it; the real bytes go back when the preview stops.
  const [previewNodeId, setPreviewNodeId] = useState<string | null>(null);
  const previewedRef = useRef<GxMaterialRef | null>(null);
  useEffect(() => setPreviewNodeId(null), [selectedRef]);

  // A paused drag may update the preview, but never the archive or history.
  useEffect(() => {
    if (!activeDraft || previewNodeId || !library || !materialDoc || !selectedRef) return;
    if (activeDraft.graph && (!compiled?.ok || !shaderChanged(graphs[materialRefKey(selectedRef)], activeDraft.graph))) return;
    const timer = window.setTimeout(() => {
      const bytes = archiveBytes(selectedRef.archivePath);
      if (!bytes) return;
      const animations = materialAnims ?? null;
      const state = activeDraft.graph ? compiledMaterialState(materialDoc, animations, compiled) : null;
      const nextAnims = state?.animations ?? animations;
      try {
        const result = writeMaterialState(library, bytes, selectedRef, state?.doc ?? materialDoc, nextAnims, !animDocEquals(animations, nextAnims));
        previewedRef.current = selectedRef;
        sceneRef.current?.reloadEditorMaterial?.(selectedRef.archivePath, selectedRef.modelName, selectedRef.materialName, result.brres);
        if (result.animationsMoved) sceneRef.current?.reloadEditorAnimations?.(selectedRef.archivePath, result.brres);
      } catch {
        // Intermediate field values can be invalid. The final write reports any error.
      }
    }, COMPILE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [activeDraft, archiveBytes, compiled, graphs, library, materialAnims, materialDoc, previewNodeId, selectedRef]);
  useEffect(() => {
    if (!previewNodeId || !library || !materialDoc || !graph || !selectedRef) return;
    const timer = window.setTimeout(() => {
      const bytes = archiveBytes(selectedRef.archivePath);
      if (!bytes) return;
      const result = previewMaterialBytes(library, graph, materialDoc, materialAnims ? { animations: materialAnims, timebase } : undefined, previewNodeId, selectedRef, bytes);
      if (!result.ok) {
        setStatus(result.reason);
        setPreviewNodeId(null);
        return;
      }
      previewedRef.current = selectedRef;
      sceneRef.current?.reloadEditorMaterial?.(selectedRef.archivePath, selectedRef.modelName, selectedRef.materialName, result.bytes);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [archiveBytes, graph, library, materialAnims, materialDoc, previewNodeId, selectedRef, timebase]);
  useEffect(() => {
    if (previewNodeId || activeDraft) return;
    const ref = previewedRef.current;
    if (!ref) return;
    previewedRef.current = null;
    const bytes = archiveBytes(ref.archivePath);
    if (bytes) {
      sceneRef.current?.reloadEditorMaterial?.(ref.archivePath, ref.modelName, ref.materialName, bytes);
      sceneRef.current?.reloadEditorAnimations?.(ref.archivePath, bytes);
    }
  }, [activeDraft, archiveBytes, previewNodeId]);

  const resetGraphFromStages = useCallback(() => {
    if (!library || !materialDoc) return;
    setGraph(autoLayout(library.decompileShader(materialDoc, materialAnims ?? undefined)), { edited: false });
    setStatus(`Rebuilt the graph from ${materialDoc.name} as it is now.`);
  }, [library, materialAnims, materialDoc, setGraph]);

  /** What a fresh read of this material's steps would still leave as read-only cards. */
  const freshRawStages = useMemo(
    () => (library && materialDoc ? countRawStages(library.decompileShader(materialDoc, materialAnims ?? undefined)) : 0),
    [library, materialAnims, materialDoc],
  );
  const rawStagesConvertible = countRawStages(graph) > freshRawStages;

  const convertRawStages = useCallback(() => {
    if (!library || !materialDoc) return;
    setGraph(autoLayout(library.decompileShader(materialDoc, materialAnims ?? undefined)), { edited: false });
    setStatus(
      freshRawStages === 0
        ? 'Rebuilt the graph: every step of this material is drawn as nodes now.'
        : `Rebuilt the graph. ${freshRawStages} step${freshRawStages === 1 ? '' : 's'} still cannot be drawn as nodes.`,
    );
  }, [freshRawStages, library, materialAnims, materialDoc, setGraph]);

  /** Decoded document and animations of any material, decoding (and keeping) it when needed. */
  const materialState = useCallback((ref: GxMaterialRef): { doc: GxMaterialDoc; anims: GxMaterialAnimDoc | null } | null => {
    const latest = latestRef.current;
    const key = materialRefKey(ref);
    const known = latest.docs[key];
    if (known) return { doc: known, anims: latest.anims[key] ?? null };
    const bytes = archiveBytes(ref.archivePath);
    if (!bytes || !latest.library) return null;
    try {
      const decoded = latest.library.decodeMaterial(bytes, ref.modelName, ref.materialName);
      let decodedAnims: GxMaterialAnimDoc | null = null;
      try {
        decodedAnims = latest.library.decodeMaterialAnimations(bytes, ref.modelName, ref.materialName);
      } catch {
        // Left as they are.
      }
      return { doc: decoded, anims: decodedAnims };
    } catch {
      return null;
    }
  }, [archiveBytes]);

  /** A material's context for the look helpers. */
  const materialContext = useCallback(
    (ref: GxMaterialRef, state: { doc: GxMaterialDoc; anims: GxMaterialAnimDoc | null }): MaterialContext | null => {
      const latest = latestRef.current;
      const materialLibrary = latest.library;
      const bytes = archiveBytes(ref.archivePath);
      if (!materialLibrary || !bytes) return null;
      let tb: ReturnType<GxMaterialLibrary['describeAnimationTimebase']> | undefined;
      try {
        tb = materialLibrary.describeAnimationTimebase(bytes, ref.archivePath);
      } catch {
        tb = undefined;
      }
      const graphOf = latest.graphs[sessionGraphKey(ref)] ?? autoLayout(materialLibrary.decompileShader(state.doc, state.anims ?? undefined));
      return {
        doc: state.doc,
        graph: graphOf,
        animations: state.anims,
        ...(tb ? { timebase: tb } : {}),
        textures: latest.materials[ref.archivePath]?.textures ?? [],
      };
    },
    [archiveBytes],
  );

  const writeEdit = useCallback(
    (ref: GxMaterialRef, edit: MaterialEdit, batchRemaps?: StudioRemap[]) => {
      const state = materialState(ref);
      if (!state) return false;
      return updateMaterialState(edit.doc, edit.animations ?? state.anims, {
        ref, graph: edit.graph, previousAnimations: state.anims, newTextures: edit.newTextures, status: edit.status, record: !batchRemaps, batchRemaps,
      });
    },
    [materialState, updateMaterialState],
  );

  const applyEdit = useCallback(
    (edit: MaterialEdit) => {
      const ref = latestRef.current.selectedRef;
      if (!ref || ref !== selectedRef || (edit.newTextures?.length && latestRef.current.docs[materialRefKey(ref)] !== materialDoc)) return false;
      return writeEdit(ref, edit);
    },
    [materialDoc, selectedRef, writeEdit],
  );

  /** A look picked from the graph's Looks menu: the same edit the Details gallery makes. */
  const applyPreset = useCallback(
    (presetId: string) => {
      const ref = latestRef.current.selectedRef;
      const preset = library?.SHADER_GRAPH_PRESETS.find((entry) => entry.id === presetId);
      const state = ref ? materialState(ref) : null;
      const ctx = ref && state ? materialContext(ref, state) : null;
      if (!library || !preset || !ctx) return;
      const result = applyLook(library, ctx, preset);
      if (!result.ok) {
        setStatus(result.reason);
        return;
      }
      if (!applyEdit(result.edit)) return;
      toast.showToast({ tone: 'info', title: `Applied the ${preset.title} look`, detail: 'Ctrl+Z puts it back.' });
    },
    [applyEdit, library, materialContext, materialState, toast],
  );

  const resetMaterial = useCallback(() => {
    const latest = latestRef.current;
    const ref = latest.selectedRef;
    const original = ref ? originalBytesRef.current.get(ref.archivePath) : undefined;
    if (!ref || !original || !latest.library) return;
    const originalName = originalNamesRef.current.get(materialRefKey(ref)) ?? ref.materialName;
    let doc0: GxMaterialDoc;
    let anims0: GxMaterialAnimDoc | null = null;
    try {
      doc0 = latest.library.decodeMaterial(original, ref.modelName, originalName);
    } catch {
      setStatus(`${ref.materialName} is not in the file as it was opened, so there is nothing to reset to.`);
      return;
    }
    try {
      anims0 = latest.library.decodeMaterialAnimations(original, ref.modelName, originalName);
    } catch {
      anims0 = latest.anims[materialRefKey(ref)] ?? null;
    }
    const message = `Reset ${ref.materialName} to how it was opened.`;
    updateMaterialState(doc0, anims0, { status: message, graph: autoLayout(latest.library.decompileShader(doc0, anims0 ?? undefined)), reset: true, ref });
  }, [updateMaterialState]);

  const copyLookTo = useCallback(
    (targets: readonly GxMaterialRef[]) => {
      const latest = latestRef.current;
      const source = latest.selectedRef;
      const materialLibrary = latest.library;
      const sourceState = source ? materialState(source) : null;
      const sourceCtx = source && sourceState ? materialContext(source, sourceState) : null;
      if (!source || !materialLibrary || !sourceState || !sourceCtx?.graph || targets.length === 0) return;
      const presets = materialLibrary.SHADER_GRAPH_PRESETS;
      const look = detectLook(sourceCtx.graph, sourceState.doc, presets) ?? detectLookFromStages(materialLibrary, sourceCtx, presets);
      const edits: Array<{ ref: GxMaterialRef; edit: MaterialEdit }> = [];
      const failed: string[] = [];
      for (const target of targets) {
        const state = materialState(target);
        const ctx = state ? materialContext(target, state) : null;
        const result = ctx ? copyLookEdit(materialLibrary, { doc: sourceState.doc, graph: sourceCtx.graph, look }, ctx) : null;
        if (result?.ok) edits.push({ ref: target, edit: result.edit });
        else failed.push(target.materialName);
      }
      if (edits.length === 0) {
        setStatus(`The look of ${source.materialName} does not fit ${failed.join(', ')}.`);
        return;
      }
      const before = snapshot();
      let applied = 0;
      const remaps: StudioRemap[] = [];
      for (const { ref, edit } of edits) {
        if (writeEdit(ref, edit, remaps)) applied++;
        else failed.push(ref.materialName);
      }
      if (!applied || !before) return;
      const label = `Copy the look of ${source.materialName}`;
      const remap = combineStudioRemaps(remaps);
      pushHistory(label, { ...before, remap: reverseRemap(remap) });
      const bridge = trackBridgeRef.current;
      const updated = latestRef.current.doc;
      if (bridge && updated?.origin?.archivePath === bridge.origin.archivePath) bridge.commit(updated.brresFiles[0].bytes, label, remap);
      setStatus(
        `Gave ${applied} material${applied === 1 ? '' : 's'} the look of ${source.materialName}.` +
          (failed.length > 0 ? ` ${failed.join(', ')} could not take it.` : ''),
      );
    },
    [materialContext, materialState, pushHistory, snapshot, writeEdit],
  );

  // The look badge of every material row, worked out a few at a time so opening stays quick. Only
  // materials whose document or graph changed are looked at again.
  useEffect(() => {
    if (!library || !doc) return;
    const presets = library.SHADER_GRAPH_PRESETS;
    const jobs: GxMaterialRef[] = [];
    for (const [archivePath, listing] of Object.entries(materials))
      for (const model of listing.models) for (const material of model.materials) jobs.push({ archivePath, modelName: model.modelName, materialName: material.materialName });
    let index = 0;
    let handle = 0;
    let cancelled = false;
    const step = () => {
      if (cancelled) return;
      const started = performance.now();
      let changed = false;
      while (index < jobs.length && performance.now() - started < 12) {
        const ref = jobs[index++];
        const key = materialRefKey(ref);
        const latest = latestRef.current;
        const knownDoc = latest.docs[key] ?? null;
        const knownGraph = latest.graphs[sessionGraphKey(ref)] ?? null;
        const cached = badgeCacheRef.current.get(key);
        if (cached && cached.doc === knownDoc && cached.graph === knownGraph) continue;
        const state = materialState(ref);
        const ctx = state ? materialContext(ref, state) : null;
        if (!state || !ctx) continue;
        let badge = '';
        try {
          badge = lookBadge(detectLook(ctx.graph, state.doc, presets) ?? detectLookFromStages(library, ctx, presets));
        } catch {
          // No badge.
        }
        badgeCacheRef.current.set(key, { doc: knownDoc, graph: knownGraph, badge });
        changed = true;
      }
      if (changed) setLookBadges(Object.fromEntries([...badgeCacheRef.current].map(([key, entry]) => [key, entry.badge])));
      if (index < jobs.length) handle = window.setTimeout(step, 0);
    };
    handle = window.setTimeout(step, 30);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [doc, docs, graphs, library, materialContext, materials, materialState]);

  const runAutoLayout = useCallback(() => {
    if (!graph) return;
    setGraph(autoLayout(graph));
    setStatus('Laid the shader graph out left to right.');
  }, [graph, setGraph]);

  // ------------------------------------------------------------------ undo

  const restore = useCallback(
    (entry: StudioSnapshot, direction: 'undo' | 'redo', label: string) => {
      const previous = latestRef.current.doc;
      setDoc(entry.doc);
      setMaterials(entry.materials);
      setDocs(entry.docs);
      setAnims(entry.anims);
      setGraphs(entry.graphs);
      editedGraphsRef.current = new Set(entry.editedGraphs);
      originalNamesRef.current = entry.originalNames;
      setDraft(null);
      setPreviewNodeId(null);
      setSelectedTexture(entry.selectedTexture);
      setSelectedRef(entry.selectedRef);
      setMeshKey(entry.meshKey);
      latestRef.current = { ...latestRef.current, doc: entry.doc, materials: entry.materials, docs: entry.docs, anims: entry.anims, graphs: entry.graphs, selectedRef: entry.selectedRef, selectedTexture: entry.selectedTexture };

      const scene = sceneRef.current;
      const changed = entry.doc.brresFiles.filter((file) => previous?.brresFiles.find((candidate) => candidate.path === file.path)?.bytes !== file.bytes);
      for (const file of changed) {
        try {
          scene?.loadStudioArchive?.(file.path, file.bytes);
        } catch (error) {
          toast.showToast({ tone: 'warning', title: 'The preview could not refresh', detail: error instanceof Error ? error.message : String(error) });
        }
      }
      if (changed.length > 0) setTextureRevision((value) => value + 1);
      const bridge = trackBridgeRef.current;
      if (changed.length && bridge && entry.doc.origin?.archivePath === bridge.origin.archivePath) {
        const file = entry.doc.brresFiles[0];
        if (file) bridge.commit(file.bytes, direction === 'undo' ? `Undid: ${label}.` : `Redid: ${label}.`, entry.remap);
      }
      setSceneEpoch((value) => value + 1);
      setStatus(direction === 'undo' ? `Undid: ${label}.` : `Redid: ${label}.`);
    },
    [toast],
  );

  const moveHistory = useCallback((direction: 'undo' | 'redo') => {
    const latest = latestRef.current;
    const undoing = direction === 'undo';
    const from = undoing ? latest.undoStack : latest.redoStack;
    const to = undoing ? latest.redoStack : latest.undoStack;
    const entry = from.at(-1);
    const current = snapshot();
    if (!entry || !current) return;
    const remaining = from.slice(0, -1);
    const appended = [...to.slice(-(HISTORY_LIMIT - 1)), { ...current, label: entry.label, remap: reverseRemap(entry.remap) }];
    const undoStack = undoing ? remaining : appended;
    const redoStack = undoing ? appended : remaining;
    latestRef.current = { ...latest, undoStack, redoStack };
    setUndoStack(undoStack);
    setRedoStack(redoStack);
    restore(entry, direction, entry.label);
  }, [restore, snapshot]);

  const undo = useCallback(() => moveHistory('undo'), [moveHistory]);
  const redo = useCallback(() => moveHistory('redo'), [moveHistory]);

  // ------------------------------------------------------------------ transport and toggles

  const setTransport = useCallback((next: StudioTransport) => {
    setTransportState(next);
    const scene = sceneRef.current;
    scene?.setStudioTransport?.({ playing: next.playing, speed: next.speed, loop: next.loop });
    if (!next.playing || next.frame === 0) scene?.setEditorSceneTimeFrames?.(next.frame);
  }, []);

  useEffect(() => {
    const scene = sceneRef.current;
    scene?.setStudioTransport?.({ playing: transport.playing, speed: transport.speed, loop: transport.loop });
  }, [sceneEpoch, transport.loop, transport.playing, transport.speed]);

  // While it is playing the scene owns the clock; the UI mirrors it so the readout ticks.
  useEffect(() => {
    if (!transport.playing || timelineDuration <= 0) return;
    let handle = 0;
    let last = performance.now();
    const tick = () => {
      const now = performance.now();
      const delta = now - last;
      last = now;
      setTransportState((current) => {
        const frame = sceneRef.current?.getEditorSceneTimeFrames?.();
        if (frame !== undefined) return syncTransportFrame(current, frame, timelineDuration);
        return advanceTransport(current, delta, timelineDuration);
      });
      handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [timelineDuration, transport.playing]);

  const toggleAnimation = useCallback((archivePath: string, kind: string, name: string, enabled: boolean) => {
    if (!sceneRef.current?.setEditorAnimationEnabled?.(archivePath, kind, name, enabled)) return;
    setSceneEpoch((value) => value + 1);
    setStatus(enabled ? `Playing ${name}.` : `Stopped ${name}.`);
  }, []);

  const latestTransportRef = useRef(transport);
  latestTransportRef.current = transport;

  const playClip = useCallback(
    (archivePath: string, name: string) => {
      const scene = sceneRef.current;
      if (!scene?.setEditorAnimationEnabled?.(archivePath, 'chr0', name, true)) return;
      setSceneEpoch((value) => value + 1);
      setTransport({ ...latestTransportRef.current, playing: true, frame: 0 });
      setStatus(`Playing ${name}.`);
    },
    [setTransport],
  );
  const setRenderSettings = useCallback(
    (next: StudioRenderSettings) => {
      setRenderSettingsState(next);
      const scene = sceneRef.current;
      if (scene) applySceneSettings(scene, next);
    },
    [applySceneSettings],
  );

  const wireframeSupported = useMemo(() => {
    void sceneEpoch;
    return sceneRef.current?.isEditorWireframeSupported?.() ?? false;
  }, [sceneEpoch]);

  const setModelVisible = useCallback((archivePath: string, modelName: string, visible: boolean) => {
    sceneRef.current?.setStudioModelVisible?.(archivePath, modelName, visible);
    setSceneEpoch((value) => value + 1);
  }, []);

  const instanceControls = (): InstanceControls | undefined => {
    const ref = selectedRef;
    if (!ref || !library || !materialDoc) return;
    const bytes = archiveBytes(ref.archivePath);
    if (!bytes) return;
    const links = materialInstances(bytes);
    const family = links.filter(link => link.model === ref.modelName);
    const link = family.find(entry => entry.child === ref.materialName);
    if (!link) return {
      count: family.filter(entry => entry.parent === ref.materialName).length,
      create: graph && !activeDraft ? () => {
        if (archiveBytes(ref.archivePath) !== bytes) return;
        try {
          const copy = duplicateModelMaterial(bytes, ref.modelName, ref.materialName);
          const child = { ...ref, materialName: copy.materialName };
          const listing = library.listArchiveMaterials(ref.archivePath, copy.bytes);
          const source = instanceGraph(graph);
          const message = 'Created ' + copy.materialName + ' from ' + ref.materialName;
          rememberInstances(copy.bytes, [...links, { model: ref.modelName, parent: ref.materialName, child: copy.materialName, graph: source, overrides: {} }]);
          sceneRef.current?.loadStudioArchive?.(ref.archivePath, copy.bytes);
          pushHistory(message);
          commitArchive(ref.archivePath, copy.bytes, message);
          refreshListing(ref.archivePath, listing);
          const nextGraphs = { ...latestRef.current.graphs, [materialRefKey(child)]: source };
          latestRef.current = { ...latestRef.current, graphs: nextGraphs };
          setGraphs(nextGraphs);
          selectMaterial(child);
          setSceneEpoch(value => value + 1);
          setStatus(message + '. Assign it to a mesh in the viewport.');
        } catch (error) {
          toast.showToast({ tone: 'error', title: 'Could not create an instance', detail: String(error) });
        }
      } : undefined,
    };
    const parentRef = { ...ref, materialName: link.parent };
    return {
      link,
      openParent: () => selectMaterial(parentRef),
      change: (name, value) => {
        try {
          const active = materialInstances(archiveBytes(ref.archivePath)).find(item => item.model === link.model && item.child === link.child);
          const parent = materialState(parentRef);
          if (!active || !parent) throw new Error('The parent material is missing.');
          const overrides = { ...active.overrides };
          if (value) overrides[name] = value;
          else delete overrides[name];
          const next = resolveInstance(library, { doc: parent.doc, graph: active.graph, animations: parent.anims, textures: [], timebase }, { ...active, overrides }, bytes);
          updateMaterialState(next.doc, next.animations, {
            ref, instance: next.link, graph: next.graph, status: (value ? 'Overrode ' : 'Inherited ') + name + '.',
          });
        } catch (error) {
          toast.showToast({ tone: 'error', title: 'Could not update instance', detail: String(error) });
        }
      },
    };
  };

  return {
    instance: instanceControls(),
    doc,
    hasUnsavedChanges: doc !== null && doc.origin === null && doc !== savedDoc,
    markExported: setSavedDoc,
    loading,
    status,
    setStatus,
    library,
    archives,
    materials,
    selectedRef,
    selectMaterial,
    selectedTexture,
    selectTexture,
    materialDoc,
    materialAnims: materialAnims ?? null,
    srtTimebase: studioSrtTimebase(timebase?.files, selectedRef?.materialName),
    materialSummary,
    selectedMeshes,
    selectedMesh,
    selectMesh,
    isolated,
    setIsolated,
    commitGeometry,
    assignMaterial,
    hoveredMesh,
    setHoveredMesh,
    updateMaterial,
    applyEdit,
    resetMaterial,
    copyLookTo,
    textureRevision,
    lookBadges,
    replaceTexture,
    replaceMaterialTexture,
    exportTexturePng,
    previewNodeId,
    setPreviewNodeId,
    graph,
    compiled,
    graphDrivesMaterial: graphKey !== null && editedGraphsRef.current.has(graphKey),
    setGraph,
    resetGraphFromStages,
    convertRawStages,
    rawStagesConvertible,
    applyPreset,
    runAutoLayout,
    transport,
    setTransport,
    timelineDuration,
    activeAnimations,
    toggleAnimation,
    playClip,
    renderSettings,
    setRenderSettings,
    wireframeSupported,
    setModelVisible,
    historyState: {
      undo: undoStack.length,
      redo: redoStack.length,
      undoLabel: undoStack.at(-1)?.label ?? null,
      redoLabel: redoStack.at(-1)?.label ?? null,
    },
    undo,
    redo,
    recents,
    openFile,
    openBytes,
    openDemo,
    attachScene,
    poseSignature: () => sceneRef.current?.getStudioPoseSignature?.() ?? null,
    frameRequest,
  };
}
