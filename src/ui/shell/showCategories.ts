import { KMP_VISIBILITY_KEYS, createVisibilityState, type KmpVisibilityKey, type KmpVisibilityState } from '../kmp/kmpSections';

/**
 * The "Show" categories: one switch per kind of editor helper. The same state drives the View
 * menu, the viewport's Show menu and the Outliner's eye toggles, and everything starts visible.
 */
export interface ShowCategory {
  key: KmpVisibilityKey;
  label: string;
}

export const SHOW_CATEGORIES: readonly ShowCategory[] = [
  { key: 'KTPT', label: 'Start positions' },
  { key: 'GOBJ', label: 'Objects' },
  { key: 'CKPT', label: 'Checkpoints' },
  { key: 'JGPT', label: 'Respawn points' },
  { key: 'ENPT', label: 'Driver routes' },
  { key: 'ITPT', label: 'Item routes' },
  { key: 'POTI_OBJECT', label: 'Object routes' },
  { key: 'POTI_CAMERA', label: 'Camera routes' },
  { key: 'AREA', label: 'Areas' },
  { key: 'CAME', label: 'Cameras' },
  { key: 'CNPT', label: 'Cannon targets' },
  { key: 'MSPT', label: 'Battle finish points' },
];

export function allCategoriesVisible(): KmpVisibilityState {
  return createVisibilityState(true);
}

export function setCategoryVisible(state: KmpVisibilityState, key: KmpVisibilityKey, visible: boolean): KmpVisibilityState {
  if (state[key] === visible) return state;
  return { ...state, [key]: visible };
}

/** Shows every category when any is hidden, hides them all otherwise. */
export function toggleAllCategories(state: KmpVisibilityState): KmpVisibilityState {
  const anyHidden = KMP_VISIBILITY_KEYS.some((key) => !state[key]);
  return createVisibilityState(anyHidden);
}

/** The category an entity id belongs to ("GOBJ-4" is an object, "POTI-1-2" an object route). */
export function categoryForEntityId(id: string, cameraRoutes?: ReadonlySet<number>): KmpVisibilityKey | null {
  const [prefix, first] = id.split('-');
  if (prefix === 'POTI') return cameraRoutes?.has(Number(first)) ? 'POTI_CAMERA' : 'POTI_OBJECT';
  return (KMP_VISIBILITY_KEYS as readonly string[]).includes(prefix) ? (prefix as KmpVisibilityKey) : null;
}
