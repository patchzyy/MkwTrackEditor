import { describe, expect, it } from 'vitest';
import { archiveKey, materialRefEquals, materialRefKey } from './materialOutlinerModel';

describe('material identity', () => {
  it('keys archives the same however the path is written', () => {
    expect(archiveKey('./course_model.brres')).toBe(archiveKey('course_model.brres'));
  });

  it('compares material refs by archive, model and name', () => {
    const road = { archivePath: './Course_Model.brres', modelName: 'course', materialName: 'road' };
    expect(materialRefKey(road)).toBe('course_model.brres|course|road');
    expect(materialRefEquals(road, { ...road, archivePath: 'course_model.brres' })).toBe(true);
    expect(materialRefEquals(road, { ...road, materialName: 'grass' })).toBe(false);
    expect(materialRefEquals(null, null)).toBe(true);
    expect(materialRefEquals(road, null)).toBe(false);
  });
});
