// Persistence for authored shader graphs.
//
// A graph is a *view* of a material: its TEV stages, its texture coordinates and the animations
// that move them. The same material can be drawn as many different node arrangements, and only
// the author knows which one they meant. So the graph is stored alongside the track and re-used
// when reopening it — but only while the material still matches what was compiled, because a graph
// that no longer produces the material would silently lie. That is what the hash in the key is for.
//
// IndexedDB failures are never fatal: a private-mode browser just loses the layout and gets a
// fresh `decompileShader` result instead.
import {
  SHADER_GRAPH_VERSION,
  type GxMaterialAnimDoc,
  type GxMaterialDoc,
  type GxMaterialRef,
  type GxTevStageDoc,
} from '../../lib/gxMaterial/types';
import type { EditorShaderGraph } from './graphModel';

// Its own database rather than a second store inside `mkw-track-editor`: adding a store means
// bumping that database's version, and `src/lib/persistedCommon.ts` opens it at version 1, which
// would then fail with a VersionError and lose the user's imported `Common.szs`.
const DB_NAME = 'mkw-track-editor-shader-graphs';
const DB_VERSION = 1;
const STORE_NAME = 'shader-graphs';

// ---------------------------------------------------------------------------- keys

/**
 * FNV-1a over the fields of every stage that the compiler writes. Two materials whose stages
 * differ in any way the editor can author get different hashes, so a stored graph is only ever
 * re-used for the stages it was authored against.
 */
export function hashTevStages(stages: readonly GxTevStageDoc[]): string {
  let hash = 0x811c9dc5;
  const mix = (value: number) => {
    hash ^= value & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
    hash ^= (value >>> 8) & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  };
  mix(stages.length);
  for (const stage of stages) {
    mix(stage.colorInA); mix(stage.colorInB); mix(stage.colorInC); mix(stage.colorInD);
    mix(stage.colorOp); mix(stage.colorBias); mix(stage.colorScale); mix(stage.colorClamp ? 1 : 0); mix(stage.colorRegId);
    mix(stage.alphaInA); mix(stage.alphaInB); mix(stage.alphaInC); mix(stage.alphaInD);
    mix(stage.alphaOp); mix(stage.alphaBias); mix(stage.alphaScale); mix(stage.alphaClamp ? 1 : 0); mix(stage.alphaRegId);
    mix(stage.texCoordId); mix(stage.texMap); mix(stage.channelId);
    mix(stage.konstColorSel); mix(stage.konstAlphaSel);
    mix(stage.rasSwapTable); mix(stage.texSwapTable);
    mix(stage.indTexStage); mix(stage.indTexFormat); mix(stage.indTexBiasSel); mix(stage.indTexAlphaSel);
    mix(stage.indTexMatrix); mix(stage.indTexWrapS); mix(stage.indTexWrapT);
    mix(stage.indTexAddPrev ? 1 : 0); mix(stage.indTexUseOrigLOD ? 1 : 0);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** FNV-1a over a string's UTF-16 code units, as eight hex digits. */
function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    hash ^= unit & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
    hash ^= unit >>> 8;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * What a compile owns besides the stages: the coordinate generators, the static texture
 * placements, the layers (a flipbook sets its layer's image) and every animation of the material.
 * All of it is plain JSON data, so its serialisation is what gets hashed.
 */
export function hashCoordinateState(
  doc: Pick<GxMaterialDoc, 'texGens' | 'texSrts' | 'samplers'>,
  animations: GxMaterialAnimDoc | null,
): string {
  return hashText(JSON.stringify([doc.texGens, doc.texSrts, doc.samplers, animations]));
}

/** `graph:<archivePath>:<model>:<material>:<stage hash>-<coordinate and animation hash>`. */
export function graphStorageKey(
  ref: GxMaterialRef,
  doc: Pick<GxMaterialDoc, 'tevStages' | 'texGens' | 'texSrts' | 'samplers'>,
  animations: GxMaterialAnimDoc | null,
): string {
  const archive = ref.archivePath.replace(/^\.\//, '');
  return `graph:${archive}:${ref.modelName}:${ref.materialName}:${hashTevStages(doc.tevStages)}-${hashCoordinateState(doc, animations)}`;
}

/** In-memory key, without the hash: one graph per material for the length of a session. */
export { materialRefKey as sessionGraphKey } from './materialOutlinerModel';

// ---------------------------------------------------------------------------- IndexedDB

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB.'));
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
  });
}

export function withStore<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, mode);
        const request = action(transaction.objectStore(STORE_NAME));
        request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'));
        request.onsuccess = () => resolve(request.result);
        transaction.oncomplete = () => db.close();
        transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed.'));
        transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted.'));
      }),
  );
}

interface StoredGraph {
  version: 2;
  savedAt: number;
  graph: EditorShaderGraph;
}

/**
 * Whether a stored record can be shown. A graph saved before the editor had coordinate and
 * animation nodes (`ShaderGraph.version` 1) is never reused: its texture coordinates lived outside
 * the graph, so the material is read again instead (`decompileShader`).
 */
export function isCurrentStoredGraph(stored: { version?: unknown; graph?: { version?: unknown } } | null | undefined): boolean {
  return stored?.version === 2 && stored.graph?.version === SHADER_GRAPH_VERSION;
}

export async function loadStoredGraph(
  ref: GxMaterialRef,
  doc: GxMaterialDoc,
  animations: GxMaterialAnimDoc | null,
): Promise<EditorShaderGraph | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const stored = await withStore<StoredGraph | undefined>('readonly', (store) => store.get(graphStorageKey(ref, doc, animations)));
    return stored && isCurrentStoredGraph(stored) ? stored.graph : null;
  } catch {
    return null;
  }
}

export async function saveStoredGraph(
  ref: GxMaterialRef,
  doc: GxMaterialDoc,
  animations: GxMaterialAnimDoc | null,
  graph: EditorShaderGraph,
): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const record: StoredGraph = { version: 2, savedAt: Date.now(), graph };
  try {
    await withStore<IDBValidKey>('readwrite', (store) => store.put(record, graphStorageKey(ref, doc, animations)));
  } catch {
    // A graph layout is a convenience, never state the editor depends on.
  }
}

// ---------------------------------------------------------------------------- parameter names

/**
 * Parameter names, filed per material without the stage hash: `params:<archive>:<model>:<material>`.
 * A graph is only reused while it matches the material exactly, so an edit made elsewhere drops
 * it — and with it the names the author gave. These records outlive that: they are keyed by what a
 * node stands for (`konst:1`, `sampler:0`), and `applyParameterRecords` puts them back on a graph
 * rebuilt from the material.
 */
export function parametersStorageKey(ref: GxMaterialRef): string {
  const archive = ref.archivePath.replace(/^\.\//, '');
  return `params:${archive}:${ref.modelName}:${ref.materialName}`;
}

interface StoredParameters {
  version: 1;
  savedAt: number;
  records: Array<{ identity: string; info: { name: string; group?: string; priority?: number; description?: string } }>;
}

export async function loadStoredParameters(ref: GxMaterialRef): Promise<StoredParameters['records']> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const stored = await withStore<StoredParameters | undefined>('readonly', (store) => store.get(parametersStorageKey(ref)));
    return stored?.version === 1 && Array.isArray(stored.records) ? stored.records : [];
  } catch {
    return [];
  }
}

export async function saveStoredParameters(ref: GxMaterialRef, records: StoredParameters['records']): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const record: StoredParameters = { version: 1, savedAt: Date.now(), records };
  try {
    await withStore<IDBValidKey>('readwrite', (store) => store.put(record, parametersStorageKey(ref)));
  } catch {
    // Names are a convenience, never state the editor depends on.
  }
}
