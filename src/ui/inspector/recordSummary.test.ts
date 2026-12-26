import { describe, expect, it } from 'vitest';
import type { KmpEntity } from '../../lib/kmp';
import { describeKmpRecord, describeMultiSelection, kmpRecordKind, KMP_RECORD_KINDS } from './recordSummary';

const origin = { x: 0, y: 0, z: 0 };

function entityOf(section: string, extra: Partial<KmpEntity> = {}): KmpEntity {
  return { id: `${section}-0`, section, index: 0, position: origin, rawOffset: 0, recordSize: 0x20, ...extra } as unknown as KmpEntity;
}

describe('kmpRecordKind', () => {
  it('maps every KMP section a user can select to a friendly kind', () => {
    expect(kmpRecordKind('GOBJ')).toBe('object');
    expect(kmpRecordKind('CKPT')).toBe('checkpoint');
    expect(kmpRecordKind('ENPT')).toBe('enemyPoint');
    expect(kmpRecordKind('ITPT')).toBe('itemPoint');
    expect(kmpRecordKind('POTI')).toBe('routePoint');
    expect(kmpRecordKind('AREA')).toBe('area');
    expect(kmpRecordKind('CAME')).toBe('camera');
    expect(kmpRecordKind('JGPT')).toBe('respawn');
    expect(kmpRecordKind('CNPT')).toBe('cannon');
    expect(kmpRecordKind('KTPT')).toBe('startPoint');
    expect(kmpRecordKind('MSPT')).toBe('battleFinish');
    expect(kmpRecordKind('STGI')).toBe('stage');
  });

  it('falls back to the generic kind for group sections and junk', () => {
    expect(kmpRecordKind('ENPH')).toBe('unknown');
    expect(kmpRecordKind('')).toBe('unknown');
  });
});

describe('describeKmpRecord', () => {
  it('names every kind in plain words with a one-line description', () => {
    for (const kind of KMP_RECORD_KINDS) expect(kind).toMatch(/^[a-zA-Z]+$/);
    const summary = describeKmpRecord(entityOf('GOBJ', { index: 11 }));
    expect(summary).toMatchObject({ kind: 'object', typeName: 'Object', ordinal: 12 });
    expect(describeKmpRecord(entityOf('ENPT')).typeName).toBe('Driver route point');
    expect(describeKmpRecord(entityOf('CNPT')).typeName).toBe('Cannon target');
    expect(describeKmpRecord(entityOf('KTPT')).typeName).toBe('Start position');
  });

  it('calls a gravity area a gravity field', () => {
    const summary = describeKmpRecord({ section: 'AREA', index: 0, area: { type: 71 } });
    expect(summary.typeName).toBe('Gravity field');
  });
});

describe('describeMultiSelection', () => {
  it('counts records of one kind', () => {
    const objects = Array.from({ length: 12 }, () => ({ section: 'GOBJ' }));
    expect(describeMultiSelection(objects)).toEqual({ kind: 'object', title: '12 objects', typeName: 'Objects' });
  });

  it('lists the kinds when the selection mixes them', () => {
    const mixed = [{ section: 'GOBJ' }, { section: 'CKPT' }, { section: 'JGPT' }];
    expect(describeMultiSelection(mixed)).toEqual({ kind: 'unknown', title: '3 items', typeName: 'Objects, checkpoints and respawn points' });
  });
});
