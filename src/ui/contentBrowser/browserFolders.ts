/**
 * The Content Browser's source tree. Every folder is a view over one set of entries; Favourites,
 * Recently used and "In this track" are filters over the object tiles, never copies, so a tile
 * never shows up twice in one folder and is the same tile wherever it appears.
 */

import { OBJECT_CATEGORIES } from '../objects/objectInfo';
import { matchesQuery, type AssetType, type BrowserEntry, type LibraryEntry, type MarkerEntry, type MaterialEntry, type ModelEntry, type ObjectEntry, type TextureEntry } from './browserEntries';

export interface BrowserSources {
  objects: readonly ObjectEntry[];
  markers: readonly MarkerEntry[];
  models: readonly ModelEntry[];
  materials: readonly MaterialEntry[];
  textures: readonly TextureEntry[];
  library: readonly LibraryEntry[];
  /** Object family keys. */
  favourites: ReadonlySet<string>;
  /** Object family keys, most recent first. */
  recent: readonly string[];
  /** Object ids placed in the loaded track. */
  placedObjectIds: ReadonlySet<number>;
  /** True once a track is open, so "This track" folders show even while still empty. */
  hasTrack: boolean;
}

export type BrowserFolderIcon =
  | 'objects'
  | 'favourites'
  | 'recent'
  | 'placed'
  | 'category'
  | 'markers'
  | 'track'
  | 'models'
  | 'materials'
  | 'textures'
  | 'library';

export interface BrowserFolderNode {
  id: string;
  label: string;
  icon: BrowserFolderIcon;
  count: number;
  /** Object category for category folders, so the tree can show the category's own icon. */
  category?: string;
  children?: BrowserFolderNode[];
}

export const ROOT_FOLDERS = { objects: 'objects', markers: 'markers', track: 'track', library: 'library' } as const;
export const DEFAULT_FOLDER_ID = 'objects';

const categoryFolderId = (category: string) => `objects/${category}`;
const CATEGORY_ORDER: readonly string[] = [...OBJECT_CATEGORIES, 'Other'];

const byName = (a: ObjectEntry, b: ObjectEntry) => a.name.localeCompare(b.name);

/** Grouped by category (item boxes first, unused last), then by name. */
function byCategoryThenName(a: ObjectEntry, b: ObjectEntry): number {
  return CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || byName(a, b);
}

function placedFamilies(sources: BrowserSources): ObjectEntry[] {
  return sources.objects.filter((entry) => entry.variants.some((variant) => sources.placedObjectIds.has(variant.objectId))).sort(byName);
}

function recentFamilies(sources: BrowserSources): ObjectEntry[] {
  const byFamily = new Map(sources.objects.map((entry) => [entry.family, entry]));
  return [...new Set(sources.recent)].map((family) => byFamily.get(family)).filter((entry): entry is ObjectEntry => entry !== undefined);
}

export function buildFolderTree(sources: BrowserSources): BrowserFolderNode[] {
  const categoryFolders = CATEGORY_ORDER
    .map((category) => ({ category, count: sources.objects.filter((entry) => entry.category === category).length }))
    .filter(({ count }) => count > 0)
    .map(({ category, count }): BrowserFolderNode => ({ id: categoryFolderId(category), label: category, icon: 'category', category, count }));
  const objectFilters: BrowserFolderNode[] = [
    { id: 'objects/favourites', label: 'Favourites', icon: 'favourites', count: sources.objects.filter((entry) => sources.favourites.has(entry.family)).length },
    { id: 'objects/recent', label: 'Recently used', icon: 'recent', count: recentFamilies(sources).length },
  ];
  if (sources.hasTrack) objectFilters.push({ id: 'objects/placed', label: 'In this track', icon: 'placed', count: placedFamilies(sources).length });

  const tree: BrowserFolderNode[] = [
    { id: ROOT_FOLDERS.objects, label: 'Objects', icon: 'objects', count: sources.objects.length, children: [...objectFilters, ...categoryFolders] },
    { id: ROOT_FOLDERS.markers, label: 'Track markers', icon: 'markers', count: sources.markers.length },
  ];
  if (sources.hasTrack) {
    const trackCount = sources.models.length + sources.materials.length + sources.textures.length;
    tree.push({
      id: ROOT_FOLDERS.track,
      label: 'This track',
      icon: 'track',
      count: trackCount,
      children: [
        { id: 'track/models', label: 'Models', icon: 'models', count: sources.models.length },
        { id: 'track/materials', label: 'Materials', icon: 'materials', count: sources.materials.length },
        { id: 'track/textures', label: 'Textures', icon: 'textures', count: sources.textures.length },
      ],
    });
  }
  tree.push({ id: ROOT_FOLDERS.library, label: 'My Assets', icon: 'library', count: sources.library.length });
  return tree;
}

/** Every folder id in the tree, depth first. */
export function flattenFolderIds(tree: readonly BrowserFolderNode[]): string[] {
  return tree.flatMap((node) => [node.id, ...flattenFolderIds(node.children ?? [])]);
}

export function findFolder(tree: readonly BrowserFolderNode[], id: string): BrowserFolderNode | null {
  for (const node of tree) {
    if (node.id === id) return node;
    const child = findFolder(node.children ?? [], id);
    if (child) return child;
  }
  return null;
}

/** Root-to-folder chain, for the breadcrumb. */
export function folderPath(tree: readonly BrowserFolderNode[], id: string): BrowserFolderNode[] {
  for (const node of tree) {
    if (node.id === id) return [node];
    const rest = folderPath(node.children ?? [], id);
    if (rest.length > 0) return [node, ...rest];
  }
  return [];
}

/** The entries a folder shows, without search or type filters. */
export function entriesInFolder(folderId: string, sources: BrowserSources): BrowserEntry[] {
  switch (folderId) {
    case 'all':
      return [...sources.objects, ...sources.markers, ...sources.models, ...sources.materials, ...sources.textures, ...sources.library];
    case ROOT_FOLDERS.objects:
      return [...sources.objects].sort(byCategoryThenName);
    case 'objects/favourites':
      return sources.objects.filter((entry) => sources.favourites.has(entry.family)).sort(byName);
    case 'objects/recent':
      return recentFamilies(sources);
    case 'objects/placed':
      return placedFamilies(sources);
    case ROOT_FOLDERS.markers:
      return [...sources.markers];
    case ROOT_FOLDERS.track:
      return [...sources.models, ...sources.materials, ...sources.textures];
    case 'track/models':
      return [...sources.models];
    case 'track/materials':
      return [...sources.materials];
    case 'track/textures':
      return [...sources.textures];
    case ROOT_FOLDERS.library:
      return [...sources.library];
  }
  if (folderId.startsWith('objects/')) {
    const category = folderId.slice('objects/'.length);
    return sources.objects.filter((entry) => entry.category === category).sort(byName);
  }
  return [];
}

/**
 * What the grid shows. A search looks through everything, like Unreal's content search from the
 * root; the type filter narrows either.
 */
export function visibleEntries(folderId: string, sources: BrowserSources, query: string | TextureEntry, types: ReadonlySet<AssetType>): BrowserEntry[] {
  if (typeof query !== 'string') {
    return sources.materials.filter((material) => query.archives.includes(material.archivePath) && material.textures.includes(query.name));
  }
  const searching = query.trim().length > 0;
  const base = entriesInFolder(searching ? 'all' : folderId, sources);
  return base.filter((entry) => (types.size === 0 || types.has(entry.kind)) && (!searching || matchesQuery(entry, query)));
}

// Favourites and recents are per-browser preferences.

const FAVOURITES_KEY = 'mkw.editor.browserFavourites.v2';
const RECENT_KEY = 'mkw.editor.browserRecent.v2';
export const RECENT_LIMIT = 24;

export function parseStoredKeys(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function readStoredFavourites(): string[] {
  try {
    return parseStoredKeys(window.localStorage.getItem(FAVOURITES_KEY));
  } catch {
    return [];
  }
}

export function readStoredRecent(): string[] {
  try {
    return parseStoredKeys(window.localStorage.getItem(RECENT_KEY));
  } catch {
    return [];
  }
}

export function storeFavourites(keys: Iterable<string>): void {
  try {
    window.localStorage.setItem(FAVOURITES_KEY, JSON.stringify([...keys]));
  } catch {
    // A preference; losing it is fine.
  }
}

export function storeRecent(keys: readonly string[]): void {
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(keys));
  } catch {
    // A preference; losing it is fine.
  }
}

/** Moves a family to the front of the recent list. */
export function pushRecent(recent: readonly string[], family: string): string[] {
  return [family, ...recent.filter((key) => key !== family)].slice(0, RECENT_LIMIT);
}
