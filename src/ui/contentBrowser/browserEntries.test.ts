import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LIBRARY_ASSET_DRAG_TYPE, type LibraryAsset } from '../../lib/assetLibrary';
import { getObjFlowResourceNames, parseCommonResourceArchive } from '../../lib/objflow';
import type { VisualArchiveInfo, VisualTextureInfo } from '../visual/visualArchive';
import {
  MATERIAL_DRAG_TYPE,
  OBJECT_DRAG_TYPE,
  POINT_DRAG_TYPE,
  TEXTURE_DRAG_TYPE,
  browserEntryDetail,
  browserEntryDrag,
  buildLibraryEntries,
  buildMarkerEntries,
  buildObjectEntries,
  buildPlacedOnlyObjectEntries,
  buildTrackAssetEntries,
  chosenObjectId,
  matchesQuery,
  objectResourceNames,
} from './browserEntries';

const objFlow = parseCommonResourceArchive(new Uint8Array(readFileSync('public/data/MarioKartWii/Race/Common.szs'))).objFlow;

function texture(name: string, overrides: Partial<VisualTextureInfo> = {}): VisualTextureInfo {
  return { name, width: 64, height: 64, format: 14, formatLabel: 'CMPR', mipCount: 1, byteLength: 2048, dataOffset: 0, dataCapacity: 2048, usedBy: [], ...overrides };
}

function archive(path: string, role: VisualArchiveInfo['role'], models: Array<{ name: string; materials: string[][] }>, textures: VisualTextureInfo[] = []): VisualArchiveInfo {
  return {
    path,
    label: path.replace(/\.brres$/, ''),
    role,
    byteLength: 1,
    animations: [],
    textures,
    models: models.map((model) => ({
      name: model.name,
      materialCount: model.materials.length,
      shapeCount: 1,
      nodeCount: 1,
      textureCount: 1,
      triangleCount: 1200,
      materials: model.materials.map((textures, index) => ({
        index,
        name: `mat_${model.name}_${index}`,
        translucent: false,
        blendModeLabel: 'None',
        cullModeLabel: 'Both sides',
        tevStageCount: 1,
        texGenCount: 1,
        indirectStageCount: 0,
        alphaTestLabel: 'always',
        depthWrite: true,
        textures,
        lightSetIndex: 0,
        fogIndex: 0,
      })),
    })),
  };
}

describe('object tiles', () => {
  const objects = buildObjectEntries(objFlow);

  it('has exactly one tile per object id, for every id in ObjFlow.bin', () => {
    const ids = objects.flatMap((entry) => entry.variants.map((variant) => variant.objectId));
    expect(new Set(ids).size).toBe(ids.length);
    for (const flow of objFlow.entries) expect(ids).toContain(flow.objectId);
  });

  it('never shows two tiles with the same name or id', () => {
    const names = objects.map((entry) => entry.name.toLowerCase());
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
    const tileIds = objects.map((entry) => entry.id);
    expect(new Set(tileIds).size).toBe(tileIds.length);
  });

  it('never shows the same model on two tiles', () => {
    const tileByModel = new Map<string, string>();
    for (const entry of objects) {
      for (const variant of entry.variants) {
        const flow = objFlow.byId.get(variant.objectId);
        const models = flow ? getObjFlowResourceNames(flow).filter((name) => name.endsWith('.brres')).map((name) => name.toLowerCase()).sort().join(',') : '';
        if (!models) continue;
        const owner = tileByModel.get(models);
        expect(owner ?? entry.id, `${models} is on ${owner} and ${entry.id}`).toBe(entry.id);
        tileByModel.set(models, entry.id);
      }
    }
  });

  it('folds numbered and collision variants into one tile', () => {
    const monty = objects.find((entry) => entry.variants.some((variant) => variant.objectId === 0x192))!;
    expect(monty.name).toBe('Monty Mole');
    expect(monty.variants.map((variant) => variant.objectId)).toEqual(expect.arrayContaining([0x192, 0x19a]));
    const marioTree = objects.find((entry) => entry.variants.some((variant) => variant.objectId === 0x133))!;
    expect(marioTree.variants.map((variant) => variant.label)).toEqual(['Standard', 'With collision']);
    const itemBox = objects.find((entry) => entry.name === 'Item box')!;
    expect(itemBox.variants[0].objectId).toBe(0x65);
    expect(itemBox.variants.length).toBeGreaterThan(3);
  });

  it('drags the chosen variant', () => {
    const marioTree = objects.find((entry) => entry.variants.some((variant) => variant.objectId === 0x133))!;
    expect(browserEntryDrag(marioTree)).toEqual({ type: OBJECT_DRAG_TYPE, value: String(0x133) });
    const chosen = new Map([[marioTree.family, 0x134]]);
    expect(chosenObjectId(marioTree, chosen)).toBe(0x134);
    expect(browserEntryDrag(marioTree, chosen)).toEqual({ type: OBJECT_DRAG_TYPE, value: String(0x134) });
    // A stale choice that is not in the family falls back to the first member.
    expect(chosenObjectId(marioTree, new Map([[marioTree.family, 0x65]]))).toBe(0x133);
  });

  it('says where an object is used', () => {
    const goomba = objects.find((entry) => entry.name === 'Goomba')!;
    expect(browserEntryDetail(goomba)).toMatch(/^Used in /);
    const testSphere = objects.find((entry) => entry.name === 'Test sphere')!;
    expect(browserEntryDetail(testSphere)).toBe('Not used on any retail track');
  });

  it('adds a tile for a placed id nothing else covers, once', () => {
    const extra = buildPlacedOnlyObjectEntries([0x65, 0x4ff, 0x4ff], objects);
    expect(extra.map((entry) => entry.variants[0].objectId)).toEqual([0x4ff]);
    expect(extra[0].category).toBe('Other');
  });

  it('searches names, categories and variant names, not descriptions', () => {
    const wiggler = objects.find((entry) => entry.name === 'Wiggler')!;
    expect(matchesQuery(wiggler, 'tree')).toBe(false);
    const goomba = objects.find((entry) => entry.name === 'Goomba')!;
    expect(matchesQuery(goomba, 'goom')).toBe(true);
    expect(matchesQuery(goomba, 'enemies goomba')).toBe(true);
    expect(matchesQuery(goomba, 'kuribo')).toBe(false);
  });
});

describe('track asset tiles', () => {
  const shared = texture('ef_sand');
  const archives = [
    archive('course_model.brres', 'course', [{ name: 'course', materials: [['road'], []] }], [texture('road'), shared]),
    archive('vrcorn_model.brres', 'skybox', [{ name: 'vrcorn', materials: [['sky']] }], [texture('sky'), shared]),
    archive('kuribo.brres', 'object', [{ name: 'kuribo', materials: [['kuribo_body']] }], [texture('kuribo_body')]),
  ];
  const { models, materials, textures } = buildTrackAssetEntries(archives, (name) => (name === 'kuribo' ? 'Goomba' : null));

  it('names models the way players know them and leaves object models to the object tiles', () => {
    expect(models.map((model) => model.name)).toEqual(['Track model', 'Skybox']);
    expect(materials.find((material) => material.modelName === 'kuribo')?.summary).toContain('Material on Goomba');
  });

  it('assigns a shared model to its own object instead of an earlier secondary user', () => {
    const nameFor = objectResourceNames(objFlow);
    expect(nameFor('Press')).toBe('Factory press');
    expect(nameFor('kuribo')).toBe('Goomba');
  });

  it('uses readable labels without changing the editable material or texture names', () => {
    const source = archive('course_model.brres', 'course', [{ name: 'course', materials: [['ice_wall'], ['ice_wall']] }], [texture('ice_wall')]);
    source.models[0].materials[0].name = 'Material.004';
    source.models[0].materials[1].name = 'Material.005';
    const result = buildTrackAssetEntries([source, source]);
    expect(result.materials.map((entry) => entry.displayName)).toEqual(['Ice wall', 'Ice wall (Track model)']);
    expect(result.textures[0].displayName).toBe('Ice wall');
    expect(matchesQuery(result.materials[0], 'material.004')).toBe(true);
    expect(matchesQuery(result.materials[0], 'ice wall')).toBe(true);
    expect(JSON.parse(browserEntryDrag(result.materials[0])!.value).materialName).toBe('Material.004');
    expect(JSON.parse(browserEntryDrag(result.textures[0])!.value).textureName).toBe('ice_wall');
  });

  it('compares the texture bytes at each offset before combining same-sized copies', () => {
    const files = ['a.brres', 'b.brres', 'c.brres'].map((path, dataOffset) =>
      archive(path, 'object', [], [texture('ice', { dataOffset, byteLength: 2 })]),
    );
    const bytes = new Map([
      ['a.brres', { bytes: new Uint8Array([1, 2]) }],
      ['b.brres', { bytes: new Uint8Array([0, 1, 3]) }],
      ['c.brres', { bytes: new Uint8Array([0, 0, 1, 2]) }],
    ]);
    const result = buildTrackAssetEntries(files, undefined, bytes);
    expect(result.textures.map((entry) => entry.archives)).toEqual([['a.brres', 'c.brres'], ['b.brres']]);
    expect(new Set(result.textures.map((entry) => entry.displayName)).size).toBe(2);
    expect(JSON.parse(browserEntryDrag(result.textures[1])!.value).archivePath).toBe('b.brres');
  });

  it('lists every material once with its texture', () => {
    expect(materials).toHaveLength(4);
    expect(new Set(materials.map((material) => material.id)).size).toBe(4);
    expect(materials[1].summary).toContain('flat colour');
  });

  it('shows a texture shared by several files once', () => {
    expect(textures.map((entry) => entry.name)).toEqual(['road', 'ef_sand', 'sky', 'kuribo_body']);
    const sand = textures.find((entry) => entry.name === 'ef_sand')!;
    expect(sand.archives).toEqual(['course_model.brres', 'vrcorn_model.brres']);
    expect(browserEntryDetail(sand)).toBe('In 2 files of this track');
  });

  it('keeps same-named textures of different sizes apart', () => {
    const result = buildTrackAssetEntries([
      archive('a.brres', 'object', [], [texture('t', { width: 32 })]),
      archive('b.brres', 'object', [], [texture('t', { width: 64 })]),
    ]);
    expect(result.textures).toHaveLength(2);
  });

  it('gives materials and textures a surface-drop payload', () => {
    const drag = browserEntryDrag(materials[0])!;
    expect(drag.type).toBe(MATERIAL_DRAG_TYPE);
    expect(JSON.parse(drag.value)).toEqual({ archivePath: 'course_model.brres', modelName: 'course', materialIndex: 0, materialName: 'mat_course_0' });
    const textureDrag = browserEntryDrag(textures[0])!;
    expect(textureDrag.type).toBe(TEXTURE_DRAG_TYPE);
    expect(JSON.parse(textureDrag.value)).toEqual({ archivePath: 'course_model.brres', textureName: 'road' });
    expect(browserEntryDrag(models[0])).toBeNull();
  });

  it('skips archives that could not be read', () => {
    const broken = { ...archive('bad.brres', 'object', [{ name: 'bad', materials: [] }]), error: 'nope' };
    expect(buildTrackAssetEntries([broken]).models).toEqual([]);
  });
});

describe('markers and My Assets', () => {
  it('drags markers with the section the viewport expects', () => {
    const start = buildMarkerEntries().find((entry) => entry.section === 'KTPT')!;
    expect(start.name).toBe('Start position');
    expect(browserEntryDrag(start)).toEqual({ type: POINT_DRAG_TYPE, value: 'KTPT' });
  });

  const asset = (overrides: Partial<LibraryAsset> = {}): LibraryAsset => ({
    id: 'a1',
    name: 'Big tree',
    fileName: 'big_tree.brres',
    size: 40960,
    addedAt: 0,
    models: ['big_tree'],
    textureCount: 3,
    thumbnail: null,
    ...overrides,
  });

  it('drags library models and refuses archives without one', () => {
    const [tree] = buildLibraryEntries([asset()]);
    expect(tree.id).toBe('library:a1');
    expect(browserEntryDrag(tree)).toEqual({ type: LIBRARY_ASSET_DRAG_TYPE, value: 'a1' });
    expect(matchesQuery(tree, 'big_tree.brres')).toBe(true);
    const [empty] = buildLibraryEntries([asset({ models: [] })]);
    expect(browserEntryDrag(empty)).toBeNull();
  });
});
