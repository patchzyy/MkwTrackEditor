import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { CompiledShader, GxArchiveMaterials, GxMaterialAnimDoc, GxMaterialDoc, GxMaterialRef } from '../../lib/gxMaterial';
import type { CommonResourceArchive } from '../../lib/objflow';
import type { SurfacePick } from '../../lib/surfacePick';
import { drawOpRemapper, ensureTrackLocalArchive, findTrackArchiveEntry, remapDrawOpIndices, replaceArchiveFile, resolveArchiveBytes, type TrackDocument } from '../../lib/track';
import { useToast } from '../components';
import { animDocEquals, writeMaterialState } from '../material/materialCommit';
import { instancesReady, materialInstances, resolveInstance, restoreInstances, writeInstances, type InstanceControls, type InstanceLink } from '../material/instances';
import type { MaterialEdit } from '../material/looks';
import type { ImportedTexture } from '../material/MaterialInspector';
import { loadMaterialLibrary, type GxMaterialLibrary } from '../material/materialLibrary';
import { archiveKey, materialRefKey } from '../material/materialOutlinerModel';
import { toSceneArchivePath, type MaterialRendererScene } from '../material/materialScene';
import { useIdleCommit } from '../material/useIdleCommit';
import type { useEditorHistory } from './useEditorHistory';
import type { EditorSelection } from './useSelection';

/** A material whose edits are in Details but not yet in the track or the viewport. */
interface DirtyMaterial {
  graph?: MaterialEdit['graph'];
  instance?: InstanceLink;
  ref: GxMaterialRef;
  doc: GxMaterialDoc;
  animations: GxMaterialAnimDoc | null;
  /** Textures the edit needs added to the archive first (a look's reflection map). */
  textures: ImportedTexture[];
}

export interface MaterialEditingContext {
  track: TrackDocument | null;
  trackRef: MutableRefObject<TrackDocument | null>;
  history: ReturnType<typeof useEditorHistory>;
  selection: EditorSelection;
  setStatus: Dispatch<SetStateAction<string>>;
  commonArchive: CommonResourceArchive | null;
  refreshScene: () => void;
  sceneRefreshing: boolean;
  sceneRef: MutableRefObject<MaterialRendererScene | null>;
  /** The surface whose material Details edits, or null. Placed models are never edited here. */
  pick: SurfacePick | null;
  onMoveDrawOp?: (index: number) => void;
}

/**
 * Quick material edits in Details: the clicked surface's material decoded into a document, edited
 * at once in the panel, and written into the track (one undo step per burst) and hot-swapped into
 * the viewport when the author pauses, falling back to a scene rebuild when a swap cannot apply.
 * Undo, Export, the menus and picking another surface all flush the pause first. The shader graph
 * lives in the full-window material editor; this only edits the material itself.
 */
export function useMaterialEditing(ctx: MaterialEditingContext) {
  const { track, setStatus, commonArchive, sceneRefreshing, sceneRef, pick } = ctx;
  const toast = useToast();
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  const [library, setLibrary] = useState<GxMaterialLibrary | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const libraryRef = useRef(library);
  libraryRef.current = library;

  // The track's own spelling of the archive path, so the same material is never two keys.
  const selectedRef = useMemo<GxMaterialRef | null>(() => {
    if (!pick || pick.kind === 'placed' || !pick.materialName) return null;
    const archivePath = (track && findTrackArchiveEntry(track, pick.archivePath)?.path) || pick.archivePath;
    return { archivePath, modelName: pick.modelName, materialName: pick.materialName };
    // Only the identity of the material matters, not the rest of the pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick?.kind, pick?.archivePath, pick?.modelName, pick?.materialName, track?.fileName]);
  const selectedKey = selectedRef ? materialRefKey(selectedRef) : null;

  const [archives, setArchives] = useState<Record<string, GxArchiveMaterials>>({});
  const pinnedBytesRef = useRef(new Map<string, Uint8Array>());
  const [docs, setDocs] = useState<Record<string, GxMaterialDoc>>({});
  const [anims, setAnims] = useState<Record<string, GxMaterialAnimDoc | null>>({});
  /** The documents that go with each version of the track, so undo and redo never re-decode. */
  const docsByTrackRef = useRef(new WeakMap<TrackDocument, Record<string, GxMaterialDoc>>());
  const animsByTrackRef = useRef(new WeakMap<TrackDocument, Record<string, GxMaterialAnimDoc | null>>());
  const warnedRef = useRef(new Set<string>());

  const bytesFor = useCallback(
    (path: string): Uint8Array | null => {
      if (!track) return null;
      return resolveArchiveBytes(track, commonArchive, path)?.bytes ?? null;
    },
    [commonArchive, track],
  );

  const doc = selectedKey ? (docs[selectedKey] ?? null) : null;

  // The library is loaded the first time a material is picked.
  useEffect(() => {
    if (!selectedRef || library !== null || libraryError !== null) return;
    let cancelled = false;
    void loadMaterialLibrary().then(
      (module) => {
        if (!cancelled) setLibrary(module);
      },
      (error: unknown) => {
        if (!cancelled) setLibraryError(error instanceof Error ? error.message : String(error));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [library, libraryError, selectedRef]);

  // ------------------------------------------------------------------ the idle commit

  const dirtyRef = useRef(new Map<string, DirtyMaterial>());
  const baselineDocsRef = useRef<Record<string, GxMaterialDoc>>({});
  const docsRef = useRef(docs);
  docsRef.current = docs;
  const baselineAnimsRef = useRef<Record<string, GxMaterialAnimDoc | null>>({});
  const animsRef = useRef(anims);
  animsRef.current = anims;
  const refsByKeyRef = useRef(new Map<string, GxMaterialRef>());
  const refreshWantedRef = useRef(false);

  const surfaceWarnings = useCallback(
    (warnings: readonly string[]) => {
      for (const message of warnings) {
        if (warnedRef.current.has(message)) continue;
        warnedRef.current.add(message);
        toast.showToast({ tone: 'warning', title: 'Material', detail: message });
      }
    },
    [toast],
  );

  const pushToRenderer = useCallback(
    (ref: GxMaterialRef, bytes: Uint8Array, animationsChanged: boolean): boolean => {
      const scene = sceneRef.current;
      const archivePath = toSceneArchivePath(ref.archivePath);
      const material = scene?.reloadEditorMaterial?.(archivePath, ref.modelName, ref.materialName, bytes) ?? false;
      const moving = !animationsChanged || (scene?.reloadEditorAnimations?.(archivePath, bytes) ?? false);
      return material && moving;
    },
    [sceneRef],
  );

  const requestRefresh = useCallback(() => {
    refreshWantedRef.current = true;
    if (ctxRef.current.sceneRefreshing || !ctxRef.current.trackRef.current) return;
    refreshWantedRef.current = false;
    ctxRef.current.refreshScene();
  }, []);

  useEffect(() => {
    if (!sceneRefreshing && refreshWantedRef.current) requestRefresh();
  }, [requestRefresh, sceneRefreshing]);

  const commitPending = () => {
    const lib = libraryRef.current;
    const { trackRef, commonArchive: common, history: historyApi, selection: selectionApi } = ctxRef.current;
    const entries = [...dirtyRef.current.values()];
    dirtyRef.current.clear();
    const base = trackRef.current;
    if (entries.length === 0 || !lib || !base) {
      if (refreshWantedRef.current) requestRefresh();
      return;
    }

    let nextTrack: TrackDocument = base;
    let passChanged = false;
    const active = ctxRef.current.pick;
    let activeIndex = active?.drawOpIndex;
    let meshes = selectionApi.stateRef.current.meshes;
    const swaps: Array<{ ref: GxMaterialRef; bytes: Uint8Array; animationsChanged: boolean; textures: ImportedTexture[] }> = [];
    const copied: string[] = [];
    let workingDocs = docsRef.current;
    let workingAnims = animsRef.current;
    const baseline = baselineDocsRef.current;
    const baselineAnims = baselineAnimsRef.current;

    for (const entry of entries) {
      const key = materialRefKey(entry.ref);
      try {
        const local = ensureTrackLocalArchive(nextTrack, common, entry.ref.archivePath);
        const file = findTrackArchiveEntry(local.track, local.path);
        if (!file?.data) throw new Error(`The track has no ${entry.ref.archivePath} to write into.`);
        const animationsChanged = !animDocEquals(entry.animations, baselineAnims[key] ?? null);
        let archiveData = file.data;
        for (const texture of entry.textures) archiveData = lib.addTexture(archiveData, { ...texture, format: texture.format as never });
        const result = writeMaterialState(lib, archiveData, { ...entry.ref, archivePath: local.path }, entry.doc, entry.animations, animationsChanged);
        const family = writeInstances(lib, file.data, result.brres, entry.ref, entry.doc, entry.animations, entry.graph, entry.instance, result.indexMap);
        nextTrack = replaceArchiveFile(local.track, local.path, family.brres);
        if (family.indexMap) {
          passChanged = true;
          nextTrack = remapDrawOpIndices(nextTrack, local.path, entry.ref.modelName, family.indexMap);
          meshes = meshes.map(drawOpRemapper(local.path, entry.ref.modelName, family.indexMap));
          if (active && activeIndex !== undefined && active.modelName === entry.ref.modelName && archiveKey(active.archivePath) === archiveKey(entry.ref.archivePath)) {
            activeIndex = family.indexMap[activeIndex] ?? activeIndex;
          }
        }
        for (const child of family.writes) {
          const childKey = materialRefKey(child.ref);
          workingDocs = { ...workingDocs, [childKey]: child.doc };
          workingAnims = { ...workingAnims, [childKey]: child.animations };
          refsByKeyRef.current.set(childKey, child.ref);
          swaps.push({ ref: child.ref, bytes: family.brres, animationsChanged: true, textures: [] });
        }
        surfaceWarnings(family.warnings);
        if (local.copied) copied.push(entry.ref.modelName);
        const written: GxMaterialRef = { archivePath: local.path, modelName: entry.ref.modelName, materialName: entry.ref.materialName };
        swaps.push({ ref: written, bytes: family.brres, animationsChanged: result.animationsMoved, textures: entry.textures });
        refsByKeyRef.current.set(materialRefKey(written), written);
        surfaceWarnings(result.warnings);
      } catch (error) {
        // The edit could not be written, so the working copy goes back to what the track holds.
        if (baseline[key]) workingDocs = { ...workingDocs, [key]: baseline[key] };
        if (key in baselineAnims) workingAnims = { ...workingAnims, [key]: baselineAnims[key] };
        setStatus(`${entry.ref.materialName} could not be saved into the track, so nothing was changed.`);
        toast.showToast({ tone: 'error', title: `${entry.ref.materialName} could not be saved`, detail: error instanceof Error ? error.message : String(error) });
      }
    }

    if (workingDocs !== docsRef.current) {
      docsRef.current = workingDocs;
      setDocs(workingDocs);
    }
    if (workingAnims !== animsRef.current) {
      animsRef.current = workingAnims;
      setAnims(workingAnims);
    }

    if (nextTrack !== base) {
      docsByTrackRef.current.set(base, baseline);
      docsByTrackRef.current.set(nextTrack, workingDocs);
      animsByTrackRef.current.set(base, baselineAnims);
      animsByTrackRef.current.set(nextTrack, workingAnims);
      if (passChanged || swaps.some((swap) => swap.textures.length > 0)) historyApi.applyArchiveChange(nextTrack, requestRefresh, meshes);
      else historyApi.applyEditorChange(nextTrack, selectionApi.selectedIdRef.current, true, selectionApi.selectedIdsRef.current);
    }

    if (passChanged) {
      if (activeIndex !== undefined && activeIndex !== active?.drawOpIndex) ctxRef.current.onMoveDrawOp?.(activeIndex);
      requestRefresh();
      return activeIndex;
    }
    let swapFailed = false;
    for (const swap of swaps) {
      for (const texture of swap.textures) if (!(sceneRef.current?.addEditorTexture?.(texture.name, texture) ?? false)) swapFailed = true;
      if (!pushToRenderer(swap.ref, swap.bytes, swap.animationsChanged)) swapFailed = true;
    }
    if (copied.length > 0) setStatus(`${copied[0]} now uses a track copy of its model.`);
    if (swapFailed) refreshWantedRef.current = true;
    if (refreshWantedRef.current) requestRefresh();
  };

  const idle = useIdleCommit(commitPending);
  const flushPending = idle.flush;
  const cancelPending = idle.cancel;
  const touchPending = idle.touch;

  // Anything about to read or change the track commits first: Ctrl shortcuts, and a press on the
  // menu bar or the main toolbar (Undo, Export, Play...).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey) flushPending();
    };
    const onPointerDown = (event: PointerEvent) => {
      if ((event.target as Element | null)?.closest?.('.shellMenuBar, .shellToolbar')) flushPending();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [flushPending]);

  // Moving to another material writes the edit made on this one first.
  useEffect(() => {
    flushPending();
  }, [flushPending, selectedKey]);

  // A new track invalidates everything read out of the old one.
  useEffect(() => {
    cancelPending();
    dirtyRef.current.clear();
    refreshWantedRef.current = false;
    pinnedBytesRef.current = new Map();
    warnedRef.current = new Set();
    setArchives({});
    setDocs({});
    setAnims({});
  }, [cancelPending, track?.archiveLayout, track?.sourceId, track?.fileName]);

  // The selected material's archive is listed once (it walks the whole BRRES) and pinned.
  useEffect(() => {
    if (!library || !track || !selectedRef) return;
    const key = archiveKey(selectedRef.archivePath);
    if (archives[key] !== undefined) return;
    const bytes = bytesFor(selectedRef.archivePath);
    if (!bytes) return;
    let listing: GxArchiveMaterials;
    try {
      listing = library.listArchiveMaterials(selectedRef.archivePath, bytes);
      pinnedBytesRef.current.set(key, bytes);
    } catch {
      listing = { archivePath: selectedRef.archivePath, models: [], textures: [] };
    }
    setArchives((current) => ({ ...current, [key]: listing }));
  }, [archives, bytesFor, library, selectedRef, track]);

  // Decode on selection, with the material's animations from the same bytes.
  useEffect(() => {
    if (!selectedRef || !library || !selectedKey || docs[selectedKey]) return;
    const bytes = bytesFor(selectedRef.archivePath);
    if (!bytes) return;
    let decoded: GxMaterialDoc;
    try {
      decoded = library.decodeMaterial(bytes, selectedRef.modelName, selectedRef.materialName);
    } catch {
      setStatus(`${selectedRef.materialName} could not be read, so it cannot be edited.`);
      return;
    }
    let decodedAnims: GxMaterialAnimDoc | null = null;
    try {
      decodedAnims = library.decodeMaterialAnimations(bytes, selectedRef.modelName, selectedRef.materialName);
    } catch {
      // Unreadable animations are left exactly as the archive has them.
    }
    setAnims((current) => {
      const next = { ...current, [selectedKey]: decodedAnims };
      if (track) animsByTrackRef.current.set(track, next);
      return next;
    });
    setDocs((current) => {
      const next = { ...current, [selectedKey]: decoded };
      if (track) docsByTrackRef.current.set(track, next);
      return next;
    });
  }, [bytesFor, docs, library, selectedKey, selectedRef, setStatus, track]);

  // Undo and redo restore an older track; the documents follow (an edit still waiting keeps itself).
  useEffect(() => {
    if (!track) return;
    const stored = docsByTrackRef.current.get(track);
    if (!stored) return;
    const restore = <T,>(snapshot: Record<string, T>, current: Record<string, T>) => {
      if (current === snapshot || !dirtyRef.current.size) return snapshot;
      const merged = { ...snapshot };
      for (const key of dirtyRef.current.keys()) {
        if (key in current) merged[key] = current[key];
      }
      return merged;
    };
    setDocs(current => restore(stored, current));
    const storedAnims = animsByTrackRef.current.get(track);
    if (!storedAnims) return;
    setAnims(current => restore(storedAnims, current));
  }, [track]);

  // A track version this hook did not produce (the Model Studio, a slot reassignment, a texture
  // swap) whose bytes for a listed archive differ invalidates what was decoded from it.
  const lastTrackRef = useRef<TrackDocument | null>(null);
  useEffect(() => {
    const previous = lastTrackRef.current;
    lastTrackRef.current = track;
    if (!track || previous === null || previous === track) return;
    const stalePaths: string[] = [];
    for (const [path, bytes] of pinnedBytesRef.current) {
      const current = resolveArchiveBytes(track, ctxRef.current.commonArchive, path)?.bytes;
      if (current !== bytes) stalePaths.push(path);
    }
    if (stalePaths.length === 0) return;
    const prefixes = stalePaths.map((path) => `${archiveKey(path)}|`);
    const isStale = (key: string) => prefixes.some((prefix) => key.startsWith(prefix));
    for (const path of stalePaths) pinnedBytesRef.current.delete(path);
    setArchives((current) => {
      const next = { ...current };
      for (const path of stalePaths) delete next[archiveKey(path)];
      return next;
    });
    if (docsByTrackRef.current.has(track)) return;
    setDocs((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !isStale(key))));
    setAnims((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !isStale(key))));
  }, [track]);

  // The viewport follows undo and redo: each material whose document differs is hot-swapped back.
  useEffect(() => {
    if (!track) return;
    const stored = docsByTrackRef.current.get(track);
    if (!stored) return;
    const showing = docsRef.current;
    const storedAnims = animsByTrackRef.current.get(track) ?? {};
    const showingAnims = animsRef.current;
    let failed = false;
    for (const key of new Set([...Object.keys(showing), ...Object.keys(stored)])) {
      if (dirtyRef.current.has(key)) continue;
      const animationsDiffer = (showingAnims[key] ?? null) !== (storedAnims[key] ?? null);
      if (showing[key] === stored[key] && !animationsDiffer) continue;
      const ref = refsByKeyRef.current.get(key);
      if (!ref) continue;
      const bytes = resolveArchiveBytes(track, ctxRef.current.commonArchive, ref.archivePath)?.bytes;
      if (!bytes || !pushToRenderer(ref, bytes, animationsDiffer)) failed = true;
    }
    if (failed) requestRefresh();
  }, [pushToRenderer, requestRefresh, track]);

  /** One edit: the document changes at once; the track and viewport follow when the author pauses. */
  const updateDoc = useCallback(
    (next: GxMaterialDoc, options: { transient?: boolean; status?: string } = {}) => {
      const ref = selectedRef;
      if (!ref) return;
      const key = materialRefKey(ref);
      refsByKeyRef.current.set(key, ref);
      if (dirtyRef.current.size === 0) {
        baselineDocsRef.current = docsRef.current;
        baselineAnimsRef.current = animsRef.current;
      }
      const nextDocs = { ...docsRef.current, [key]: next };
      docsRef.current = nextDocs;
      setDocs(nextDocs);
      if (options.status) setStatus(options.status);
      if (!libraryRef.current || !ctxRef.current.trackRef.current) return;
      dirtyRef.current.set(key, { ...dirtyRef.current.get(key), ref, doc: next, animations: animsRef.current[key] ?? null, textures: dirtyRef.current.get(key)?.textures ?? [] });
      touchPending();
    },
    [selectedRef, setStatus, touchPending],
  );

  /** A compound quick edit (a look, a tint splice): its animations and new textures ride along. */
  const applyEdit = useCallback(
    (edit: MaterialEdit) => {
      const ref = selectedRef;
      if (!ref) return;
      const key = materialRefKey(ref);
      updateDoc(edit.doc, { status: edit.status });
      const pending = dirtyRef.current.get(key);
      if (edit.animations) {
        const nextAnims = { ...animsRef.current, [key]: edit.animations };
        animsRef.current = nextAnims;
        setAnims(nextAnims);
        if (pending) pending.animations = edit.animations;
      }
      if (pending && edit.graph) pending.graph = edit.graph;
      if (pending && edit.newTextures?.length) pending.textures = [...pending.textures, ...edit.newTextures];
    },
    [selectedRef, updateDoc],
  );

  const importTexture = useCallback(
    (options: { name: string; format: number; width: number; height: number; mipCount: number; data: Uint8Array }): boolean => {
      const ref = selectedRef;
      const lib = libraryRef.current;
      if (!ref || !lib) return false;
      flushPending();
      const { trackRef, commonArchive: common, history } = ctxRef.current;
      const base = trackRef.current;
      if (!base) return false;
      try {
        const local = ensureTrackLocalArchive(base, common, ref.archivePath);
        const file = findTrackArchiveEntry(local.track, local.path);
        if (!file?.data) return false;
        const next = lib.addTexture(file.data, {
          name: options.name,
          format: options.format as never,
          width: options.width,
          height: options.height,
          mipCount: options.mipCount,
          data: options.data,
        });
        const nextTrack = replaceArchiveFile(local.track, local.path, next);
        docsByTrackRef.current.set(base, docsRef.current);
        docsByTrackRef.current.set(nextTrack, docsRef.current);
        animsByTrackRef.current.set(base, animsRef.current);
        animsByTrackRef.current.set(nextTrack, animsRef.current);
        const listKey = archiveKey(local.path);
        pinnedBytesRef.current.delete(listKey);
        setArchives((current) => {
          const { [listKey]: _removed, ...rest } = current;
          return rest;
        });
        history.applyArchiveChange(nextTrack, requestRefresh);
        const live = sceneRef.current?.addEditorTexture?.(options.name, options) ?? false;
        setStatus(`Imported ${options.name}.`);
        if (!live) {
          refreshWantedRef.current = true;
          touchPending();
        }
        return true;
      } catch (error) {
        setStatus(`${options.name} could not be imported.`);
        toast.showToast({ tone: 'error', title: 'Texture import failed', detail: error instanceof Error ? error.message : String(error) });
        return false;
      }
    },
    [flushPending, requestRefresh, sceneRef, selectedRef, setStatus, toast, touchPending],
  );

  const selectedArchive = selectedRef ? (archives[archiveKey(selectedRef.archivePath)] ?? null) : null;
  const bytes = selectedRef ? bytesFor(selectedRef.archivePath) : null;
  const [loadedLinks, setLoadedLinks] = useState<Uint8Array | null>(null);
  useEffect(() => {
    if (!bytes) return;
    let active = true;
    void restoreInstances(bytes).then(() => { if (active) setLoadedLinks(bytes); });
    return () => { active = false; };
  }, [bytes]);
  const pendingEdit = selectedKey ? dirtyRef.current.get(selectedKey) : undefined;
  const links = materialInstances(bytes).filter(link => link.model === selectedRef?.modelName);
  const link = pendingEdit?.instance ?? links.find(item => item.child === selectedRef?.materialName);
  const instance: InstanceControls | undefined = link && selectedRef && bytes && library && selectedKey ? {
    link,
    change: (name, value) => {
      try {
        const overrides = { ...link.overrides };
        if (value) overrides[name] = value;
        else delete overrides[name];
        const parent = library.decodeMaterial(bytes, link.model, link.parent);
        const animations = library.decodeMaterialAnimations(bytes, link.model, link.parent);
        const timebase = library.describeAnimationTimebase(bytes, selectedRef.archivePath);
        const next = resolveInstance(library, { doc: parent, animations, graph: link.graph, textures: [], timebase }, { ...link, overrides }, bytes);
        applyEdit({ doc: next.doc, graph: next.graph, animations: next.animations ?? undefined, status: (value ? 'Overrode ' : 'Inherited ') + name + '.' });
        const dirty = dirtyRef.current.get(selectedKey);
        if (dirty) dirty.instance = next.link;
      } catch (error) {
        toast.showToast({ tone: 'error', title: 'Could not update instance', detail: String(error) });
      }
    },
  } : undefined;
  const summary =
    selectedArchive?.models.find((model) => model.modelName === selectedRef?.modelName)?.materials.find((material) => material.materialName === selectedRef?.materialName) ??
    null;

  return {
    materialRef: selectedRef,
    loading: selectedRef !== null && library === null && libraryError === null,
    error: libraryError,
    /** True while an edit waits for the pause before it is written. */
    pending: idle.pending,
    flush: flushPending,
    // a blend change can move the selected draw call before react renders again
    flushSurface: () => {
      if (!pick || dirtyRef.current.size === 0) return pick;
      cancelPending();
      const drawOpIndex = commitPending();
      return drawOpIndex === undefined ? pick : { ...pick, drawOpIndex };
    },
    /** The props `MaterialInspector` takes for the material overview (no shader graph here). */
    inspectorProps: selectedRef && (!bytes || bytes === loadedLinks || instancesReady(bytes))
      ? {
          materialRef: selectedRef,
          doc,
          issues: library && doc ? library.collectMaterialIssues(doc) : [],
          summary,
          textures: selectedArchive?.textures ?? [],
          archivePath: selectedRef.archivePath,
          archiveBytes: bytes,
          instance,
          graph: pendingEdit?.graph ?? link?.graph ?? links.find(item => item.parent === selectedRef.materialName)?.graph,
          meshCount: summary?.meshes.length ?? 0,
          onChange: updateDoc,
          onImportTexture: importTexture,
          onEdit: applyEdit,
          animations: selectedKey ? (anims[selectedKey] ?? null) : null,
          hasTrack: track !== null,
          compiled: null as CompiledShader | null,
        }
      : null,
  };
}

export type MaterialEditing = ReturnType<typeof useMaterialEditing>;
