import { describe, expect, it } from 'vitest';
import type { CourseMeshInfo, CourseMeshList } from '../../lib/brres/courseMeshes';
import { GRAVITY_AREA_TYPE } from '../../lib/gravityField';
import { KMP_NULL_INDEX_8, KMP_NULL_INDEX_16, createEmptyKmpFile, type KmpArea, type KmpCamera, type KmpFile, type KmpObject } from '../../lib/kmpFile';
import { createEnemyPoint, setCheckpointGraph, setEnemyPathGraph } from '../../lib/kmpGraph';
import {
  allFolderIds,
  ancestorsOf,
  buildOutliner,
  buildOutlinerLabels,
  cameraRoleLabels,
  clickSelection,
  collectItems,
  filterOutliner,
  flattenOutliner,
  meshDisplayName,
  pluralNoun,
  rangeKeys,
  tidyMeshName,
  typeAheadMatch,
  type OutlinerNode,
} from './outlinerModel';
import { meshKey, parseOutlinerKey, placedKey } from './types';

const objectName = (objectId: number) => (objectId === 0x65 ? 'Item Box' : objectId === 0x191 ? 'Goomba' : objectId === 0x6f ? 'Sun' : `Object ${objectId}`);

function object(objectId: number, routeIndex = KMP_NULL_INDEX_16): KmpObject {
  return {
    objectId,
    extendedPresence: 0,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    routeIndex,
    settings: [0, 0, 0, 0, 0, 0, 0, 0],
    presenceFlags: 0x3f,
  };
}

function camera(type: number, nextIndex = KMP_NULL_INDEX_8, routeIndex = KMP_NULL_INDEX_8): KmpCamera {
  return { type, nextIndex, routeIndex } as unknown as KmpCamera;
}

function area(type: number, extra: Partial<KmpArea> = {}): KmpArea {
  return { type, shape: 0, cameraIndex: KMP_NULL_INDEX_8, priority: 0, routeIndex: KMP_NULL_INDEX_8, enemyPointIndex: KMP_NULL_INDEX_8, ...extra } as unknown as KmpArea;
}

function sampleFile(): KmpFile {
  const base = createEmptyKmpFile();
  const withEnemy = setEnemyPathGraph(base, {
    kind: 'enemy',
    groups: [
      { points: [createEnemyPoint({ x: 0, y: 0, z: 0 }), createEnemyPoint({ x: 100, y: 0, z: 0 })], prev: [], next: [1], linkFlags: 0 },
      { points: [createEnemyPoint({ x: 200, y: 0, z: 0 })], prev: [0], next: [], linkFlags: 0 },
    ],
  });
  const withCheckpoints = setCheckpointGraph(withEnemy, {
    kind: 'checkpoint',
    groups: [
      {
        points: [
          { x1: -500, z1: 0, x2: 500, z2: 0, respawnIndex: 0, type: 0, prev: KMP_NULL_INDEX_8, next: KMP_NULL_INDEX_8 },
          { x1: -500, z1: 900, x2: 500, z2: 900, respawnIndex: KMP_NULL_INDEX_8, type: KMP_NULL_INDEX_8, prev: KMP_NULL_INDEX_8, next: KMP_NULL_INDEX_8 },
          { x1: -500, z1: 1800, x2: 500, z2: 1800, respawnIndex: 0, type: 1, prev: KMP_NULL_INDEX_8, next: KMP_NULL_INDEX_8 },
        ],
        prev: [],
        next: [],
        linkFlags: 0,
      },
    ],
  });
  return {
    ...withCheckpoints,
    startPoints: [{ position: { x: 0, y: 100, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, playerIndex: -1, padding: 0 }],
    respawnPoints: [{ position: { x: 0, y: 50, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, id: 0, extraUserData: -1 }],
    objects: [object(0x65), object(0x65), object(0x191, 0), object(0x6f)],
    routes: [
      { smooth: 0, forwardBackward: 0, points: [{ position: { x: 0, y: 0, z: 0 }, setting1: 10, setting2: 0 }, { position: { x: 500, y: 0, z: 0 }, setting1: 10, setting2: 0 }] },
      { smooth: 0, forwardBackward: 0, points: [{ position: { x: 0, y: 0, z: 0 }, setting1: 10, setting2: 0 }] },
    ],
    // Opening chain 2 -> 0 -> 3; camera 1 is the goal camera, 4 a replay camera.
    cameras: [camera(5, 3), camera(0), camera(5, 0), camera(6), camera(1)],
    firstOpeningCamera: 2,
    firstSelectionCamera: 2,
    areas: [area(0, { cameraIndex: 4 }), area(0, { cameraIndex: 4 }), area(GRAVITY_AREA_TYPE, { routeIndex: 0 }), area(0x0a)],
  };
}

function mesh(drawOpIndex: number, shapeName: string, materialName: string, list: 'opaque' | 'translucent' = 'opaque'): CourseMeshInfo {
  return { drawOpIndex, shapeIndex: drawOpIndex, shapeName, materialName, nodeId: 0, nodeName: 'root', modelName: 'course', list, triangleCount: 10, vertexCount: 30 };
}

const meshes: CourseMeshList = {
  modelName: 'course',
  nodeNames: new Map([[0, 'root']]),
  meshes: [mesh(0, 'Polygon.017', 'Road'), mesh(1, 'lightmap.003Mesh', 'Material.004'), mesh(2, 'Plane.004Mesh', 'Material.002'), mesh(3, 'Polygon.003', 'Lake_Edge', 'translucent')],
};

function find(nodes: readonly OutlinerNode[], id: string): OutlinerNode {
  const stack = [...nodes];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.id === id) return node;
    stack.push(...node.children);
  }
  throw new Error(`no node ${id}`);
}

const tree = () => buildOutliner({ file: sampleFile(), meshes, objectName });

describe('buildOutliner', () => {
  it('lists every non-empty category in order and leaves empty ones out', () => {
    expect(tree().map((node) => node.label)).toEqual([
      'Start positions',
      'Objects',
      'Checkpoints',
      'Respawn points',
      'Driver routes',
      'Object routes',
      'Areas',
      'Cameras',
      'Track model',
    ]);
  });

  it('puts the whole track model in the tree even without track data', () => {
    const nodes = buildOutliner({ file: null, meshes, objectName });
    expect(nodes.map((node) => node.category)).toEqual(['trackModel']);
    expect(nodes[0].keys).toHaveLength(4);
  });

  it('groups objects by kind with a count, and leaves a lone object as a plain row', () => {
    const objects = find(tree(), 'cat:objects');
    expect(objects.children.map((child) => [child.label, child.kind, child.detail])).toEqual([
      ['Goomba', 'item', 'route 1'],
      ['Item Box', 'folder', '2'],
      ['Sun', 'item', ''],
    ]);
    expect(find(tree(), 'folder:objects:item-box').children.map((child) => child.label)).toEqual(['Item Box 1', 'Item Box 2']);
    expect(objects.keys).toEqual(['GOBJ-2', 'GOBJ-0', 'GOBJ-1', 'GOBJ-3']);
  });

  it('marks the finish line and key checkpoints, and skips the folder for a single group', () => {
    const checkpoints = find(tree(), 'cat:checkpoints');
    expect(checkpoints.children.map((child) => [child.label, child.detail, child.icon])).toEqual([
      ['Finish line', 'checkpoint 1', 'finishLine'],
      ['Checkpoint 2', '', 'checkpoint'],
      ['Checkpoint 3', 'key 1', 'keyCheckpoint'],
    ]);
  });

  it('keeps several path groups as folders, numbering points within their group', () => {
    const driver = find(tree(), 'cat:driverRoutes');
    expect(driver.children.map((child) => [child.label, child.detail])).toEqual([
      ['Group 1', '2'],
      ['Group 2', '1'],
    ]);
    expect(driver.children[1].children[0]).toMatchObject({ key: 'ENPT-2', label: 'Point 1', fullLabel: 'Group 2 · Point 1' });
  });

  it('names cameras by their role, in play order', () => {
    expect(cameraRoleLabels(sampleFile()).map((entry) => entry.label)).toEqual(['Opening shot 2', 'Goal camera', 'Opening shot 1', 'Opening shot 3', 'Replay camera']);
    const cameras = find(tree(), 'cat:cameras');
    expect(cameras.children.map((child) => child.label)).toEqual(['Opening shots', 'Goal camera', 'Replay camera']);
    expect(find(tree(), 'folder:cameras:opening').children.map((child) => child.key)).toEqual(['CAME-2', 'CAME-0', 'CAME-3']);
  });

  it('names areas by what they do and says which camera a camera area uses', () => {
    const areas = find(tree(), 'cat:areas');
    expect(areas.children.map((child) => child.label)).toEqual(['Camera area', 'Fall boundary', 'Gravity field']);
    expect(find(tree(), 'folder:areas:0').children.map((child) => [child.label, child.detail])).toEqual([
      ['Camera area 1', 'replay camera'],
      ['Camera area 2', 'replay camera'],
    ]);
  });

  it('says who uses each object route and counts routes, not points', () => {
    const routes = find(tree(), 'cat:objectRoutes');
    expect(routes.detail).toBe('2');
    expect(routes.children.map((child) => [child.label, child.detail])).toEqual([
      ['Route 1', 'Goomba'],
      ['Route 2', 'unused'],
    ]);
  });

  it('names meshes cleanly and lists placed models first', () => {
    const nodes = buildOutliner({
      file: null,
      meshes,
      objectName,
      placedMeshes: [{ id: 'p1', sourcePath: 'Objects/tree.brres', modelName: 'tree', transform: { translation: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } }, visible: true, label: 'Big tree' }],
      meshEditState: new Map([[0, { hidden: false, deleted: true, moved: false }]]),
    });
    const model = nodes[0];
    expect(model.children.map((child) => [child.label, child.detail])).toEqual([
      ['Placed models', '1'],
      ['Lake Edge', 'see-through'],
      ['Lightmap 3', ''],
      ['Mesh 3', ''],
      ['Road', 'deleted'],
    ]);
    expect(find(nodes, placedKey('p1'))).toMatchObject({ label: 'Big tree', renamable: true });
    expect(find(nodes, meshKey(0)).muted).toBe(true);
  });

  it('rolls validation problems up to the folders', () => {
    const nodes = buildOutliner({ file: sampleFile(), meshes: null, objectName, issues: [{ level: 'warning', code: 'x', message: 'x', entityId: 'GOBJ-1' }] });
    expect(find(nodes, 'GOBJ-1').issueLevel).toBe('warning');
    expect(find(nodes, 'folder:objects:item-box').issueLevel).toBe('warning');
    expect(find(nodes, 'cat:objects').issueLevel).toBe('warning');
    expect(find(nodes, 'cat:checkpoints').issueLevel).toBeNull();
  });

  it('gives the rest of the app the same names', () => {
    const labels = buildOutlinerLabels(tree());
    expect(labels.get('GOBJ-1')).toBe('Item Box 2');
    expect(labels.get('ENPT-2')).toBe('Group 2 · Point 1');
    expect(labels.get('POTI-0-1')).toBe('Route 1 · Point 2');
    expect(labels.get('CAME-2')).toBe('Opening shot 1');
    expect(labels.get(meshKey(3))).toBe('Lake Edge');
  });
});

describe('names', () => {
  it('tidies exporter mesh names and rejects generic ones', () => {
    expect(tidyMeshName('Concrete_Road-diffuse-Material')).toBe('Concrete Road');
    expect(tidyMeshName('Goaroundthelighthouse.001___lighthousesign.png')).toBe('Goaroundthelighthouse 1');
    expect(tidyMeshName('lightmap.003Mesh')).toBe('Lightmap 3');
    expect(tidyMeshName('Material.004')).toBeNull();
    expect(tidyMeshName('Polygon.017')).toBeNull();
    expect(tidyMeshName('Plane.004Mesh')).toBeNull();
    expect(meshDisplayName(mesh(9, 'Polygon', ''))).toBe('Mesh 10');
  });

  it('pluralises kind names', () => {
    expect(pluralNoun('Item Box')).toBe('Item Boxes');
    expect(pluralNoun('Goomba')).toBe('Goombas');
    expect(pluralNoun('Fairy')).toBe('Fairies');
    expect(pluralNoun('Bush')).toBe('Bushes');
  });

  it('round-trips keys', () => {
    expect(parseOutlinerKey(meshKey(7))).toEqual({ kind: 'mesh', drawOpIndex: 7 });
    expect(parseOutlinerKey(placedKey('imported-2'))).toEqual({ kind: 'placed', id: 'imported-2' });
    expect(parseOutlinerKey('POTI-1-2')).toEqual({ kind: 'entity', entityId: 'POTI-1-2' });
  });
});

describe('filterOutliner', () => {
  it('matches names and kind words, keeping a matching folder whole', () => {
    const goomba = filterOutliner(tree(), 'goomba');
    // The Goomba's route says who uses it, so it is found too.
    expect(collectItems(goomba).map((node) => node.key)).toEqual(['GOBJ-2', 'POTI-0-0', 'POTI-0-1']);
    const unused = filterOutliner(tree(), 'unused');
    expect(unused.map((node) => node.category)).toEqual(['objectRoutes']);
    expect(unused[0].children.map((node) => [node.label, node.keys.length])).toEqual([['Route 2', 1]]);
    // Kind words find whole categories: every camera, plus the areas that use one.
    const cameras = filterOutliner(tree(), 'camera');
    expect(cameras.map((node) => node.category)).toEqual(['areas', 'cameras']);
    expect(cameras[1].keys).toHaveLength(5);
  });

  it('matches raw mesh names too and recounts the folders it trims', () => {
    const result = filterOutliner(tree(), 'lightmap');
    expect(result).toHaveLength(1);
    expect(result[0].detail).toBe('1');
    expect(filterOutliner(tree(), 'finish')[0].children.map((node) => node.label)).toEqual(['Finish line']);
  });

  it('filters by kind', () => {
    expect(filterOutliner(tree(), '', new Set(['cameras', 'areas'])).map((node) => node.category)).toEqual(['areas', 'cameras']);
  });
});

describe('rows and selection', () => {
  const nodes = tree();
  const expanded = new Set(['cat:objects', 'folder:objects:item-box', 'cat:checkpoints']);
  const rows = flattenOutliner(nodes, expanded);

  it('flattens only the open folders', () => {
    expect(rows.slice(0, 8).map((row) => `${'  '.repeat(row.depth)}${row.node.label}`)).toEqual([
      'Start positions',
      'Objects',
      '  Goomba',
      '  Item Box',
      '    Item Box 1',
      '    Item Box 2',
      '  Sun',
      'Checkpoints',
    ]);
    expect(rows[4].parentId).toBe('folder:objects:item-box');
  });

  it('finds the folders to open for a selection', () => {
    expect(ancestorsOf(nodes, 'GOBJ-1')).toEqual(['cat:objects', 'folder:objects:item-box']);
    expect(ancestorsOf(nodes, 'ENPT-2')).toEqual(['cat:driverRoutes', 'folder:driverRoutes:1']);
    expect(ancestorsOf(nodes, 'nope')).toEqual([]);
    expect(allFolderIds(nodes).has('folder:objects:item-box')).toBe(true);
  });

  it('range-selects visible rows, bringing in everything inside a closed folder', () => {
    expect(rangeKeys(rows, 'GOBJ-2', 'GOBJ-3')).toEqual(['GOBJ-2', 'GOBJ-0', 'GOBJ-1', 'GOBJ-3']);
    expect(rangeKeys(rows, 'GOBJ-3', 'cat:start')).toEqual(['KTPT-0', 'GOBJ-2', 'GOBJ-0', 'GOBJ-1', 'GOBJ-3']);
    const closed = flattenOutliner(nodes, new Set(['cat:objects']));
    expect(rangeKeys(closed, 'GOBJ-2', 'GOBJ-3')).toEqual(['GOBJ-2', 'GOBJ-0', 'GOBJ-1', 'GOBJ-3']);
  });

  it('replaces, toggles and extends like Unreal', () => {
    const itemBoxes = find(nodes, 'folder:objects:item-box');
    const goomba = find(nodes, 'GOBJ-2');
    expect(clickSelection(['CKPT-0'], rows, goomba, { ctrl: false, shift: false }, null)).toEqual({ keys: ['GOBJ-2'], mode: 'replace' });
    expect(clickSelection(['CKPT-0'], rows, goomba, { ctrl: true, shift: false }, null)).toEqual({ keys: ['CKPT-0', 'GOBJ-2'], mode: 'toggle' });
    expect(clickSelection(['CKPT-0', 'GOBJ-2'], rows, goomba, { ctrl: true, shift: false }, null)).toEqual({ keys: ['CKPT-0'], mode: 'toggle' });
    // A folder click selects its children; Ctrl on a fully selected folder drops them all.
    expect(clickSelection([], rows, itemBoxes, { ctrl: false, shift: false }, null).keys).toEqual(['GOBJ-0', 'GOBJ-1']);
    expect(clickSelection(['GOBJ-0', 'GOBJ-1', 'KTPT-0'], rows, itemBoxes, { ctrl: true, shift: false }, null).keys).toEqual(['KTPT-0']);
    expect(clickSelection(['GOBJ-2'], rows, find(nodes, 'GOBJ-1'), { ctrl: false, shift: true }, 'GOBJ-2')).toEqual({ keys: ['GOBJ-2', 'GOBJ-0', 'GOBJ-1'], mode: 'range' });
    expect(clickSelection(['KTPT-0'], rows, find(nodes, 'GOBJ-0'), { ctrl: true, shift: true }, 'GOBJ-2')).toEqual({ keys: ['KTPT-0', 'GOBJ-2', 'GOBJ-0'], mode: 'add' });
  });

  it('jumps to the next row whose name starts with the typed text', () => {
    expect(rows[typeAheadMatch(rows, 'i', 0)].node.label).toBe('Item Box');
    expect(rows[typeAheadMatch(rows, 'i', 4)].node.label).toBe('Item Box 1');
    expect(rows[typeAheadMatch(rows, 'item box 2', 0)].node.label).toBe('Item Box 2');
    expect(typeAheadMatch(rows, 'zzz', 0)).toBe(-1);
  });
});
