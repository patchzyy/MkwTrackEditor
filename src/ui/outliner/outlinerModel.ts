/**
 * Pure view model for the World Outliner: builds one tree from the track data and the course
 * model, then flattens, filters and range-selects over it. No React; unit tested.
 */

import type { ImportedMesh, MeshEdit } from '../../lib/brresEditor';
import type { CourseMeshInfo, CourseMeshList } from '../../lib/brres/courseMeshes';
import { tidyMeshName } from '../assetLabels';
export { tidyMeshName } from '../assetLabels';
import { getCameraTypeInfo } from '../../lib/cameraPreview';
import { GRAVITY_AREA_TYPE, GravityMode, getGravityMode, gravityModeOptions } from '../../lib/gravityField';
import { KMP_NULL_INDEX_8, KMP_NULL_INDEX_16, type KmpFile, type KmpPathGroup } from '../../lib/kmpFile';
import type { TrackIssue } from '../../lib/kmpValidation';
import { pathGroupColor } from '../kmp/kmpSections';
import { getObjectInfo } from '../objects/objectInfo';
import { meshKey, placedKey, type OutlinerCategory, type OutlinerKey, type OutlinerMeshEditState } from './types';

/** Which lucide icon a row draws; the component maps these to components. */
export type OutlinerIconKey =
  | 'folder'
  | 'start'
  | 'object'
  | 'checkpoint'
  | 'finishLine'
  | 'keyCheckpoint'
  | 'respawn'
  | 'driverPoint'
  | 'itemPoint'
  | 'routePoint'
  | 'area'
  | 'gravity'
  | 'cannon'
  | 'camera'
  | 'openingCamera'
  | 'goalCamera'
  | 'battle'
  | 'mesh'
  | 'placed';

export interface OutlinerNode {
  /** Row id. Items use their `OutlinerKey`; folders `cat:<category>` or `folder:<...>`. */
  id: string;
  kind: 'category' | 'folder' | 'item';
  category: OutlinerCategory;
  label: string;
  /** Right-aligned muted text: a hint for items, the item count for folders. */
  detail: string;
  icon: OutlinerIconKey;
  /** The selectable key of an item row; null for folders. */
  key: OutlinerKey | null;
  /** GOBJ object id of an object row, for its category icon. */
  objectId: number | null;
  /** Every item key under the row, in tree order. */
  keys: OutlinerKey[];
  children: OutlinerNode[];
  /** "Select all of this kind": items with the same kind share it. */
  kindId: string;
  /** Plural noun for the kind ("Item Boxes", "Checkpoints"). */
  kindPlural: string;
  /** The name used outside the tree, qualified with its group where that matters. */
  fullLabel: string;
  issueLevel: 'error' | 'warning' | null;
  /** Small colour swatch (path group colour). */
  accent: string | null;
  /** Drawn struck through and muted (a deleted mesh). */
  muted: boolean;
  renamable: boolean;
  /** Lower-cased search haystack: names, type words, raw names. */
  searchText: string;
}

export const CATEGORY_LABELS: Readonly<Record<OutlinerCategory, string>> = {
  start: 'Start positions',
  objects: 'Objects',
  checkpoints: 'Checkpoints',
  respawns: 'Respawn points',
  driverRoutes: 'Driver routes',
  itemRoutes: 'Item routes',
  objectRoutes: 'Object routes',
  areas: 'Areas',
  cannons: 'Cannon targets',
  cameras: 'Cameras',
  battle: 'Battle points',
  trackModel: 'Track model',
};

/** Extra words a category answers to in the search box. */
const CATEGORY_SEARCH: Readonly<Record<OutlinerCategory, string>> = {
  start: 'start position starting line grid',
  objects: 'object',
  checkpoints: 'checkpoint lap',
  respawns: 'respawn point',
  driverRoutes: 'driver route cpu enemy path point',
  itemRoutes: 'item route path point',
  objectRoutes: 'object route path point',
  areas: 'area volume trigger',
  cannons: 'cannon target',
  cameras: 'camera shot',
  battle: 'battle finish point',
  trackModel: 'track model mesh geometry',
};

export interface BuildOutlinerOptions {
  file: KmpFile | null;
  meshes: CourseMeshList | null;
  placedMeshes?: readonly ImportedMesh[];
  meshEditState?: ReadonlyMap<number, OutlinerMeshEditState>;
  issues?: readonly TrackIssue[];
  /** Human name of a GOBJ object id. Defaults to `getObjectInfo`. */
  objectName?: (objectId: number) => string;
}

/** "1 point" / "3 points". */
export function plural(count: number, one: string, many = pluralNoun(one)): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "Item Box" -> "Item Boxes", "Respawn point" -> "Respawn points", "Fairy" -> "Fairies". */
export function pluralNoun(noun: string): string {
  if (/(s|x|z|ch|sh)$/i.test(noun)) return `${noun}es`;
  if (/[^aeiou]y$/i.test(noun)) return `${noun.slice(0, -1)}ies`;
  return `${noun}s`;
}

interface ItemInit {
  key: OutlinerKey;
  category: OutlinerCategory;
  label: string;
  detail?: string;
  icon: OutlinerIconKey;
  kindId: string;
  kindPlural: string;
  fullLabel?: string;
  accent?: string | null;
  muted?: boolean;
  renamable?: boolean;
  search?: string;
  objectId?: number;
}

function item(init: ItemInit): OutlinerNode {
  const detail = init.detail ?? '';
  return {
    id: init.key,
    kind: 'item',
    category: init.category,
    label: init.label,
    detail,
    icon: init.icon,
    key: init.key,
    objectId: init.objectId ?? null,
    keys: [init.key],
    children: [],
    kindId: init.kindId,
    kindPlural: init.kindPlural,
    fullLabel: init.fullLabel ?? init.label,
    issueLevel: null,
    accent: init.accent ?? null,
    muted: init.muted ?? false,
    renamable: init.renamable ?? false,
    searchText: `${init.label} ${detail} ${init.search ?? ''} ${CATEGORY_SEARCH[init.category]}`.toLowerCase(),
  };
}

interface FolderInit {
  id: string;
  category: OutlinerCategory;
  label: string;
  children: OutlinerNode[];
  detail?: string;
  kind?: 'category' | 'folder';
  kindId?: string;
  kindPlural?: string;
  accent?: string | null;
  search?: string;
}

function folder(init: FolderInit): OutlinerNode {
  const keys = init.children.flatMap((child) => child.keys);
  const detail = init.detail ?? String(keys.length);
  return {
    id: init.id,
    kind: init.kind ?? 'folder',
    category: init.category,
    label: init.label,
    detail,
    icon: 'folder',
    key: null,
    objectId: null,
    keys,
    children: init.children,
    kindId: init.kindId ?? `cat:${init.category}`,
    kindPlural: init.kindPlural ?? CATEGORY_LABELS[init.category],
    fullLabel: init.label,
    issueLevel: null,
    accent: init.accent ?? null,
    muted: false,
    renamable: false,
    searchText: `${init.label} ${init.search ?? ''} ${CATEGORY_SEARCH[init.category]}`.toLowerCase(),
  };
}

/**
 * Items of one kind become a folder when there are two or more of them; a lone one sits
 * directly in its parent, so "Sun" is one row instead of a folder holding one row.
 */
function bucketed(
  category: OutlinerCategory,
  buckets: Array<{ id: string; label: string; children: OutlinerNode[]; search?: string }>,
): OutlinerNode[] {
  return buckets.map((bucket) =>
    bucket.children.length === 1
      ? bucket.children[0]
      : folder({
          id: `folder:${category}:${bucket.id}`,
          category,
          label: bucket.label,
          children: bucket.children,
          kindId: bucket.children[0]?.kindId,
          kindPlural: bucket.children[0]?.kindPlural,
          search: bucket.search,
        }),
  );
}

function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

function buildStart(file: KmpFile): OutlinerNode[] {
  const single = file.startPoints.length === 1;
  return file.startPoints.map((point, index) => {
    const label = single ? 'Start position' : `Start position ${index + 1}`;
    return item({
      key: `KTPT-${index}`,
      category: 'start',
      label,
      detail: point.playerIndex >= 0 ? `player ${point.playerIndex + 1}` : '',
      icon: 'start',
      kindId: 'cat:start',
      kindPlural: 'Start positions',
    });
  });
}

/** Grouped path sections (driver routes, item routes, checkpoints). One group skips the folder. */
function buildGroups(
  category: OutlinerCategory,
  groups: readonly KmpPathGroup[],
  describe: (globalIndex: number, localIndex: number, numberInSection: number) => Omit<ItemInit, 'category' | 'fullLabel' | 'accent'>,
): OutlinerNode[] {
  if (groups.length === 1) {
    const group = groups[0];
    const items: OutlinerNode[] = [];
    for (let local = 0; local < group.length; local++) items.push(item({ ...describe(group.start + local, local, group.start + local), category }));
    return items;
  }
  return groups.map((group, groupIndex) => {
    const groupLabel = `Group ${groupIndex + 1}`;
    const children: OutlinerNode[] = [];
    for (let local = 0; local < group.length; local++) {
      const described = describe(group.start + local, local, local);
      children.push(
        item({
          ...described,
          category,
          fullLabel: `${groupLabel} · ${described.label}`,
          accent: pathGroupColor(groupIndex),
        }),
      );
    }
    return folder({
      id: `folder:${category}:${groupIndex}`,
      category,
      label: groupLabel,
      children,
      accent: pathGroupColor(groupIndex),
      kindId: `cat:${category}`,
    });
  });
}

function buildCheckpoints(file: KmpFile): OutlinerNode[] {
  return buildGroups('checkpoints', file.checkpointGroups, (globalIndex, _local, number) => {
    const checkpoint = file.checkpoints[globalIndex];
    const type = checkpoint?.type ?? KMP_NULL_INDEX_8;
    const base = { key: `CKPT-${globalIndex}`, kindId: 'cat:checkpoints', kindPlural: 'Checkpoints' };
    if (type === 0) return { ...base, label: 'Finish line', detail: `checkpoint ${number + 1}`, icon: 'finishLine', search: 'lap counter key' };
    if (type !== KMP_NULL_INDEX_8) return { ...base, label: `Checkpoint ${number + 1}`, detail: `key ${type}`, icon: 'keyCheckpoint', search: 'key' };
    return { ...base, label: `Checkpoint ${number + 1}`, icon: 'checkpoint' };
  });
}

function buildPathPoints(file: KmpFile, category: 'driverRoutes' | 'itemRoutes'): OutlinerNode[] {
  const prefix = category === 'driverRoutes' ? 'ENPT' : 'ITPT';
  const groups = category === 'driverRoutes' ? file.enemyGroups : file.itemGroups;
  return buildGroups(category, groups, (globalIndex, _local, number) => ({
    key: `${prefix}-${globalIndex}`,
    label: `Point ${number + 1}`,
    icon: category === 'driverRoutes' ? 'driverPoint' : 'itemPoint',
    kindId: `cat:${category}`,
    kindPlural: category === 'driverRoutes' ? 'Driver route points' : 'Item route points',
  }));
}

function buildObjects(file: KmpFile, objectName: (objectId: number) => string): { nodes: OutlinerNode[]; labels: Map<number, string> } {
  const byName = new Map<string, number[]>();
  file.objects.forEach((object, index) => {
    const name = objectName(object.objectId);
    const list = byName.get(name) ?? [];
    list.push(index);
    byName.set(name, list);
  });
  const labels = new Map<number, string>();
  const buckets = [...byName.entries()]
    .sort((a, b) => naturalCompare(a[0], b[0]))
    .map(([name, indices]) => ({
      id: name.toLowerCase().replace(/\s+/g, '-'),
      label: name,
      children: indices.map((objectIndex, position) => {
        const object = file.objects[objectIndex];
        // Numbered within their kind: the fourth item box is "Item Box 4", whatever its record index.
        const label = indices.length === 1 ? name : `${name} ${position + 1}`;
        labels.set(objectIndex, label);
        return item({
          key: `GOBJ-${objectIndex}`,
          category: 'objects',
          label,
          detail: object.routeIndex !== KMP_NULL_INDEX_16 ? `route ${object.routeIndex + 1}` : '',
          icon: 'object',
          kindId: `object:${object.objectId}`,
          kindPlural: pluralNoun(name),
          objectId: object.objectId,
          search: getObjectInfo(object.objectId).category,
        });
      }),
    }));
  return { nodes: bucketed('objects', buckets), labels };
}

type CameraRole = 'opening' | 'selection' | 'goal' | 'replay' | 'pan' | 'unused';

const CAMERA_ROLE: Record<CameraRole, { one: string; folder: string; icon: OutlinerIconKey }> = {
  opening: { one: 'Opening shot', folder: 'Opening shots', icon: 'openingCamera' },
  selection: { one: 'Selection screen shot', folder: 'Selection screen shots', icon: 'openingCamera' },
  goal: { one: 'Goal camera', folder: 'Goal cameras', icon: 'goalCamera' },
  replay: { one: 'Replay camera', folder: 'Replay cameras', icon: 'camera' },
  pan: { one: 'Pan camera', folder: 'Pan cameras', icon: 'camera' },
  unused: { one: 'Unused camera', folder: 'Unused cameras', icon: 'camera' },
};

/** Camera indices in play order, starting at `first` and following each camera's next link. */
export function cameraChain(file: KmpFile, first: number): number[] {
  const order: number[] = [];
  const seen = new Set<number>();
  let index = first;
  while (index !== KMP_NULL_INDEX_8 && index >= 0 && index < file.cameras.length && !seen.has(index)) {
    seen.add(index);
    order.push(index);
    index = file.cameras[index].nextIndex;
  }
  return order;
}

/** A role name per camera: "Opening shot 2", "Replay camera 5", "Goal camera". */
export function cameraRoleLabels(file: KmpFile): Array<{ role: CameraRole; label: string }> {
  const roles: Array<{ role: CameraRole; order: number }> = file.cameras.map(() => ({ role: 'unused', order: 0 }));
  cameraChain(file, file.firstOpeningCamera).forEach((index, order) => (roles[index] = { role: 'opening', order }));
  cameraChain(file, file.firstSelectionCamera).forEach((index, order) => {
    if (roles[index].role !== 'opening') roles[index] = { role: 'selection', order };
  });
  const counters: Partial<Record<CameraRole, number>> = {};
  file.cameras.forEach((camera, index) => {
    if (roles[index].role === 'opening' || roles[index].role === 'selection') return;
    const usage = getCameraTypeInfo(camera.type).usage;
    const role: CameraRole = usage === 'goal' ? 'goal' : usage === 'replay' ? 'replay' : usage === 'opening' ? 'pan' : 'unused';
    const order = counters[role] ?? 0;
    counters[role] = order + 1;
    roles[index] = { role, order };
  });
  const totals: Partial<Record<CameraRole, number>> = {};
  for (const entry of roles) totals[entry.role] = (totals[entry.role] ?? 0) + 1;
  return roles.map(({ role, order }) => ({
    role,
    label: totals[role] === 1 ? CAMERA_ROLE[role].one : `${CAMERA_ROLE[role].one} ${order + 1}`,
  }));
}

function buildCameras(file: KmpFile, roles: ReturnType<typeof cameraRoleLabels>): OutlinerNode[] {
  const order: CameraRole[] = ['opening', 'selection', 'goal', 'replay', 'pan', 'unused'];
  return bucketed(
    'cameras',
    order
      .map((role) => {
        const indices = file.cameras.map((_, index) => index).filter((index) => roles[index].role === role);
        // Chain shots read in play order, not record order.
        if (role === 'opening' || role === 'selection') indices.sort((a, b) => naturalCompare(roles[a].label, roles[b].label));
        return {
          id: role,
          label: CAMERA_ROLE[role].folder,
          children: indices.map((index) =>
            item({
              key: `CAME-${index}`,
              category: 'cameras',
              label: roles[index].label,
              // The role already says what a chain shot or the goal camera is; replays differ by kind.
              detail: role === 'replay' || role === 'pan' || role === 'unused' ? getCameraTypeInfo(file.cameras[index].type).label.toLowerCase() : '',
              icon: CAMERA_ROLE[role].icon,
              kindId: `camera:${role}`,
              kindPlural: CAMERA_ROLE[role].folder,
              search: `${getCameraTypeInfo(file.cameras[index].type).name} camera`,
            }),
          ),
        };
      })
      .filter((bucket) => bucket.children.length > 0),
  );
}

/** What an area does, as a short noun. */
export function areaKindName(type: number): string {
  switch (type) {
    case 0x00: return 'Camera area';
    case 0x01: return 'Weather area';
    case 0x02: return 'Fog area';
    case 0x03: return 'Moving road';
    case 0x04: return 'CPU target area';
    case 0x05: return 'Minimap area';
    case 0x06: return 'Bloom area';
    case 0x07: return 'Boo area';
    case 0x08: return 'Object group area';
    case 0x09: return 'Object unload area';
    case 0x0a: return 'Fall boundary';
    case 0x0c: return 'Rail area';
    case 0x0d: return 'Pole bounce area';
    case 0x0e: return 'Air movement area';
    case 0x0f: return 'Teleport area';
    case 0x10: return 'Gravity area';
    case 0x11: return 'Launch pad trigger';
    case 0x12: return 'Launch pad direction';
    case GRAVITY_AREA_TYPE: return 'Gravity field';
    default: return `Area type ${type}`;
  }
}

function buildAreas(file: KmpFile, cameraLabels: ReturnType<typeof cameraRoleLabels>): OutlinerNode[] {
  const byType = new Map<number, number[]>();
  file.areas.forEach((area, index) => byType.set(area.type, [...(byType.get(area.type) ?? []), index]));
  const buckets = [...byType.entries()]
    .sort((a, b) => naturalCompare(areaKindName(a[0]), areaKindName(b[0])))
    .map(([type, indices]) => {
      const name = areaKindName(type);
      return {
        id: String(type),
        label: name,
        children: indices.map((areaIndex, position) => {
          const area = file.areas[areaIndex];
          let detail = '';
          if (type === 0x00 && area.cameraIndex !== KMP_NULL_INDEX_8) detail = cameraLabels[area.cameraIndex]?.label.toLowerCase() ?? `camera ${area.cameraIndex + 1}`;
          if (type === GRAVITY_AREA_TYPE) {
            const mode = getGravityMode({ routeIndex: area.routeIndex });
            detail = mode === GravityMode.Path ? 'gate' : (gravityModeOptions.find((option) => option.value === mode)?.label ?? '').toLowerCase();
          }
          return item({
            key: `AREA-${areaIndex}`,
            category: 'areas',
            label: indices.length === 1 ? name : `${name} ${position + 1}`,
            detail,
            icon: type === GRAVITY_AREA_TYPE || type === 0x10 ? 'gravity' : 'area',
            kindId: `area:${type}`,
            kindPlural: pluralNoun(name),
            search: area.shape === 1 ? 'cylinder' : 'box',
          });
        }),
      };
    });
  return bucketed('areas', buckets);
}

function buildRoutes(file: KmpFile, objectLabels: Map<number, string>, cameraLabels: ReturnType<typeof cameraRoleLabels>): OutlinerNode[] {
  const users: string[][] = file.routes.map(() => []);
  const addUser = (routeIndex: number, label: string) => {
    if (routeIndex >= 0 && routeIndex < users.length && !users[routeIndex].includes(label)) users[routeIndex].push(label);
  };
  file.objects.forEach((object, index) => addUser(object.routeIndex, objectLabels.get(index) ?? 'object'));
  file.cameras.forEach((camera, index) => addUser(camera.routeIndex, cameraLabels[index]?.label ?? 'camera'));
  // A gravity field's route byte is its mode, not a route.
  for (const area of file.areas) if (area.type !== GRAVITY_AREA_TYPE) addUser(area.routeIndex, areaKindName(area.type).toLowerCase());
  return file.routes.map((route, routeIndex) => {
    const label = `Route ${routeIndex + 1}`;
    const used = users[routeIndex];
    const detail = used.length === 0 ? 'unused' : used.length === 1 ? used[0] : `${used.length} users`;
    return folder({
      id: `folder:objectRoutes:${routeIndex}`,
      category: 'objectRoutes',
      label,
      detail,
      accent: pathGroupColor(routeIndex),
      kindId: 'cat:objectRoutes',
      search: used.length > 0 ? used.join(' ') : 'unused',
      children: route.points.map((_, pointIndex) =>
        item({
          key: `POTI-${routeIndex}-${pointIndex}`,
          category: 'objectRoutes',
          label: `Point ${pointIndex + 1}`,
          fullLabel: `${label} · Point ${pointIndex + 1}`,
          icon: 'routePoint',
          kindId: 'cat:objectRoutes',
          kindPlural: 'Route points',
          accent: pathGroupColor(routeIndex),
        }),
      ),
    });
  });
}

function numbered(category: OutlinerCategory, prefix: string, count: number, one: string, icon: OutlinerIconKey): OutlinerNode[] {
  const nodes: OutlinerNode[] = [];
  for (let index = 0; index < count; index++) {
    nodes.push(item({ key: `${prefix}-${index}`, category, label: `${one} ${index + 1}`, icon, kindId: `cat:${category}`, kindPlural: pluralNoun(one) }));
  }
  return nodes;
}

// ---------------------------------------------------------------------------
// Track model
// ---------------------------------------------------------------------------

/** The name a mesh row shows: the material says what a surface is more often than the shape. */
export function meshDisplayName(mesh: CourseMeshInfo): string {
  return tidyMeshName(mesh.materialName) ?? tidyMeshName(mesh.shapeName) ?? `Mesh ${mesh.drawOpIndex + 1}`;
}

function buildTrackModel(
  meshes: CourseMeshList | null,
  placed: readonly ImportedMesh[],
  editState: ReadonlyMap<number, OutlinerMeshEditState> | undefined,
): OutlinerNode[] {
  const nodes: OutlinerNode[] = [];
  if (placed.length > 0) {
    nodes.push(
      folder({
        id: 'folder:trackModel:placed',
        category: 'trackModel',
        label: 'Placed models',
        kindId: 'placed',
        kindPlural: 'Placed models',
        children: placed.map((mesh) =>
          item({
            key: placedKey(mesh.id),
            category: 'trackModel',
            label: mesh.label?.trim() || tidyMeshName(mesh.sourcePath.split('/').pop() ?? '') || 'Placed model',
            detail: mesh.sourceShape ? 'copy' : '',
            icon: 'placed',
            kindId: 'placed',
            kindPlural: 'Placed models',
            renamable: true,
            search: `${mesh.sourcePath} ${mesh.modelName}`,
          }),
        ),
      }),
    );
  }

  const list = meshes?.meshes ?? [];
  const names = list.map(meshDisplayName);
  const totals = new Map<string, number>();
  for (const name of names) totals.set(name, (totals.get(name) ?? 0) + 1);
  const seen = new Map<string, number>();
  const meshNodes = list.map((mesh, index) => {
    const base = names[index];
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    const label = (totals.get(base) ?? 0) > 1 ? `${base} ${count}` : base;
    const state = editState?.get(mesh.drawOpIndex);
    const detail = state?.deleted ? 'deleted' : state?.hidden ? 'hidden in game' : state?.moved ? 'moved' : mesh.list === 'translucent' ? 'see-through' : '';
    return item({
      key: meshKey(mesh.drawOpIndex),
      category: 'trackModel',
      label,
      detail,
      icon: 'mesh',
      kindId: 'mesh',
      kindPlural: 'Meshes',
      muted: state?.deleted ?? false,
      search: `${mesh.shapeName} ${mesh.materialName} ${mesh.nodeName}`,
    });
  });
  meshNodes.sort((a, b) => naturalCompare(a.label, b.label));
  nodes.push(...meshNodes);
  return nodes;
}

// ---------------------------------------------------------------------------
// The tree
// ---------------------------------------------------------------------------

function worse(a: 'error' | 'warning' | null, b: 'error' | 'warning' | null): 'error' | 'warning' | null {
  if (a === 'error' || b === 'error') return 'error';
  if (a === 'warning' || b === 'warning') return 'warning';
  return null;
}

function applyIssues(node: OutlinerNode, levels: Map<string, 'error' | 'warning'>): OutlinerNode {
  const children = node.children.map((child) => applyIssues(child, levels));
  let level = node.key ? levels.get(node.key) ?? null : null;
  for (const child of children) level = worse(level, child.issueLevel);
  return { ...node, children, issueLevel: level };
}

/**
 * The whole tree, one category node per non-empty category, in `OUTLINER_CATEGORIES` order.
 * Empty categories are left out.
 */
export function buildOutliner({ file, meshes, placedMeshes = [], meshEditState, issues = [], objectName = defaultObjectName }: BuildOutlinerOptions): OutlinerNode[] {
  const sections: Array<[OutlinerCategory, OutlinerNode[]]> = [];
  if (file) {
    const cameraLabels = cameraRoleLabels(file);
    const objects = buildObjects(file, objectName);
    sections.push(
      ['start', buildStart(file)],
      ['objects', objects.nodes],
      ['checkpoints', buildCheckpoints(file)],
      ['respawns', numbered('respawns', 'JGPT', file.respawnPoints.length, 'Respawn point', 'respawn')],
      ['driverRoutes', buildPathPoints(file, 'driverRoutes')],
      ['itemRoutes', buildPathPoints(file, 'itemRoutes')],
      ['objectRoutes', buildRoutes(file, objects.labels, cameraLabels)],
      ['areas', buildAreas(file, cameraLabels)],
      ['cannons', numbered('cannons', 'CNPT', file.cannonPoints.length, 'Cannon target', 'cannon')],
      ['cameras', buildCameras(file, cameraLabels)],
      ['battle', numbered('battle', 'MSPT', file.battleFinishPoints.length, 'Battle finish point', 'battle')],
    );
  }
  sections.push(['trackModel', buildTrackModel(meshes, placedMeshes, meshEditState)]);

  const levels = new Map<string, 'error' | 'warning'>();
  for (const issue of issues) {
    if (issue.entityId) levels.set(issue.entityId, worse(levels.get(issue.entityId) ?? null, issue.level) ?? issue.level);
  }

  return sections
    .filter(([, children]) => children.length > 0)
    .map(([category, children]) => {
      const node = folder({ id: `cat:${category}`, kind: 'category', category, label: CATEGORY_LABELS[category], children });
      // Route folders count routes, not the points inside them.
      if (category === 'objectRoutes') node.detail = String(children.length);
      return applyIssues(node, levels);
    });
}

/** `key -> name` for every item, so the Details header and status bar say what the tree says. */
export function buildOutlinerLabels(nodes: readonly OutlinerNode[]): Map<OutlinerKey, string> {
  const labels = new Map<OutlinerKey, string>();
  const walk = (node: OutlinerNode) => {
    if (node.key) labels.set(node.key, node.fullLabel);
    node.children.forEach(walk);
  };
  nodes.forEach(walk);
  return labels;
}

/** Every item node, depth first. */
export function collectItems(nodes: readonly OutlinerNode[]): OutlinerNode[] {
  const out: OutlinerNode[] = [];
  const walk = (node: OutlinerNode) => {
    if (node.key) out.push(node);
    node.children.forEach(walk);
  };
  nodes.forEach(walk);
  return out;
}

// ---------------------------------------------------------------------------
// Filtering, flattening, selection maths
// ---------------------------------------------------------------------------

/**
 * Keeps rows matching every word of `query` and rows in `categories` (all when null). A
 * matching folder keeps all of its children; otherwise only matching descendants survive.
 */
export function filterOutliner(nodes: readonly OutlinerNode[], query: string, categories: ReadonlySet<OutlinerCategory> | null = null): OutlinerNode[] {
  const inCategory = categories ? nodes.filter((node) => categories.has(node.category)) : [...nodes];
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return inCategory;
  const matches = (node: OutlinerNode) => terms.every((term) => node.searchText.includes(term));
  const walk = (node: OutlinerNode): OutlinerNode | null => {
    if (matches(node)) return node;
    const children = node.children.map(walk).filter((child): child is OutlinerNode => child !== null);
    if (children.length === 0) return null;
    const keys = children.flatMap((child) => child.keys);
    return { ...node, children, keys, detail: node.kind === 'item' ? node.detail : String(keys.length) };
  };
  return inCategory.map(walk).filter((node): node is OutlinerNode => node !== null);
}

export interface OutlinerRow {
  node: OutlinerNode;
  depth: number;
  expandable: boolean;
  expanded: boolean;
  parentId: string | null;
}

/** Depth-first rows honouring `expanded`. */
export function flattenOutliner(nodes: readonly OutlinerNode[], expanded: ReadonlySet<string>): OutlinerRow[] {
  const rows: OutlinerRow[] = [];
  const walk = (node: OutlinerNode, depth: number, parentId: string | null) => {
    const expandable = node.children.length > 0;
    const isExpanded = expandable && expanded.has(node.id);
    rows.push({ node, depth, expandable, expanded: isExpanded, parentId });
    if (isExpanded) for (const child of node.children) walk(child, depth + 1, node.id);
  };
  for (const node of nodes) walk(node, 0, null);
  return rows;
}

/** Ids of every folder in the tree (expand everything, e.g. while searching). */
export function allFolderIds(nodes: readonly OutlinerNode[]): Set<string> {
  const ids = new Set<string>();
  const walk = (node: OutlinerNode) => {
    if (node.children.length === 0) return;
    ids.add(node.id);
    node.children.forEach(walk);
  };
  nodes.forEach(walk);
  return ids;
}

/** Folder ids that must be open for the item `key` to show, root first. */
export function ancestorsOf(nodes: readonly OutlinerNode[], key: OutlinerKey): string[] {
  const walk = (list: readonly OutlinerNode[], trail: string[]): string[] | null => {
    for (const node of list) {
      if (node.key === key) return trail;
      if (node.children.length > 0 && node.keys.includes(key)) {
        const found = walk(node.children, [...trail, node.id]);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(nodes, []) ?? [];
}

/**
 * Keys covered by a shift-click from `anchorId` to `targetId` over the rendered rows. A
 * collapsed folder in the range brings everything inside it; an open one adds nothing of its
 * own because its children are rows in the range too.
 */
export function rangeKeys(rows: readonly OutlinerRow[], anchorId: string, targetId: string): OutlinerKey[] {
  const anchor = rows.findIndex((row) => row.node.id === anchorId);
  const target = rows.findIndex((row) => row.node.id === targetId);
  if (anchor < 0 || target < 0) return [];
  const [from, to] = anchor <= target ? [anchor, target] : [target, anchor];
  const out: OutlinerKey[] = [];
  const seen = new Set<OutlinerKey>();
  for (let index = from; index <= to; index++) {
    const row = rows[index];
    if (row.expanded) continue;
    for (const key of row.node.keys) {
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

/**
 * The selection after a click. Plain click replaces; Ctrl toggles the row (a folder toggles as
 * a whole: off when everything in it was selected, on otherwise); Shift selects the range
 * from the anchor, and Ctrl+Shift adds that range.
 */
export function clickSelection(
  current: readonly OutlinerKey[],
  rows: readonly OutlinerRow[],
  node: OutlinerNode,
  modifiers: { ctrl: boolean; shift: boolean },
  anchorId: string | null,
): { keys: OutlinerKey[]; mode: 'replace' | 'add' | 'toggle' | 'range' } {
  if (modifiers.shift && anchorId) {
    const range = rangeKeys(rows, anchorId, node.id);
    if (range.length > 0) {
      if (!modifiers.ctrl) return { keys: range, mode: 'range' };
      const set = new Set(current);
      return { keys: [...current, ...range.filter((key) => !set.has(key))], mode: 'add' };
    }
  }
  if (modifiers.ctrl) {
    const set = new Set(current);
    const allIn = node.keys.length > 0 && node.keys.every((key) => set.has(key));
    if (allIn) {
      const drop = new Set(node.keys);
      return { keys: current.filter((key) => !drop.has(key)), mode: 'toggle' };
    }
    return { keys: [...current, ...node.keys.filter((key) => !set.has(key))], mode: 'toggle' };
  }
  return { keys: [...node.keys], mode: 'replace' };
}

/** First row after `fromIndex` (wrapping) whose label starts with `prefix`, for type-to-jump. */
export function typeAheadMatch(rows: readonly OutlinerRow[], prefix: string, fromIndex: number): number {
  const needle = prefix.toLowerCase();
  if (!needle || rows.length === 0) return -1;
  for (let step = 0; step < rows.length; step++) {
    const index = (fromIndex + step + rows.length) % rows.length;
    if (rows[index].node.label.toLowerCase().startsWith(needle)) return index;
  }
  return -1;
}

// ---------------------------------------------------------------------------
// Defaults for optional props
// ---------------------------------------------------------------------------

export function defaultObjectName(objectId: number): string {
  return getObjectInfo(objectId).name;
}

/** Per draw call edit badges, read from the track's mesh edits. */
export function meshEditStateFromEdits(edits: readonly MeshEdit[] | undefined): Map<number, OutlinerMeshEditState> {
  const map = new Map<number, OutlinerMeshEditState>();
  for (const edit of edits ?? []) {
    const previous = map.get(edit.target.drawOpIndex);
    const { translation, rotation, scale } = edit.transform;
    const moved =
      translation.x !== 0 || translation.y !== 0 || translation.z !== 0 ||
      rotation.x !== 0 || rotation.y !== 0 || rotation.z !== 0 ||
      scale.x !== 1 || scale.y !== 1 || scale.z !== 1;
    map.set(edit.target.drawOpIndex, {
      hidden: (previous?.hidden ?? false) || !edit.visible,
      deleted: (previous?.deleted ?? false) || edit.deleted,
      moved: (previous?.moved ?? false) || moved,
    });
  }
  return map;
}
