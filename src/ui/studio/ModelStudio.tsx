import { ArrowLeft, Boxes, Clock, Download, FolderOpen, Library, PanelLeftOpen, PanelRightClose, PanelRightOpen, Redo2, Sparkles, Undo2, Workflow } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { GxMaterialRef, GxMaterialSummary } from '../../lib/gxMaterial';
import { Button, ConfirmDialog, IconButton, LoadingOverlay, Select, Tabs, useToast, type MenuSection } from '../components';
import { downloadBytes } from '../downloadFile';
import { MaterialInspector } from '../material/MaterialInspector';
import type { MaterialDockTab } from '../material/ShaderGraphDock';
import { ShaderGraphDock } from '../material/ShaderGraphDock';
import { materialRefKey } from '../material/materialOutlinerModel';
import { useNodeChange } from '../material/useNodeChange';
import { toggleTransportPlaying } from './animationTransport';
import { StudioLeftPanel, type StudioLeftTab } from './StudioLeftPanel';
import { StudioMenuButton } from './StudioMenuButton';
import { StudioTextureDetails } from './StudioTextureDetails';
import type { StudioTextureSources } from './StudioTextureThumb';
import { StudioTransportBar } from './StudioTransportBar';
import { StudioViewport, type StudioViewportApi } from './StudioViewport';
import { StudioViewportChrome } from './StudioViewportChrome';
import { exportStudioBrres, exportStudioDocument, openStudioDocument } from './studioDocument';
import { StudioImport, type StudioImportChoice } from './StudioImport';
import { BoneKeyframes, StudioKeyframes } from './StudioKeyframes';
import { StudioUvPanel } from './StudioUvPanel';
import { importSources, studioMaterialMime } from './studioGeometry';
import { studioMeshKey } from './studioScene';
import { buildStudioAnimationGroups, buildStudioTextureList, studioMaterialLabels } from './studioOutlinerModel';
import { describeStudioTextures, isImageFile, isModelFile } from './studioTextures';
import { readStudioLayout, storeStudioLayout, clampStudioSize, STUDIO_LAYOUT_LIMITS } from './studioLayout';
import { DEMO_ARCHIVE_NAME, useStudioSession, type StudioOpenFocus, type StudioTrackBridge } from './useStudioSession';
import './studio.css';
import { ModelPortDialog } from '../model/ModelPortDialog';
import { isPortFile, modelFiles, type PortRequest } from '../model/modelPort';

export interface ModelStudioProps {
  /** Closes the studio and returns to the track editor with its state untouched. */
  onClose: () => void;
  /** Set when the studio was opened on an archive that belongs to the loaded track. */
  trackBridge: StudioTrackBridge | null;
  /** "Save to My Assets": the content browser's custom model library. */
  onSaveToAssets?: (fileName: string, bytes: Uint8Array) => Promise<unknown>;
  /** Opened as soon as the studio mounts, when the caller already has bytes for it. */
  initialOpen?: { fileName: string; bytes: Uint8Array } | null;
  initialMaterial?: StudioOpenFocus | null;
}

const DOCK_COLLAPSED_HEIGHT = 34;

/**
 * The Model Studio: a full-window asset editor shaped like Unreal's Static Mesh editor. Materials,
 * Textures and Animations on the left, the viewport filling the centre (the shader graph splits it
 * only when asked for), Details on the right, one undo stack for everything.
 */
export function ModelStudio({ onClose, trackBridge, onSaveToAssets, initialOpen = null, initialMaterial = null }: ModelStudioProps) {
  const toast = useToast();
  const session = useStudioSession({ toast, trackBridge });
  const [layout, setLayout] = useState(readStudioLayout);
  const [resizing, setResizing] = useState<'left' | 'details' | 'graph' | null>(null);
  const [graphOpen, setGraphOpen] = useState(false);
  const [dockTab, setDockTab] = useState<MaterialDockTab>('graph');
  const [dragKind, setDragKind] = useState<'model' | null>(null);
  const [imageOverViewport, setImageOverViewport] = useState(false);
  const [materialDrag, setMaterialDrag] = useState(false);
  const [importing, setImporting] = useState<StudioImportChoice | null>(null);
  const [port, setPort] = useState<(PortRequest & { merge: boolean }) | null>(null);
  const [tool, setTool] = useState<'uv' | 'keys' | 'bones' | null>(null);
  const importInput = useRef<HTMLInputElement | null>(null);
  /** "Copy look to other materials": the materials ticked in the dialog, or null when it is closed. */
  const [copyTargets, setCopyTargets] = useState<ReadonlySet<string> | null>(null);
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);
  const viewportApiRef = useRef<StudioViewportApi | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const centerRef = useRef<HTMLDivElement | null>(null);
  const openedInitialRef = useRef(false);
  const linkedTrack = session.doc?.origin ? trackBridge : null;
  const materialEditor = initialMaterial !== null && linkedTrack !== null;

  const updateLayout = useCallback((patch: Partial<typeof layout>) => {
    setLayout((current) => {
      const next = { ...current, ...patch };
      storeStudioLayout(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (openedInitialRef.current) return;
    openedInitialRef.current = true;
    if (initialOpen) void session.openBytes(initialOpen.fileName, initialOpen.bytes, trackBridge?.origin ?? null, false, initialMaterial);
    else void session.openDemo();
    // Runs once: the studio always opens with something on screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setGraphOpen(false);
    setTool(null);
    setImporting(null);
    setDockTab('graph');
    setCopyTargets(null);
  }, [session.doc?.sourceBytes]);

  useEffect(() => {
    if (session.selectedTexture || session.instance?.link) setGraphOpen(false);
  }, [session.selectedTexture, session.instance?.link]);

  useEffect(() => {
    if (!graphOpen) session.setPreviewNodeId(null);
    if (graphOpen) setTool(null);
  }, [graphOpen, session.setPreviewNodeId]);

  useEffect(() => {
    if ((tool !== 'bones' && session.selectedTexture) || (tool === 'uv' && !session.selectedMesh) || (tool === 'keys' && session.instance?.link)) setTool(null);
  }, [session.selectedTexture, session.selectedMesh, session.instance?.link, tool]);

  function toggleTool(next: 'uv' | 'keys' | 'bones') {
    setGraphOpen(false);
    if (next !== 'uv' && tool !== next) session.setTransport({ ...session.transport, playing: false, frame: Math.round(session.transport.frame) });
    setTool(tool === next ? null : next);
  }

  // ------------------------------------------------------------------ derived

  const sources = useMemo<StudioTextureSources>(() => {
    const out: StudioTextureSources = new Map();
    for (const file of session.doc?.brresFiles ?? []) out.set(file.path, { bytes: file.bytes, textures: describeStudioTextures(file.bytes, session.materials[file.path] ?? null) });
    return out;
  }, [session.doc, session.materials]);

  const clips = useMemo(() => buildStudioAnimationGroups(session.archives).clips, [session.archives]);
  const activeClip = clips.find(clip => clip.enabled);
  // The transport shows while something plays or a clip can be picked; a file whose animations
  // are all off has them in the Animations tab instead.
  const animates = clips.length > 0 || session.timelineDuration > 0;

  const materialSummary = useMemo<GxMaterialSummary | null>(() => {
    const ref = session.selectedRef;
    if (!ref || !session.materialSummary) return null;
    return session.materialSummary.models.find((model) => model.modelName === ref.modelName)?.materials.find((material) => material.materialName === ref.materialName) ?? null;
  }, [session.materialSummary, session.selectedRef]);

  const archiveBytes = useMemo(() => session.doc?.brresFiles.find((file) => file.path === session.selectedRef?.archivePath)?.bytes ?? null, [session.doc, session.selectedRef]);

  const issues = useMemo(
    () => (session.library && session.materialDoc ? session.library.collectMaterialIssues(session.materialDoc) : []),
    [session.library, session.materialDoc],
  );

  /** Every other material in the open file, for "Copy look to other materials". */
  const copyCandidates = useMemo(() => {
    const selected = session.selectedRef;
    if (!selected) return [];
    return session.archives.flatMap((archive) =>
      (archive.materials?.models ?? []).flatMap((model) =>
        model.materials
          .map((material) => ({ archivePath: archive.archivePath, modelName: model.modelName, materialName: material.materialName }))
          .filter((ref) => materialRefKey(ref) !== materialRefKey(selected)),
      ),
    );
  }, [session.archives, session.selectedRef]);

  const materialLabels = useMemo(() => studioMaterialLabels(session.archives), [session.archives]);
  const labelForMaterial = (ref: GxMaterialRef) => materialLabels.get(materialRefKey(ref)) ?? ref.materialName;
  const textureEntry = useMemo(() => {
    const picked = session.selectedTexture;
    if (!picked) return null;
    return buildStudioTextureList(session.archives).find((entry) => entry.archivePath === picked.archivePath && entry.texture.name === picked.name);
  }, [session.archives, session.selectedTexture]);

  // ------------------------------------------------------------------ graph selection

  // What is selected in the shader graph decides what Details shows while the graph is open.
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [selectionRequest, setSelectionRequest] = useState<{ nodeIds: string[]; key: number } | null>(null);
  const selectionKeyRef = useRef(0);
  const materialKey = session.selectedRef ? materialRefKey(session.selectedRef) : '';
  useEffect(() => {
    setSelectedNodeIds([]);
    setSelectionRequest(null);
  }, [materialKey]);
  useEffect(() => {
    if (!graphOpen) {
      setSelectedNodeIds([]);
      setSelectionRequest(null);
    }
  }, [graphOpen]);

  const requestNodeSelection = useCallback((nodeIds: string[]) => {
    setSelectedNodeIds(nodeIds);
    selectionKeyRef.current += 1;
    setSelectionRequest({ nodeIds, key: selectionKeyRef.current });
    if (nodeIds.length > 0) {
      setGraphOpen(true);
      setDockTab('graph');
    }
  }, []);

  /** A node edited in Details: one graph edit (a whole drag is one), previewed like any other. */
  const changeNode = useNodeChange(session.graph, session.setGraph);

  // ------------------------------------------------------------------ actions

  const frameSelection = useCallback(() => {
    const mesh = session.selectedMeshes[0];
    if (mesh && session.selectedTexture === null) viewportApiRef.current?.frameMesh(mesh);
    else viewportApiRef.current?.frameAll();
  }, [session.selectedMeshes, session.selectedTexture]);

  const pendingSurface = useRef(initialMaterial?.drawOpIndex);
  useEffect(() => {
    if (pendingSurface.current === undefined || !session.selectedMeshes.length || !viewportApiRef.current) return;
    const mesh = session.selectedMeshes.find(mesh => mesh.drawOpIndex === pendingSurface.current
      && mesh.modelName === initialMaterial?.modelName && mesh.materialName === initialMaterial.materialName);
    pendingSurface.current = undefined;
    if (mesh) {
      session.selectMesh(mesh);
      viewportApiRef.current.frameMesh(mesh);
    }
  }, [initialMaterial, session.selectedMeshes, session.selectMesh]);

  // Double-clicking a material selects it and frames it once its meshes are known.
  const pendingFrameRef = useRef<string | null>(null);
  const frameMaterial = useCallback(
    (ref: GxMaterialRef) => {
      pendingFrameRef.current = materialRefKey(ref);
      session.selectMaterial(ref);
    },
    [session],
  );
  useEffect(() => {
    if (pendingFrameRef.current === null || pendingFrameRef.current !== materialKey) return;
    const mesh = session.selectedMeshes[0];
    if (!mesh) return;
    pendingFrameRef.current = null;
    viewportApiRef.current?.frameMesh(mesh);
  }, [materialKey, session.selectedMeshes]);

  const beforeLeaving = useCallback((action: () => void) => {
    if (session.hasUnsavedChanges) setPendingAction(() => action);
    else action();
  }, [session.hasUnsavedChanges]);

  useEffect(() => {
    if (!session.hasUnsavedChanges) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [session.hasUnsavedChanges]);

  const openFiles = useCallback(
    (files: FileList | File[] | null) => {
      const list = Array.from(files ?? []);
      if (list.some(isPortFile)) {
        setPort({ files: list, mode: 'studio', merge: false });
        return;
      }
      const model = list.find(isModelFile) ?? list[0];
      if (!model) return;
      beforeLeaving(() => void session.openFile(model));
    },
    [beforeLeaving, session],
  );

  const exportDocument = useCallback(() => {
    if (!session.doc) return;
    const result = exportStudioDocument(session.doc);
    downloadBytes(result.fileName, result.bytes);
    session.markExported(session.doc);
    session.setStatus(session.doc.dirty ? `Exported ${result.fileName} with your edits.` : `Exported ${result.fileName}, unchanged.`);
  }, [session]);

  const selectedArchivePath = session.selectedTexture?.archivePath ?? session.selectedRef?.archivePath ?? session.doc?.brresFiles[0]?.path ?? null;

  const exportSelectedBrres = useCallback(() => {
    const doc = session.doc;
    if (!doc || !selectedArchivePath) return;
    const result = exportStudioBrres(doc, selectedArchivePath);
    if (!result) return;
    downloadBytes(result.fileName, result.bytes);
    session.setStatus(`Exported ${result.fileName}.`);
  }, [selectedArchivePath, session]);

  const saveToAssets = useCallback(async () => {
    const doc = session.doc;
    if (!doc || !selectedArchivePath || !onSaveToAssets) return;
    const result = exportStudioBrres(doc, selectedArchivePath);
    if (!result) return;
    try {
      await onSaveToAssets(result.fileName, result.bytes);
      session.setStatus(`Saved ${result.fileName} to My Assets, ready to place in a track.`);
    } catch (error) {
      session.setStatus(error instanceof Error ? error.message : String(error));
    }
  }, [onSaveToAssets, selectedArchivePath, session]);

  const toggleGraph = useCallback(() => {
    session.selectTexture(null);
    setGraphOpen((open) => !open);
  }, [session.selectTexture]);

  // ------------------------------------------------------------------ keyboard

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target instanceof HTMLElement && (target.isContentEditable || target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLInputElement && ['text', 'search', 'number', 'url', 'email', 'password'].includes(target.type)));
      if (copyTargets || pendingAction || importing || port) return;
      const ctrl = event.ctrlKey || event.metaKey;
      if (ctrl && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (!event.repeat) exportDocument();
        return;
      }
      if (typing) return;
      if (ctrl && (event.key === 'o' || event.key === 'O')) {
        event.preventDefault();
        fileInputRef.current?.click();
        return;
      }
      // One history: the graph's own Ctrl+Z never sees the key, the studio's stack takes it.
      if (ctrl && (event.key === 'z' || event.key === 'Z' || event.key === 'y' || event.key === 'Y')) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'y' || event.key === 'Y' || event.shiftKey) session.redo();
        else session.undo();
        return;
      }
      if (ctrl || event.altKey || target instanceof HTMLInputElement || target instanceof HTMLSelectElement) return;
      const inGraph = target instanceof Element && target.closest('.materialDock') !== null;
      if (inGraph || document.querySelector('.uiMenu, .uiPopover')) return;
      if (event.key === 'f' || event.key === 'F') {
        event.preventDefault();
        frameSelection();
      } else if (event.key === ' ' && animates && !(target instanceof HTMLButtonElement)) {
        event.preventDefault();
        session.setTransport(toggleTransportPlaying(session.transport, session.timelineDuration));
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [animates, copyTargets, exportDocument, frameSelection, importing, pendingAction, port, session]);

  // ------------------------------------------------------------------ dev hook

  // `window.__mkwStudio` is what `scripts/studio-probe.mjs` drives: enough to open a file, read
  // what is loaded, drive selection, textures and the transport, and sample the rendered pixels.
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const selectedNodeIdsRef = useRef(selectedNodeIds);
  selectedNodeIdsRef.current = selectedNodeIds;
  const requestNodeSelectionRef = useRef(requestNodeSelection);
  requestNodeSelectionRef.current = requestNodeSelection;
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const hook = {
      ready: () => sessionRef.current.doc !== null && viewportApiRef.current !== null,
      document: () => {
        const doc = sessionRef.current.doc;
        return doc === null
          ? null
          : { fileName: doc.fileName, kind: doc.kind, dirty: doc.dirty, origin: doc.origin, brresFiles: doc.brresFiles.map((file) => ({ path: file.path, label: file.label, size: file.bytes.byteLength })) };
      },
      archives: () =>
        sessionRef.current.archives.map((archive) => ({
          archivePath: archive.archivePath,
          label: archive.label,
          visible: archive.visible,
          models: archive.models.map((model) => ({ modelName: model.modelName, visible: model.visible, materialCount: model.materialCount })),
          materialCount: archive.materials?.models.reduce((sum, model) => sum + model.materials.length, 0) ?? 0,
          textures: (archive.materials?.textures ?? []).map((texture) => ({ name: texture.name, width: texture.width, height: texture.height, format: texture.format })),
          animations: archive.animations.map((animation) => ({ kind: animation.kind, name: animation.name, duration: animation.duration, enabled: animation.enabled })),
        })),
      openDemo: () => sessionRef.current.openDemo(),
      openUrl: async (url: string, fileName?: string, focus?: StudioOpenFocus) => {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`${url} could not be fetched (${response.status})`);
        const bytes = new Uint8Array(await response.arrayBuffer());
        await sessionRef.current.openBytes(fileName ?? url.split('/').pop() ?? 'model.szs', bytes, null, false, focus ?? null);
        return bytes.byteLength;
      },
      selectMaterial: (archivePath: string, modelName: string, materialName: string) => sessionRef.current.selectMaterial({ archivePath, modelName, materialName }),
      selectTexture: (archivePath: string, name: string) => sessionRef.current.selectTexture({ archivePath, name }),
      selection: () => sessionRef.current.selectedRef,
      selectedTexture: () => sessionRef.current.selectedTexture,
      materialDoc: () => sessionRef.current.materialDoc,
      updateMaterial: (next: unknown, status?: string) => sessionRef.current.updateMaterial(next as never, { status }),
      meshes: () => sessionRef.current.selectedMeshes,
      selectedMesh: () => sessionRef.current.selectedMesh,
      isolated: () => sessionRef.current.isolated,
      materials: () =>
        sessionRef.current.archives.flatMap((archive) =>
          (archive.materials?.models ?? []).flatMap((model) =>
            model.materials.map((material) => ({ archivePath: archive.archivePath, modelName: model.modelName, materialName: material.materialName, stageCount: material.stageCount })),
          ),
        ),
      graph: () => {
        const graph = sessionRef.current.graph;
        return graph === null
          ? null
          : {
              nodes: graph.nodes.map((node) => ({ id: node.id, type: node.type })),
              edges: graph.edges.length,
              rawStages: graph.nodes.filter((node) => node.type === 'rawStage').length,
            };
      },
      presets: () => sessionRef.current.library?.SHADER_GRAPH_PRESETS.map((preset) => ({ id: preset.id, title: preset.title })) ?? [],
      applyPreset: (id: string) => sessionRef.current.applyPreset(id),
      selectedNodes: () => selectedNodeIdsRef.current,
      selectNodes: (nodeIds: string[]) => requestNodeSelectionRef.current(nodeIds),
      setGraphNode: (nodeId: string, patch: Record<string, unknown>) => {
        const graph = sessionRef.current.graph;
        if (!graph || !graph.nodes.some((node) => node.id === nodeId)) return false;
        sessionRef.current.setGraph({ ...graph, nodes: graph.nodes.map((node) => (node.id === nodeId ? ({ ...node, ...patch } as typeof node) : node)) });
        return true;
      },
      replaceTextureFromUrl: async (archivePath: string, name: string, url: string, size?: { width: number; height: number }) => {
        const blob = await (await fetch(url)).blob();
        return sessionRef.current.replaceTexture(archivePath, name, new File([blob], url.split('/').pop() ?? 'image.png', { type: blob.type }), size);
      },
      toggleAnimation: (archivePath: string, kind: string, name: string, enabled: boolean) => sessionRef.current.toggleAnimation(archivePath, kind, name, enabled),
      playClip: (archivePath: string, name: string) => sessionRef.current.playClip(archivePath, name),
      transport: () => sessionRef.current.transport,
      setTransport: (next: unknown) => sessionRef.current.setTransport({ ...sessionRef.current.transport, ...(next as object) }),
      duration: () => sessionRef.current.timelineDuration,
      poseSignature: () => sessionRef.current.poseSignature(),
      undo: () => sessionRef.current.undo(),
      redo: () => sessionRef.current.redo(),
      history: () => sessionRef.current.historyState,
      status: () => sessionRef.current.status,
      exportBytes: () => {
        const doc = sessionRef.current.doc;
        if (!doc) return null;
        const result = exportStudioDocument(doc);
        return { fileName: result.fileName, length: result.bytes.byteLength, hash: fnv1a(result.bytes) };
      },
      reopenExport: async () => {
        const doc = sessionRef.current.doc;
        if (!doc) return false;
        const result = exportStudioDocument(doc);
        await sessionRef.current.openBytes(result.fileName, result.bytes, null, false);
        return true;
      },
      samplePixels: (box?: { x: number; y: number; width: number; height: number }) => viewportApiRef.current?.samplePixels(box) ?? null,
      capture: () => viewportApiRef.current?.capture() ?? null,
      frameAll: () => viewportApiRef.current?.frameAll(),
      camera: () => viewportApiRef.current?.getCamera() ?? null,
      orbit: (yaw: number, pitch: number) => viewportApiRef.current?.orbit(yaw, pitch),
      zoom: (factor: number) => viewportApiRef.current?.zoom(factor),
      close: onClose,
    };
    (window as unknown as { __mkwStudio?: unknown }).__mkwStudio = hook;
    return () => {
      delete (window as unknown as { __mkwStudio?: unknown }).__mkwStudio;
    };
  }, [onClose]);

  // ------------------------------------------------------------------ resizing

  const beginResize = useCallback(
    (which: 'left' | 'details' | 'graph', event: ReactPointerEvent<HTMLElement>) => {
      event.preventDefault();
      const start = which === 'graph' ? event.clientY : event.clientX;
      const startSize = which === 'left' ? layout.leftWidth : which === 'details' ? layout.detailsWidth : layout.graphHeight;
      const maxGraph = Math.max(STUDIO_LAYOUT_LIMITS.graph.min, (centerRef.current?.clientHeight ?? 800) - 160);
      let latest = startSize;
      setResizing(which);
      const move = (moveEvent: PointerEvent) => {
        const delta = (which === 'graph' ? moveEvent.clientY : moveEvent.clientX) - start;
        const raw = which === 'left' ? startSize + delta : startSize - delta;
        latest = which === 'graph' ? Math.min(maxGraph, clampStudioSize('graph', raw)) : clampStudioSize(which, raw);
        setLayout((current) => ({ ...current, [which === 'left' ? 'leftWidth' : which === 'details' ? 'detailsWidth' : 'graphHeight']: latest }));
      };
      const up = () => {
        setResizing(null);
        updateLayout({ [which === 'left' ? 'leftWidth' : which === 'details' ? 'detailsWidth' : 'graphHeight']: latest });
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        window.removeEventListener('blur', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
      window.addEventListener('blur', up);
    },
    [layout, updateLayout],
  );

  // ------------------------------------------------------------------ drag and drop

  const dragHasFiles = (event: ReactDragEvent<HTMLElement>) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
  const dragIsImage = (event: ReactDragEvent<HTMLElement>) => Array.from(event.dataTransfer?.items ?? []).some((item) => item.kind === 'file' && item.type.startsWith('image/'));

  function handleRootDrop(event: ReactDragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    setDragKind(null);
    setImageOverViewport(false);
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.some(isPortFile)) {
      setPort({ files, mode: 'studio', merge: !!linkedTrack });
      return;
    }
    const model = files.find(isModelFile);
    if (model) {
      void openFiles([model]);
      return;
    }
    const image = files.find(isImageFile);
    if (image) session.setStatus('Drop an image on a part of the model to put it on that part, or on a texture in the Textures tab.');
  }

  function handleViewportDragOver(event: ReactDragEvent<HTMLDivElement>) {
    const material = event.dataTransfer.types.includes(studioMaterialMime);
    if (!material && !dragIsImage(event)) return;
    setMaterialDrag(material);
    event.preventDefault();
    event.stopPropagation();
    setImageOverViewport(true);
    const pick = viewportApiRef.current?.pickAt(event.clientX, event.clientY) ?? null;
    session.setHoveredMesh(pick);
  }

  function handleViewportDrop(event: ReactDragEvent<HTMLDivElement>) {
    const image = Array.from(event.dataTransfer?.files ?? []).find(isImageFile);
    const material = event.dataTransfer.getData(studioMaterialMime);
    if (!image && !material) return;
    event.preventDefault();
    event.stopPropagation();
    setImageOverViewport(false);
    setDragKind(null);
    const pick = viewportApiRef.current?.pickAt(event.clientX, event.clientY) ?? null;
    if (!pick) {
      session.setStatus('Drop onto a visible mesh.');
      return;
    }
    if (material) {
      try {
        const source = JSON.parse(material);
        const ref = [session.selectedRef, ...copyCandidates].find(candidate => candidate &&
          candidate.archivePath === source.archivePath && candidate.modelName === source.modelName && candidate.materialName === source.materialName);
        if (ref) session.assignMaterial(pick, ref);
        else session.setStatus('Choose a material in the open file.');
      } catch {
        session.setStatus('Choose a material in the open file.');
      }
      return;
    }
    if (!image) return;
    const ref = { archivePath: pick.archivePath, modelName: pick.modelName, materialName: pick.materialName };
    session.selectMesh(pick);
    void session.replaceMaterialTexture(ref, image);
  }

  async function importFile(file?: File) {
    if (!file || !session.doc) return;
    try {
      const sources = importSources(openStudioDocument(file.name, new Uint8Array(await file.arrayBuffer())));
      const targets = importSources(session.doc);
      if (!sources.length || !targets.length) throw new Error('Both files need a model with geometry.');
      setImporting({ sources, targets });
    } catch (reason) {
      toast.showToast({ tone: 'error', title: 'Could not import geometry', detail: String(reason) });
    }
  }

  // ------------------------------------------------------------------ header

  const openSections: MenuSection[] = [
    {
      id: 'open',
      items: [
        { id: 'file', label: 'Open file…', icon: <FolderOpen size={14} />, shortcut: 'Ctrl+O', onSelect: () => fileInputRef.current?.click() },
        { id: 'import', label: 'Import geometry…', icon: <Boxes size={14} />, disabled: !session.doc, onSelect: () => importInput.current?.click() },
        { id: 'demo', label: 'Demo character', icon: <Sparkles size={14} />, onSelect: () => beforeLeaving(() => void session.openDemo()) },
      ],
    },
    ...(session.recents.length > 0
      ? [
          {
            id: 'recent',
            title: 'Recent',
            items: session.recents.map((entry) => ({
              id: entry.id,
              label: entry.fileName,
              icon: <Clock size={14} />,
              onSelect: () => beforeLeaving(() => void session.openBytes(entry.fileName, entry.bytes, null, false)),
            })),
          },
        ]
      : []),
  ];

  const exportSections: MenuSection[] = [
    {
      id: 'export',
      items: [
        {
          id: 'brres',
          label: 'Export selected model as .brres',
          icon: <Download size={14} />,
          disabled: !selectedArchivePath || session.doc?.kind === 'brres',
          disabledReason: session.doc?.kind === 'brres' ? 'The open file already is a .brres.' : undefined,
          onSelect: exportSelectedBrres,
        },
        ...(onSaveToAssets
          ? [{ id: 'assets', label: 'Save to My Assets', icon: <Library size={14} />, disabled: !selectedArchivePath, onSelect: () => void saveToAssets() }]
          : []),
      ],
    },
  ];

  const docName = session.doc?.fileName ?? 'Model Studio';
  const displayName = docName === DEMO_ARCHIVE_NAME && session.doc?.brresFiles.some(file => file.path === 'Preview/fk_lb_driver_model.brres')
    ? 'Funky Kong · Wario Bike'
    : docName;
  const selectedLabel = session.selectedRef ? labelForMaterial(session.selectedRef) : undefined;
  const undoTip = session.historyState.undoLabel ? `Undo: ${session.historyState.undoLabel}` : 'Undo';
  const redoTip = session.historyState.redoLabel ? `Redo: ${session.historyState.redoLabel}` : 'Redo';

  const leftColumn = layout.leftCollapsed ? 28 : layout.leftWidth;
  const rightColumn = layout.detailsCollapsed ? 28 : layout.detailsWidth;

  return (
    <div
      className={`studioRoot${dragKind ? ' is-dragTarget' : ''}${resizing ? ` is-resizing-${resizing}` : ''}`}
      role="dialog"
      aria-label="Model Studio"
      aria-modal="true"
      onDropCapture={(event) => {
        setDragKind(null);
        setImageOverViewport(false);
        session.setHoveredMesh(null);
        if (Array.from(event.dataTransfer.files).some(file => isModelFile(file) || isPortFile(file))) handleRootDrop(event);
      }}
      onDragOver={(event) => {
        if (!dragHasFiles(event)) return;
        event.preventDefault();
        event.stopPropagation();
        if (!dragIsImage(event)) setDragKind('model');
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node)) return;
        setDragKind(null);
        setImageOverViewport(false);
      }}
      onDrop={handleRootDrop}
    >
      <header className="studioHeader">
        <Button size="sm" variant="ghost" icon={<ArrowLeft size={14} />} onClick={() => beforeLeaving(onClose)} tooltip={trackBridge ? `Back to ${trackBridge.origin.trackName}` : 'Back to the level editor'}>
          Back
        </Button>
        <span className="studioHeaderDivider" aria-hidden="true" />
        <span className="studioHeaderTitle">
          <Boxes size={14} aria-hidden="true" />
          {materialEditor && <span className="studioHeaderKind">Model Studio</span>}
          <strong title={docName}>{materialEditor && selectedLabel ? selectedLabel : displayName}</strong>
          {session.hasUnsavedChanges && <span className="studioDirtyDot" title="Unsaved changes" aria-label="Unsaved changes" />}
          {linkedTrack && <span className="studioHeaderSubtitle">{materialEditor ? docName : linkedTrack.origin.trackName}</span>}
        </span>
        <span className="studioHeaderSpacer" />
        <IconButton tooltip={undoTip} shortcut="Ctrl+Z" size="sm" variant="ghost" icon={<Undo2 size={14} />} disabled={session.historyState.undo === 0} onClick={session.undo} />
        <IconButton tooltip={redoTip} shortcut="Ctrl+Y" size="sm" variant="ghost" icon={<Redo2 size={14} />} disabled={session.historyState.redo === 0} onClick={session.redo} />
        <span className="studioHeaderDivider" aria-hidden="true" />
        <StudioMenuButton icon={<FolderOpen size={14} />} label="Open" menuLabel="Open" sections={openSections} minWidth={240} />
        <Button size="sm" icon={<Workflow size={14} />} active={graphOpen} aria-pressed={graphOpen} disabled={!session.selectedRef || !!session.instance?.link} onClick={toggleGraph} tooltip={session.instance?.link ? 'Open the parent material to edit its graph' : "Show the selected material's node graph under the viewport"}>
          Shader graph
        </Button>
        <span className="studioSplit">
          <Button
            size="sm"
            variant="primary"
            icon={<Download size={14} />}
            disabled={session.doc === null}
            onClick={exportDocument}
            shortcut="Ctrl+S"
            tooltip={session.doc ? `Download ${session.doc.fileName}${session.doc.dirty ? ' with your edits' : ''}` : undefined}
          >
            Export
          </Button>
          <StudioMenuButton variant="primary" menuLabel="Export options" tooltip="More ways to export" sections={exportSections} align="end" minWidth={260} disabled={session.doc === null} className="studioSplitArrow" />
        </span>
        <input ref={importInput} type="file" multiple accept={'.brres,.szs,.u8,.arc,' + modelFiles} className="studioFileInput" aria-label="Import geometry"
          onChange={event => {
            const files = Array.from(event.currentTarget.files ?? []);
            if (files.some(isPortFile)) setPort({ files, mode: 'studio', merge: true });
            else void importFile(files[0]);
            event.currentTarget.value = '';
          }} />
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={'.brres,.szs,.u8,.arc,' + modelFiles}
          className="studioFileInput"
          aria-label="Open a model file"
          onChange={(event) => {
            void openFiles(event.currentTarget.files);
            event.currentTarget.value = '';
          }}
        />
      </header>

      <div className="studioBody" style={{ gridTemplateColumns: `${leftColumn}px minmax(0, 1fr) ${rightColumn}px` }}>
        {layout.leftCollapsed ? (
          <div className="studioRail">
            <IconButton size="sm" variant="ghost" tooltip="Show materials, textures and animations" tooltipSide="right" icon={<PanelLeftOpen size={14} />} onClick={() => updateLayout({ leftCollapsed: false })} />
          </div>
        ) : (
          <div className="studioColumn">
            <StudioLeftPanel
              tab={layout.leftTab}
              onChangeTab={(tab: StudioLeftTab) => {
                if (tab === 'materials') session.selectTexture(null);
                updateLayout({ leftTab: tab });
              }}
              onCollapse={() => updateLayout({ leftCollapsed: true })}
              archives={session.archives}
              materialLabels={materialLabels}
              sources={sources}
              lookBadges={session.lookBadges}
              selectedMaterial={session.selectedRef}
              selectedTexture={session.selectedTexture}
              onSelectMaterial={session.selectMaterial}
              onFrameMaterial={frameMaterial}
              onSelectTexture={session.selectTexture}
              onToggleModel={session.setModelVisible}
              onReplaceTexture={(archivePath, name, file) => void session.replaceTexture(archivePath, name, file)}
              onSaveTexture={(archivePath, name) => void session.exportTexturePng(archivePath, name)}
              onPlayClip={session.playClip}
              onToggleAnimation={session.toggleAnimation}
            />
            <div className="studioResizeHandle is-right" role="separator" aria-orientation="vertical" aria-label="Resize the left panel" onPointerDown={(event) => beginResize('left', event)} />
          </div>
        )}

        <div className="studioCenter" ref={centerRef}>
          <div className={`studioViewportWrap${imageOverViewport ? ' is-imageDrop' : ''}`} onDragOver={handleViewportDragOver} onDrop={handleViewportDrop} onDragLeave={() => setImageOverViewport(false)}>
            <StudioViewport
              cameraSpeed={layout.cameraSpeed}
              frameRequest={session.frameRequest}
              turntable={session.renderSettings.turntable}
              gridVisible={session.renderSettings.grid}
              onSceneChange={session.attachScene}
              onReady={(api) => {
                viewportApiRef.current = api;
              }}
              onPickMesh={(pick, selectMaterial) => {
                if (!pick) return;
                if (selectMaterial) session.selectMaterial({ archivePath: pick.archivePath, modelName: pick.modelName, materialName: pick.materialName });
                else session.selectMesh(pick);
              }}
              onHoverMesh={session.setHoveredMesh}
              overlay={
                <>
                  <StudioViewportChrome
                    cameraSpeed={layout.cameraSpeed}
                    onCameraSpeed={(cameraSpeed) => updateLayout({ cameraSpeed })}
                    settings={session.renderSettings}
                    onChange={session.setRenderSettings}
                    wireframeSupported={session.wireframeSupported}
                    onFrame={frameSelection}
                    frameTooltip={session.selectedMeshes.length > 0 ? 'Frame the selected part' : 'Frame the model'}
                  />
                  {session.selectedRef && session.selectedTexture === null && (
                    <div className="studioViewSelection">
                      {session.selectedMesh ? <>
                        <strong title={session.selectedMesh.shapeName}>{session.selectedMesh.shapeName}</strong>
                        <Button size="sm" variant="ghost" tooltip="Select all meshes using this material" shortcut="Ctrl+click"
                          onClick={() => session.selectMaterial(session.selectedRef)}>Material</Button>
                        <Select label="Assign material to selected mesh" size="sm" value={materialKey}
                          onChange={value => {
                            const next = copyCandidates.find(ref => materialRefKey(ref) === value);
                            if (next && session.selectedMesh) session.assignMaterial(session.selectedMesh, next);
                          }}>
                          <option value={materialKey}>{selectedLabel}</option>
                          {copyCandidates.map(ref => <option key={materialRefKey(ref)} value={materialRefKey(ref)}>{labelForMaterial(ref)}</option>)}
                        </Select>
                      </> : <>
                        <strong title={session.selectedRef.materialName}>{selectedLabel}</strong>
                        <span>{session.selectedMeshes.length} mesh{session.selectedMeshes.length === 1 ? '' : 'es'}</span>
                      </>}
                      <Button size="sm" active={session.isolated} aria-pressed={session.isolated} disabled={!session.selectedMeshes.length}
                        onClick={() => session.setIsolated(!session.isolated)}>{session.isolated ? 'Show all' : 'Isolate'}</Button>
                      {session.selectedMesh && <Button size="sm" active={tool === 'uv'} aria-pressed={tool === 'uv'} onClick={() => toggleTool('uv')}>UVs</Button>}
                      {!session.instance?.link && !!session.materialDoc?.samplers.length && <Button size="sm" active={tool === 'keys'}
                        aria-pressed={tool === 'keys'} onClick={() => toggleTool('keys')} tooltip="Edit texture keyframes">UV keys</Button>}
                    </div>
                  )}
                  {imageOverViewport && <p className="studioViewDropHint">{session.hoveredMesh
                    ? materialDrag ? 'Assign to ' + session.hoveredMesh.shapeName : 'Put the image on ' + labelForMaterial(session.hoveredMesh)
                    : 'Drop on a part of the model'}</p>}
                </>
              }
            />
          </div>

          {tool === 'uv' && session.selectedMesh && archiveBytes &&
            <StudioUvPanel key={studioMeshKey(session.selectedMesh) + ':' + session.textureRevision} bytes={archiveBytes} session={session} sources={sources} />}
          {tool === 'keys' && <StudioKeyframes key={materialKey} session={session} />}
          {tool === 'bones' && activeClip && <BoneKeyframes key={activeClip.id} session={session} clip={activeClip} />}
          {animates && (
            <StudioTransportBar transport={session.transport} onChange={session.setTransport} duration={session.timelineDuration} clips={clips}
              onPlayClip={session.playClip} keysOpen={tool === 'bones'} onToggleKeys={() => toggleTool('bones')} />
          )}

          {graphOpen && session.selectedRef && (
            <ShaderGraphDock
              open
              height={layout.graphHeight}
              collapsedHeight={DOCK_COLLAPSED_HEIGHT}
              resizing={resizing === 'graph'}
              onBeginResize={(event) => beginResize('graph', event)}
              onResetSize={() => updateLayout({ graphHeight: STUDIO_LAYOUT_LIMITS.graph.initial })}
              onToggleOpen={() => setGraphOpen(false)}
              tab={dockTab}
              onChangeTab={setDockTab}
              materialRef={session.selectedRef}
              doc={session.materialDoc}
              graph={session.graph}
              compiled={session.compiled}
              graphDrivesMaterial={session.graphDrivesMaterial}
              presets={session.library?.SHADER_GRAPH_PRESETS ?? []}
              hideHistory
              hidePlayback
              onUndo={session.undo}
              onRedo={session.redo}
              textures={session.materialSummary?.textures ?? []}
              archivePath={session.selectedRef.archivePath}
              archiveBytes={archiveBytes}
              onChangeGraph={session.setGraph}
              onResetFromStages={session.resetGraphFromStages}
              onConvertRawStages={session.convertRawStages}
              rawStagesConvertible={session.rawStagesConvertible}
              onApplyPreset={(id) => {
                requestNodeSelection([]);
                session.setPreviewNodeId(null);
                session.applyPreset(id);
              }}
              onAutoLayout={session.runAutoLayout}
              onChangeDoc={session.updateMaterial}
              onSelectionChange={setSelectedNodeIds}
              selectionRequest={selectionRequest}
              onPreviewNode={session.setPreviewNodeId}
              previewNodeId={session.previewNodeId}
              onStatus={session.setStatus}
            />
          )}
        </div>

        {layout.detailsCollapsed ? (
          <div className="studioRail">
            <IconButton size="sm" variant="ghost" tooltip="Show Details" tooltipSide="left" icon={<PanelRightOpen size={14} />} onClick={() => updateLayout({ detailsCollapsed: false })} />
          </div>
        ) : (
          <aside className="studioDetails studioColumn" aria-label="Details">
            <div className="studioResizeHandle is-left" role="separator" aria-orientation="vertical" aria-label="Resize Details" onPointerDown={(event) => beginResize('details', event)} />
            <Tabs
              label="Details"
              variant="dock"
              value="details"
              onChange={() => undefined}
              options={[{ value: 'details', label: 'Details' }]}
              actions={<IconButton size="sm" variant="ghost" tooltip="Hide Details" icon={<PanelRightClose size={14} />} onClick={() => updateLayout({ detailsCollapsed: true })} />}
            />
            <div className="studioDetailsBody">
              {session.doc === null ? null : session.selectedTexture ? (
                <StudioTextureDetails
                  key={JSON.stringify(session.selectedTexture)}
                  texture={session.selectedTexture}
                  sources={sources}
                  label={textureEntry?.label ?? session.selectedTexture.name}
                  usedBy={textureEntry?.usedBy ?? []}
                  labelForMaterial={labelForMaterial}
                  onSelectMaterial={(ref) => {
                    session.selectMaterial(ref);
                    updateLayout({ leftTab: 'materials' });
                  }}
                  onReplace={(file, size) => {
                    const picked = session.selectedTexture;
                    if (picked) void session.replaceTexture(picked.archivePath, picked.name, file, size);
                  }}
                  onSave={() => {
                    const picked = session.selectedTexture;
                    if (picked) void session.exportTexturePng(picked.archivePath, picked.name);
                  }}
                />
              ) : (
                <MaterialInspector
                  key={materialKey}
                  instance={session.instance}
                  onFrameGeometry={session.selectedMeshes.length ? () => viewportApiRef.current?.frameMesh(session.selectedMeshes[0]) : undefined}
                  materialRef={session.selectedRef}
                  displayName={selectedLabel}
                  doc={session.materialDoc}
                  issues={issues}
                  summary={materialSummary}
                  textures={session.materialSummary?.textures ?? []}
                  archivePath={session.selectedRef?.archivePath ?? ''}
                  archiveBytes={archiveBytes}
                  meshCount={session.selectedMeshes.length}
                  onChange={session.updateMaterial}
                  hasTrack
                  graph={session.graph}
                  selectedNodeIds={graphOpen ? selectedNodeIds : []}
                  onSelectNodes={requestNodeSelection}
                  onChangeNode={changeNode}
                  onChangeGraph={session.setGraph}
                  compiled={session.compiled}
                  animations={session.materialAnims}
                  onEdit={session.applyEdit}
                  onEditShaderGraph={() => {
                    setGraphOpen(true);
                    setDockTab('graph');
                  }}
                  onReplaceTexture={(name, file) => (session.selectedRef ? session.replaceTexture(session.selectedRef.archivePath, name, file) : false)}
                  onSaveTexture={(name) => {
                    if (session.selectedRef) void session.exportTexturePng(session.selectedRef.archivePath, name);
                  }}
                  textureRevision={session.textureRevision}
                  onResetMaterial={session.resetMaterial}
                  onCopyLook={copyCandidates.length > 0 ? () => setCopyTargets(new Set()) : undefined}
                />
              )}
            </div>
          </aside>
        )}
      </div>

      <div className="studioStatusBar" role="status">
        <span className="studioStatusText">{session.status}</span>
        <span className="studioStatusSpacer" />
        {linkedTrack && <span className="studioStatusHint">Edits go into {linkedTrack.origin.trackName}</span>}
      </div>

      {port && <ModelPortDialog request={port} close={() => setPort(null)} apply={async ({ name, bytes }) => {
        if (port.merge) await importFile(new File([bytes.slice()], name));
        else beforeLeaving(() => void session.openBytes(name, bytes));
      }} />}
      {importing && <StudioImport models={importing} session={session} close={() => setImporting(null)} />}
      {pendingAction && (
        <ConfirmDialog
          title="Export your changes?"
          confirmLabel="Export and continue"
          cancelLabel="Keep editing"
          extraLabel="Discard"
          onCancel={() => setPendingAction(null)}
          onExtra={() => { setPendingAction(null); pendingAction(); }}
          onConfirm={() => { exportDocument(); setPendingAction(null); pendingAction(); }}
        >
          You have edits to {displayName} that you haven’t exported.
        </ConfirmDialog>
      )}
      {copyTargets && session.selectedRef && (
        <ConfirmDialog
          title={`Copy the look of ${selectedLabel}`}
          confirmLabel={copyTargets.size > 0 ? `Copy to ${copyTargets.size}` : 'Copy'}
          onCancel={() => setCopyTargets(null)}
          onConfirm={() => {
            const targets = copyCandidates.filter((ref) => copyTargets.has(materialRefKey(ref)));
            setCopyTargets(null);
            session.copyLookTo(targets);
          }}
        >
          <span className="studioCopyList">
            {copyCandidates.map((ref) => {
              const key = materialRefKey(ref);
              return (
                <label key={key} className="studioCopyItem" title={ref.archivePath}>
                  <input
                    type="checkbox"
                    checked={copyTargets.has(key)}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setCopyTargets((current) => {
                        const next = new Set(current ?? []);
                        if (checked) next.add(key);
                        else next.delete(key);
                        return next;
                      });
                    }}
                  />
                  <span className="studioRowLabel" title={ref.materialName}>{labelForMaterial(ref)}</span>
                  <span className="studioRowDetail">{ref.modelName}</span>
                </label>
              );
            })}
          </span>
        </ConfirmDialog>
      )}

      {session.loading && <LoadingOverlay title="Opening" detail="Reading the file and uploading its textures." />}
    </div>
  );
}

/** FNV-1a over the exported bytes: the probes compare exports without shipping them over CDP. */
function fnv1a(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}
