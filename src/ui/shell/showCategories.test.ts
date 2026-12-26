import { describe, expect, it } from 'vitest';
import { KMP_VISIBILITY_KEYS } from '../kmp/kmpSections';
import { SHOW_CATEGORIES, allCategoriesVisible, categoryForEntityId, setCategoryVisible, toggleAllCategories } from './showCategories';

describe('show categories', () => {
  it('covers every viewport layer once, and starts with everything visible', () => {
    expect(SHOW_CATEGORIES.map((category) => category.key).sort()).toEqual([...KMP_VISIBILITY_KEYS].sort());
    expect(Object.values(allCategoriesVisible()).every(Boolean)).toBe(true);
  });

  it('keeps the same object when nothing changes', () => {
    const state = allCategoriesVisible();
    expect(setCategoryVisible(state, 'GOBJ', true)).toBe(state);
    expect(setCategoryVisible(state, 'GOBJ', false).GOBJ).toBe(false);
  });

  it('toggles all: shows everything when something is hidden, else hides everything', () => {
    const someHidden = setCategoryVisible(allCategoriesVisible(), 'AREA', false);
    expect(Object.values(toggleAllCategories(someHidden)).every(Boolean)).toBe(true);
    expect(Object.values(toggleAllCategories(allCategoriesVisible())).some(Boolean)).toBe(false);
  });

  it('maps entity ids to their category', () => {
    expect(categoryForEntityId('GOBJ-4')).toBe('GOBJ');
    expect(categoryForEntityId('POTI-1-2')).toBe('POTI_OBJECT');
    expect(categoryForEntityId('POTI-1-2', new Set([1]))).toBe('POTI_CAMERA');
    expect(categoryForEntityId('STGI-0')).toBeNull();
  });
});
