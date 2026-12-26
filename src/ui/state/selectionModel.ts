import { meshTargetKey, type EditorMeshTarget } from '../../lib/brresEditor';

/**
 * The editor's one selection: track data (KMP entity ids, cameras included), pieces of the track
 * model and placed models, mixed freely. A plain click replaces it; Ctrl/Shift add to it.
 */
export interface SelectionState {
  /** KMP entity ids, in the order they were picked. */
  ids: string[];
  /** The entity Details shows when only track data is selected. */
  primary: string | null;
  meshes: EditorMeshTarget[];
  /** `ImportedMesh.id`s. */
  placedIds: string[];
}

export const EMPTY_SELECTION: SelectionState = { ids: [], primary: null, meshes: [], placedIds: [] };

export function selectionSize(state: SelectionState): number {
  return state.ids.length + state.meshes.length + state.placedIds.length;
}

export function isSelectionEmpty(state: SelectionState): boolean {
  return selectionSize(state) === 0;
}

function unique<T>(values: readonly T[], key: (value: T) => string = String): T[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const id = key(value);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** Replaces the track-data part; `keepOthers` keeps meshes and placed models (an additive pick). */
export function withEntities(state: SelectionState, ids: readonly string[], primary: string | null = ids.at(-1) ?? null, keepOthers = false): SelectionState {
  const nextIds = unique(ids);
  return {
    ids: nextIds,
    primary: primary !== null && nextIds.includes(primary) ? primary : nextIds.at(-1) ?? null,
    meshes: keepOthers ? state.meshes : [],
    placedIds: keepOthers ? state.placedIds : [],
  };
}

/** A click on one entity: replaces everything, or toggles it in the selection when additive. */
export function selectEntityIn(state: SelectionState, id: string | null, additive: boolean): SelectionState {
  if (!id) return additive ? state : EMPTY_SELECTION;
  if (!additive) return withEntities(state, [id], id);
  const has = state.ids.includes(id);
  const ids = has ? state.ids.filter((value) => value !== id) : [...state.ids, id];
  return withEntities(state, ids, has ? ids.at(-1) ?? null : id, true);
}

/** A marquee or "select all of a kind": replaces everything, or adds to it. */
export function selectEntitiesIn(state: SelectionState, ids: readonly string[], additive: boolean): SelectionState {
  if (!additive) return withEntities(state, ids);
  return withEntities(state, [...state.ids, ...ids], ids.at(-1) ?? state.primary, true);
}

/**
 * The viewport reports its whole mesh selection after every mesh click. A plain click on a mesh
 * replaces everything; an empty report clears only the meshes; an additive one keeps the rest.
 */
export function withMeshes(state: SelectionState, targets: readonly EditorMeshTarget[], additive: boolean): SelectionState {
  const meshes = unique(targets, meshTargetKey);
  if (additive || meshes.length === 0) return { ...state, meshes };
  return { ids: [], primary: null, meshes, placedIds: [] };
}

/** A click on a placed model: replaces everything, or toggles it when additive. */
export function selectPlacedIn(state: SelectionState, id: string | null, additive: boolean): SelectionState {
  if (!id) return additive ? state : { ...state, placedIds: [] };
  if (!additive) return { ids: [], primary: null, meshes: [], placedIds: [id] };
  const placedIds = state.placedIds.includes(id) ? state.placedIds.filter((value) => value !== id) : [...state.placedIds, id];
  return { ...state, placedIds };
}

export function sameSelection(a: SelectionState, b: SelectionState): boolean {
  return (
    a.primary === b.primary &&
    a.ids.length === b.ids.length &&
    a.ids.every((id, index) => id === b.ids[index]) &&
    a.placedIds.length === b.placedIds.length &&
    a.placedIds.every((id, index) => id === b.placedIds[index]) &&
    a.meshes.length === b.meshes.length &&
    a.meshes.every((target, index) => meshTargetKey(target) === meshTargetKey(b.meshes[index]))
  );
}

/** True when more than one kind (track data, meshes, placed models) is selected. */
export function isMixedSelection(state: SelectionState): boolean {
  return [state.ids.length, state.meshes.length, state.placedIds.length].filter((count) => count > 0).length > 1;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * "3 objects, 2 meshes": what a mixed selection holds. `kindOf` names the kind of a track-data id
 * in the singular and plural ("object"/"objects"); ids of different kinds are counted apart.
 */
export function describeSelection(state: SelectionState, kindOf: (id: string) => { one: string; many: string }): string {
  const parts: string[] = [];
  const counts = new Map<string, { one: string; many: string; count: number }>();
  for (const id of state.ids) {
    const kind = kindOf(id);
    const entry = counts.get(kind.one) ?? { ...kind, count: 0 };
    entry.count += 1;
    counts.set(kind.one, entry);
  }
  for (const entry of counts.values()) parts.push(plural(entry.count, entry.one, entry.many));
  if (state.meshes.length > 0) parts.push(plural(state.meshes.length, 'mesh', 'meshes'));
  if (state.placedIds.length > 0) parts.push(plural(state.placedIds.length, 'placed model', 'placed models'));
  return parts.join(', ');
}

const ENTITY_KINDS: Readonly<Record<string, { one: string; many: string }>> = {
  GOBJ: { one: 'object', many: 'objects' },
  CKPT: { one: 'checkpoint', many: 'checkpoints' },
  ENPT: { one: 'driver route point', many: 'driver route points' },
  ITPT: { one: 'item route point', many: 'item route points' },
  POTI: { one: 'object route point', many: 'object route points' },
  AREA: { one: 'area', many: 'areas' },
  CAME: { one: 'camera', many: 'cameras' },
  JGPT: { one: 'respawn point', many: 'respawn points' },
  CNPT: { one: 'cannon target', many: 'cannon targets' },
  KTPT: { one: 'start position', many: 'start positions' },
  MSPT: { one: 'battle point', many: 'battle points' },
  STGI: { one: 'track settings', many: 'track settings' },
};

/** The kind noun of a KMP entity id (`GOBJ-3` is an object), for counts like "3 objects". */
export function entityKindOf(id: string): { one: string; many: string } {
  return ENTITY_KINDS[id.split('-')[0]] ?? { one: 'item', many: 'items' };
}
