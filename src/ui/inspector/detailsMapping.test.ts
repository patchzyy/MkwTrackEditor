import { describe, expect, it } from 'vitest';
import { GRAVITY_AREA_TYPE } from '../../lib/gravityField';
import { AREA_TYPES, areaTypePickerOptions, getAreaTypeInfo } from '../areas/areaInspectorConfig';
import { CAMERA_TYPE_OPTIONS, getCameraRole } from '../camera/cameraFieldMeta';
import { getObjectFamily } from '../objects/objectInfo';
import { objectFamilyOptions, objectIdentity } from './objectIdentity';
import { checkpointKindOf } from './sections/CheckpointSection';
import { valuesDiffer } from './selectionContext';

describe('checkpointKindOf', () => {
  it('reads the type byte as finish line, ordinary or key', () => {
    expect(checkpointKindOf(0)).toBe('lap');
    expect(checkpointKindOf(0xff)).toBe('normal');
    expect(checkpointKindOf(1)).toBe('key');
    expect(checkpointKindOf(12)).toBe('key');
  });
});

describe('valuesDiffer', () => {
  it('is false for one record or agreeing records', () => {
    expect(valuesDiffer([{ a: 1 }], (row) => row.a)).toBe(false);
    expect(valuesDiffer([{ a: 1 }, { a: 1 }], (row) => row.a)).toBe(false);
  });

  it('compares by value, so equal vectors agree and different ones do not', () => {
    expect(valuesDiffer([{ v: { x: 1, y: 2 } }, { v: { x: 1, y: 2 } }], (row) => row.v)).toBe(false);
    expect(valuesDiffer([{ v: { x: 1, y: 2 } }, { v: { x: 1, y: 3 } }], (row) => row.v)).toBe(true);
  });
});

describe('area types', () => {
  it('names every type by what it does, with one sentence each', () => {
    for (const info of AREA_TYPES) {
      expect(info.label).not.toMatch(/^\d|AREA|type \d/i);
      expect(info.summary.length).toBeGreaterThan(10);
    }
    expect(areaTypePickerOptions.map((option) => option.value)).toEqual(AREA_TYPES.map((info) => info.value));
    expect(getAreaTypeInfo(GRAVITY_AREA_TYPE).label).toBe('Gravity field');
  });

  it('falls back readably for a type it does not know', () => {
    expect(getAreaTypeInfo(200).label).toBe('Area type 200');
  });
});

describe('camera roles', () => {
  it('has a plain role and description for every type the picker offers', () => {
    for (const option of CAMERA_TYPE_OPTIONS) {
      const role = getCameraRole(option.value);
      expect(role.label).toBe(option.label);
      expect(role.label).not.toMatch(/^Camera type/);
      expect(role.description.length).toBeGreaterThan(10);
    }
    expect(getCameraRole(0).label).toBe('Finish line');
    expect(getCameraRole(99).label).toBe('Camera type 99');
  });
});

describe('objectIdentity', () => {
  it('names an object with its category and what it does', () => {
    const itemBox = objectIdentity(0x65);
    expect(itemBox.name).toBe('Item box');
    expect(itemBox.typeName).toMatch(/^Object · /);
    expect(itemBox.summary.length).toBeGreaterThan(10);
  });

  it('offers the family members as variants, and nothing for a lone object', () => {
    const family = getObjectFamily(0x65);
    const options = objectFamilyOptions(0x65);
    if (family && family.members.length > 1) {
      expect(options.map((option) => option.value)).toEqual(family.members.map((member) => member.id));
      expect(options.map((option) => option.value)).toContain(0x65);
    } else {
      expect(options).toEqual([]);
    }
    expect(objectFamilyOptions(0xfffe)).toEqual([]);
  });
});
