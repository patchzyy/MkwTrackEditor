import { registerArchiveMetadata } from '../../lib/archiveMetadata';
import { isBrresArchive } from '../../lib/brres/extractModel';
import type { GxMaterialAnimDoc, GxMaterialDoc, GxMaterialRef, ShaderGraph } from '../../lib/gxMaterial';
import { composeDrawIndices, SHADER_GRAPH_VERSION } from '../../lib/gxMaterial/types';
import { withStore } from './graphStore';
import { compileEdit, flatParameters, type LookLibrary, type MaterialContext } from './looks';
import { animDocEquals, writeMaterialState } from './materialCommit';
import type { GxMaterialLibrary } from './materialLibrary';
import type { ParameterValue } from './nodes';
import { writeParameter } from './parameters';

export interface InstanceLink {
  model: string;
  parent: string;
  child: string;
  graph: ShaderGraph;
  overrides: Record<string, ParameterValue>;
}

export interface InstanceControls {
  create?: () => void;
  count?: number;
  link?: InstanceLink;
  openParent?: () => void;
  change?: (name: string, value: ParameterValue | null) => void;
}

type Links = readonly InstanceLink[];
const linksByFile = new WeakMap<Uint8Array, Links>();
const pending = new WeakMap<Uint8Array, Promise<void>>();
const changes = new Set<Promise<void>>();

async function fileKey(bytes: Uint8Array) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice()));
  return 'instances:1:' + Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
}

function trackChange(change: Promise<void>) {
  changes.add(change);
  void change.finally(() => changes.delete(change));
  return change;
}

export function usableLinks(saved: unknown): Links {
  if (!Array.isArray(saved)) return [];
  const links: Links = saved.filter(item => item && typeof item.model === 'string' && typeof item.parent === 'string' &&
    typeof item.child === 'string' && item.child !== item.parent && item.graph?.version === SHADER_GRAPH_VERSION &&
    Array.isArray(item.graph.nodes) && Array.isArray(item.graph.edges) && item.overrides && typeof item.overrides === 'object');
  return links.filter(link => !links.some(other => other !== link && other.model === link.model &&
    (other.child === link.child || other.child === link.parent)));
}

export function rememberInstances(bytes: Uint8Array, links: Links) {
  linksByFile.set(bytes, links);
  if (typeof indexedDB === 'undefined') return Promise.resolve();
  return trackChange(fileKey(bytes).then(async key => {
    if (linksByFile.get(bytes) === links) await withStore('readwrite', store => store.put(links, key));
  }).catch(() => {
    // private storage still supports links for the current editing session
  }));
}

export function restoreInstances(bytes: Uint8Array): Promise<void> {
  if (linksByFile.has(bytes) || typeof indexedDB === 'undefined') return Promise.resolve();
  const existing = pending.get(bytes);
  if (existing) return existing;
  // an exported file can reopen as a new byte array while the old revision is still being saved
  const read = Promise.all([...changes]).then(() => fileKey(bytes))
    .then(key => withStore<Links | undefined>('readonly', store => store.get(key)))
    .then(saved => {
      if (!linksByFile.has(bytes)) linksByFile.set(bytes, usableLinks(saved));
    }).catch(() => {});
  pending.set(bytes, read);
  return read;
}

const unregister = registerArchiveMetadata((before, after) => {
  if (linksByFile.has(after) || pending.has(after)) return;
  const inherit = () => {
    if (linksByFile.has(after)) return;
    const links = materialInstances(before);
    if (links.length) return rememberInstances(after, links);
    linksByFile.set(after, []);
  };
  if (linksByFile.has(before)) {
    void inherit();
  } else if (typeof indexedDB !== 'undefined' && isBrresArchive(before) && isBrresArchive(after)) {
    // a bulk edit or mesh bake can be the first operation on a freshly loaded archive
    pending.set(after, trackChange(restoreInstances(before).then(inherit)));
  }
});
if (import.meta.hot) import.meta.hot.dispose(unregister);

export function materialInstances(bytes: Uint8Array | null): Links {
  return bytes ? linksByFile.get(bytes) ?? [] : [];
}

export function instancesReady(bytes: Uint8Array): boolean {
  return linksByFile.has(bytes) || typeof indexedDB === 'undefined';
}

export function instanceGraph(graph: ShaderGraph): ShaderGraph {
  if (graph.nodes.some(node => node.parameter || node.extraParameters?.length)) return graph;
  return { ...graph, nodes: graph.nodes.map(node => {
    if (node.type === 'texture') return { ...node, parameter: { name: 'Texture ' + (node.sampler + 1) } };
    if (node.type === 'constant') return { ...node, parameter: { name: 'Tint ' + (node.slot + 1), field: 'rgb' } };
    return node;
  }) };
}

export function resolveInstance(library: LookLibrary & Pick<GxMaterialLibrary, 'paletteForTexture'>, parent: MaterialContext, link: InstanceLink, archive?: Uint8Array) {
  const source = instanceGraph(parent.graph ?? link.graph);
  let graph = source;
  let doc = { ...parent.doc, name: link.child };
  const overrides: InstanceLink['overrides'] = {};
  for (const parameter of flatParameters({ graph, doc })) {
    const value = link.overrides[parameter.name];
    if (!value || value.kind !== parameter.kind) continue;
    ({ graph, doc } = writeParameter(graph, doc, parameter, value));
    overrides[parameter.name] = value;
  }
  let animations = parent.animations;
  if (archive && doc.samplers !== parent.doc.samplers) {
    const samplers = doc.samplers.map((layer, i) => layer.texture === parent.doc.samplers[i]?.texture
      ? layer : { ...layer, palette: library.paletteForTexture(archive, layer.texture) });
    doc = { ...doc, samplers };
  }
  if (graph !== source) {
    const result = compileEdit(library, parent, graph, doc, 'Updated instance.');
    if (!result.ok) throw new Error(result.reason);
    doc = result.edit.doc;
    animations = result.edit.animations ?? animations;
  }
  return { doc, graph, animations, link: { ...link, parent: parent.doc.name, graph: source, overrides } };
}

export interface InstanceWrite {
  ref: GxMaterialRef;
  doc: GxMaterialDoc;
  animations: GxMaterialAnimDoc | null;
  graph: ShaderGraph;
}

// resolve the entire family before publishing any part of the edit
export function writeInstances(library: GxMaterialLibrary, before: Uint8Array, brres: Uint8Array, ref: GxMaterialRef,
  doc: GxMaterialDoc, animations: GxMaterialAnimDoc | null, graph?: ShaderGraph, changedLink?: InstanceLink, indexMap?: number[]) {
  const writes: InstanceWrite[] = [];
  const warnings: string[] = [];
  const links = materialInstances(before).map(link => {
    if (link.model !== ref.modelName) return link;
    if (link.child === ref.materialName) {
      if (!changedLink && doc.name === ref.materialName) throw new Error('Edit the exposed parameters of this instance, or open its parent in Model Studio.');
      return { ...(changedLink ?? link), child: doc.name };
    }
    if (link.parent !== ref.materialName) return link;
    const ctx = { graph: graph ?? link.graph, doc, animations, textures: [], timebase: library.describeAnimationTimebase(brres, ref.archivePath) };
    const next = resolveInstance(library, ctx, link, brres);
    const childRef = { ...ref, materialName: link.child };
    const old = library.decodeMaterialAnimations(brres, ref.modelName, link.child);
    const result = writeMaterialState(library, brres, childRef, next.doc, next.animations, !animDocEquals(old, next.animations));
    brres = result.brres;
    indexMap = composeDrawIndices(indexMap, result.indexMap);
    warnings.push(...result.warnings);
    writes.push({ ref: childRef, doc: next.doc, graph: next.graph, animations: next.animations });
    return next.link;
  });
  if (links.length) rememberInstances(brres, links);
  return { brres, writes, warnings, indexMap };
}
