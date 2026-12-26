/**
 * World Outliner contract. One tree of everything in the track: track data (start positions,
 * objects, checkpoints, respawns, routes, areas, cannons, cameras, battle points) and the
 * course model's meshes plus the models placed into it.
 *
 * How to mount it (the component is controlled and fills whatever box it is given):
 *
 *   import { WorldOutliner } from './outliner/WorldOutliner';
 *
 *   <WorldOutliner
 *     track={track}                                   // TrackDocument | null; reads track.kmpFile
 *     meshes={meshList}                               // listCourseMeshes(course_model.brres) | null
 *     placedMeshes={...}                              // optional; defaults to track.importedMeshes
 *     meshEditState={...}                             // optional; defaults to what track.meshEdits says
 *     issues={validation}                             // optional, warning icons on rows
 *     selection={selectedKeys}                        // OutlinerKey[] (entity ids as-is, see below)
 *     primary={primaryKey}
 *     hiddenCategories={hiddenCategories}             // ReadonlySet<OutlinerCategory>
 *     hiddenItems={hiddenKeys}                        // ReadonlySet<OutlinerKey>
 *     onSelect={(keys, info) => applySelection(keys, info.primary)}
 *     onFocus={(keys) => frame(keys)}                 // double-click, F, context menu "Focus"
 *     onToggleVisibility={(change) => ...}            // eye column and Hide/Show menu items
 *     onDuplicate={(keys) => ...}                     // optional; menu item hidden without it
 *     onDelete={(keys) => ...}                        // optional; Delete key and menu item
 *     onRename={(key, name) => ...}                   // optional; F2, only placed models have names
 *   />
 *
 * Keys. Track-data rows use the KMP entity id unchanged (`GOBJ-7`, `CKPT-12`, `POTI-1-2`,
 * `CAME-0`, ...), so they drop straight into `useSelection`. Mesh rows use `mesh:<drawOpIndex>`
 * and placed models `placed:<ImportedMesh.id>`; `parseOutlinerKey` / `meshKey` / `placedKey`
 * convert. Folder rows are never reported: clicking one selects every item under it.
 *
 * Selection made elsewhere (a viewport click) is revealed: its folders open and the row
 * scrolls into view. The tree's names are the app's names for things: `buildOutlinerLabels`
 * (in `outlinerModel.ts`) gives `entityId -> label` for the Details header and status bar.
 */

import type { ImportedMesh } from '../../lib/brresEditor';
import type { CourseMeshList } from '../../lib/brres/courseMeshes';
import type { TrackIssue } from '../../lib/kmpValidation';
import type { TrackDocument } from '../../lib/track';
import type { KmpVisibilityKey } from '../kmp/kmpSections';

/** A selectable row: a KMP entity id, `mesh:<drawOpIndex>` or `placed:<id>`. */
export type OutlinerKey = string;

export type OutlinerItemRef =
  | { kind: 'entity'; entityId: string }
  | { kind: 'mesh'; drawOpIndex: number }
  | { kind: 'placed'; id: string };

/** Top-level folders, in the order the tree shows them. Each has an eye toggle. */
export type OutlinerCategory =
  | 'start'
  | 'objects'
  | 'checkpoints'
  | 'respawns'
  | 'driverRoutes'
  | 'itemRoutes'
  | 'objectRoutes'
  | 'areas'
  | 'cannons'
  | 'cameras'
  | 'battle'
  | 'trackModel';

export const OUTLINER_CATEGORIES: readonly OutlinerCategory[] = [
  'start',
  'objects',
  'checkpoints',
  'respawns',
  'driverRoutes',
  'itemRoutes',
  'objectRoutes',
  'areas',
  'cannons',
  'cameras',
  'battle',
  'trackModel',
];

/**
 * The viewport layers each category's eye controls, for `Noclip3DViewport`'s
 * `sectionVisibility`. The track model has no KMP layer; hide it through the mesh scene.
 */
export const OUTLINER_CATEGORY_LAYERS: Readonly<Record<OutlinerCategory, readonly KmpVisibilityKey[]>> = {
  start: ['KTPT'],
  objects: ['GOBJ'],
  checkpoints: ['CKPT'],
  respawns: ['JGPT'],
  driverRoutes: ['ENPT'],
  itemRoutes: ['ITPT'],
  objectRoutes: ['POTI_OBJECT', 'POTI_CAMERA'],
  areas: ['AREA'],
  cannons: ['CNPT'],
  cameras: ['CAME'],
  battle: ['MSPT'],
  trackModel: [],
};

export interface OutlinerSelectInfo {
  /** The row the user acted on last; the Details panel shows this one. */
  primary: OutlinerKey | null;
  /**
   * How `keys` was produced. `keys` is always the complete new selection, so the caller can
   * just apply it; the mode is for callers that care (status text, analytics).
   */
  mode: 'replace' | 'add' | 'toggle' | 'range';
}

/** One eye click or Hide/Show menu item. Categories and items are listed separately. */
export interface OutlinerVisibilityChange {
  categories: OutlinerCategory[];
  keys: OutlinerKey[];
  visible: boolean;
}

/** What the mesh rows need to badge an edited draw call. Matches `useModelEditing`'s map. */
export interface OutlinerMeshEditState {
  hidden: boolean;
  deleted: boolean;
  moved: boolean;
}

export interface WorldOutlinerProps {
  track: TrackDocument | null;
  meshes: CourseMeshList | null;
  /** Models placed as scenery. Defaults to `track.importedMeshes`. */
  placedMeshes?: readonly ImportedMesh[];
  /** Per draw call edit badges. Defaults to what `track.meshEdits` says. */
  meshEditState?: ReadonlyMap<number, OutlinerMeshEditState>;
  issues?: readonly TrackIssue[];

  selection: readonly OutlinerKey[];
  primary?: OutlinerKey | null;

  hiddenCategories?: ReadonlySet<OutlinerCategory>;
  hiddenItems?: ReadonlySet<OutlinerKey>;

  /**
   * Overrides the name of an object type (`GOBJ` object id). Defaults to `getObjectInfo`
   * from `src/ui/objects/objectInfo.ts`, then the known-object name table.
   */
  objectName?: (objectId: number) => string;

  onSelect: (keys: OutlinerKey[], info: OutlinerSelectInfo) => void;
  onFocus?: (keys: OutlinerKey[]) => void;
  onToggleVisibility?: (change: OutlinerVisibilityChange) => void;
  onDuplicate?: (keys: OutlinerKey[]) => void;
  onDelete?: (keys: OutlinerKey[]) => void;
  /** Only rows whose data carries a name (placed models) offer Rename. */
  onRename?: (key: OutlinerKey, name: string) => void;
  /** Adds a "Track settings" row above the tree (laps, grid, speed) that opens them. */
  onOpenTrackSettings?: () => void;
  /** Highlights the Track settings row while they are shown. */
  trackSettingsActive?: boolean;

  className?: string;
}

const MESH_PREFIX = 'mesh:';
const PLACED_PREFIX = 'placed:';

export function meshKey(drawOpIndex: number): OutlinerKey {
  return `${MESH_PREFIX}${drawOpIndex}`;
}

export function placedKey(id: string): OutlinerKey {
  return `${PLACED_PREFIX}${id}`;
}

export function parseOutlinerKey(key: OutlinerKey): OutlinerItemRef {
  if (key.startsWith(MESH_PREFIX)) return { kind: 'mesh', drawOpIndex: Number(key.slice(MESH_PREFIX.length)) };
  if (key.startsWith(PLACED_PREFIX)) return { kind: 'placed', id: key.slice(PLACED_PREFIX.length) };
  return { kind: 'entity', entityId: key };
}
