import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCommonResourceArchive } from '../../lib/objflow';
import { buildLibraryEntries, buildMarkerEntries, buildObjectEntries, type BrowserEntry } from './browserEntries';
import {
  buildFolderTree,
  entriesInFolder,
  findFolder,
  flattenFolderIds,
  folderPath,
  parseStoredKeys,
  pushRecent,
  RECENT_LIMIT,
  visibleEntries,
  type BrowserSources,
} from './browserFolders';

const objFlow = parseCommonResourceArchive(new Uint8Array(readFileSync('public/data/MarioKartWii/Race/Common.szs'))).objFlow;
const objects = buildObjectEntries(objFlow);
const goomba = objects.find((entry) => entry.name === 'Goomba')!;
const itemBox = objects.find((entry) => entry.name === 'Item box')!;

function sources(overrides: Partial<BrowserSources> = {}): BrowserSources {
  return {
    objects,
    markers: buildMarkerEntries(),
    models: [],
    materials: [],
    textures: [],
    library: buildLibraryEntries([]),
    favourites: new Set(),
    recent: [],
    placedObjectIds: new Set(),
    hasTrack: true,
    ...overrides,
  };
}

const ids = (entries: BrowserEntry[]) => entries.map((entry) => entry.id);

describe('folder tree', () => {
  it('has Objects, Track markers, This track and My Assets, with counts', () => {
    const tree = buildFolderTree(sources());
    expect(tree.map((node) => node.label)).toEqual(['Objects', 'Track markers', 'This track', 'My Assets']);
    expect(tree[0].count).toBe(objects.length);
    expect(findFolder(tree, 'track')!.children!.map((node) => node.label)).toEqual(['Models', 'Materials', 'Textures']);
    expect(findFolder(tree, 'objects/Enemies')!.count).toBeGreaterThan(5);
  });

  it('hides track folders until a track is open', () => {
    const tree = buildFolderTree(sources({ hasTrack: false }));
    expect(flattenFolderIds(tree)).not.toContain('track');
    expect(flattenFolderIds(tree)).not.toContain('objects/placed');
  });

  it('puts every object in exactly one category folder', () => {
    const tree = buildFolderTree(sources());
    const categoryIds = flattenFolderIds(tree).filter((id) => id.startsWith('objects/') && !['objects/favourites', 'objects/recent', 'objects/placed'].includes(id));
    const seen = categoryIds.flatMap((id) => ids(entriesInFolder(id, sources())));
    expect(seen.length).toBe(objects.length);
    expect(new Set(seen).size).toBe(objects.length);
  });

  it('builds the breadcrumb path', () => {
    const tree = buildFolderTree(sources());
    expect(folderPath(tree, 'track/materials').map((node) => node.label)).toEqual(['This track', 'Materials']);
  });
});

describe('Favourites, Recently used and In this track', () => {
  it('are filters over the same tiles, not copies', () => {
    const state = sources({ favourites: new Set([goomba.family]), recent: [itemBox.family, goomba.family, 'gone', itemBox.family], placedObjectIds: new Set([0x65, 0x76]) });
    const favourites = entriesInFolder('objects/favourites', state);
    expect(favourites).toEqual([goomba]);
    expect(favourites[0]).toBe(entriesInFolder('objects', state).find((entry) => entry.id === goomba.id));
    expect(ids(entriesInFolder('objects/recent', state))).toEqual([itemBox.id, goomba.id]);
    // Two placed item box variants are still one tile.
    expect(ids(entriesInFolder('objects/placed', state))).toEqual([itemBox.id]);
  });

  it('keeps the recent list short and unique', () => {
    let recent: string[] = [];
    for (let i = 0; i < RECENT_LIMIT + 5; i++) recent = pushRecent(recent, `f${i}`);
    recent = pushRecent(recent, `f${RECENT_LIMIT + 2}`);
    expect(recent).toHaveLength(RECENT_LIMIT);
    expect(recent[0]).toBe(`f${RECENT_LIMIT + 2}`);
    expect(new Set(recent).size).toBe(recent.length);
  });

  it('reads stored keys defensively', () => {
    expect(parseStoredKeys('["a", 3, "b"]')).toEqual(['a', 'b']);
    expect(parseStoredKeys('{oops')).toEqual([]);
    expect(parseStoredKeys('{"a":1}')).toEqual([]);
    expect(parseStoredKeys(null)).toEqual([]);
  });
});

describe('search and type filters', () => {
  it('searches everything, wherever the user is', () => {
    const state = sources({ library: buildLibraryEntries([{ id: 'x', name: 'Goomba statue', fileName: 'statue.brres', size: 1, addedAt: 0, models: ['statue'], textureCount: 0, thumbnail: null }]) });
    const found = visibleEntries('track/textures', state, 'goomba', new Set());
    expect(ids(found)).toEqual(expect.arrayContaining([goomba.id, 'library:x']));
    expect(ids(found).filter((id) => id === goomba.id)).toHaveLength(1);
  });

  it('shows only materials sampling the exact texture from the matching files', () => {
    const texture = {
      kind: 'texture' as const, id: 'ice', name: 'ice', summary: '', archivePath: 'a', archives: ['a', 'b'],
      texture: { name: 'ice', width: 4, height: 4, format: 0, formatLabel: 'I4', mipCount: 1, byteLength: 32, dataOffset: 0, dataCapacity: 32, usedBy: [] },
    };
    const materials = ['a', 'b', 'c'].map((archivePath, index) => ({
      kind: 'material' as const, id: archivePath, archivePath, name: 'ice', summary: '', modelName: 'course',
      materialIndex: 0, textures: index === 0 ? ['ice_wall'] : ['ice'],
    }));
    expect(ids(visibleEntries('all', sources({ materials }), texture, new Set()))).toEqual(['b']);
  });

  it('narrows by asset type', () => {
    const found = visibleEntries('objects', sources(), '', new Set(['marker']));
    expect(found).toEqual([]);
    const markers = visibleEntries('markers', sources(), 'checkpoint', new Set(['marker']));
    expect(markers.map((entry) => entry.name)).toEqual(['Checkpoint']);
  });
});
