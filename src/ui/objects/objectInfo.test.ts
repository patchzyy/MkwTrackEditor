import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCommonResourceArchive } from '../../lib/objflow';
import objectNamesById from '../../generated/mkwObjectNames.json';
import { objectCatalog } from './objectCatalog';
import { describeObjectUsage, getObjectFamily, getObjectInfo, getObjectUsedIn, listObjectFamilies, OBJECT_CATEGORIES } from './objectInfo';
import { objectInfoRows } from './objectInfoTable';

const objFlow = parseCommonResourceArchive(new Uint8Array(readFileSync('public/data/MarioKartWii/Race/Common.szs'))).objFlow;

describe('object info table', () => {
  it('describes every object id the game defines', () => {
    const ids = new Set([...objFlow.entries.map((entry) => entry.objectId), ...Object.keys(objectNamesById).map(Number), ...objectCatalog.map((entry) => entry.id)]);
    const missing = [...ids].filter((id) => !getObjectInfo(id).known).map((id) => `0x${id.toString(16)}`);
    expect(missing).toEqual([]);
  });

  it('gives every row a name, a known category and one plain sentence', () => {
    for (const row of objectInfoRows) {
      expect(row.name.trim(), `0x${row.id.toString(16)}`).not.toBe('');
      expect(OBJECT_CATEGORIES).toContain(row.category);
      expect(row.summary, row.name).toMatch(/^[A-Z].*\.$/);
      expect(row.summary.length, row.name).toBeLessThanOrEqual(140);
      // Internal resource names never reach the UI.
      expect(row.name, row.name).not.toMatch(/_|\.brres/);
    }
  });

  it('has one row per id', () => {
    const ids = objectInfoRows.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('never gives two different things the same name', () => {
    const byName = new Map<string, number[]>();
    for (const row of objectInfoRows) byName.set(row.name.toLowerCase(), [...(byName.get(row.name.toLowerCase()) ?? []), row.id]);
    const clashes = [...byName].filter(([, ids]) => ids.length > 1);
    expect(clashes).toEqual([]);
  });

  it('labels every member of a multi-member family and keeps family names unique', () => {
    for (const family of listObjectFamilies()) {
      if (family.members.length < 2) continue;
      const variants = family.members.map((member) => member.variant);
      expect(variants.every(Boolean), family.key).toBe(true);
      expect(new Set(variants).size, family.key).toBe(variants.length);
    }
    const names = listObjectFamilies().map((family) => family.name.toLowerCase());
    const duplicates = names.filter((name, index) => names.indexOf(name) !== index);
    expect(duplicates).toEqual([]);
  });
});

describe('getObjectInfo', () => {
  it('uses the names players know', () => {
    expect(getObjectInfo(0x191).name).toBe('Goomba');
    expect(getObjectInfo(0x3).name).toBe('Lens flare');
    expect(getObjectInfo(0x3).category).toBe('Effects');
    expect(getObjectInfo(0x192).name).toBe('Monty Mole');
    expect(getObjectInfo(0x194).name).toBe('Piranha Plant');
    expect(getObjectInfo(0xdb).name).toBe('Thwomp');
    expect(getObjectInfo(0x196).name).toBe('Chain Chomp');
  });

  it('groups numbered and collision variants into one family', () => {
    expect(getObjectInfo(0x192).family).toBe(getObjectInfo(0x19a).family);
    expect(getObjectFamily(0x133)?.members.map((member) => member.id)).toEqual([0x133, 0x134]);
    expect(getObjectFamily(0x65)?.name).toBe('Item box');
    expect(getObjectInfo(0x191).variant).toBeNull();
  });

  it('falls back to a readable name for ids it does not know', () => {
    const info = getObjectInfo(0x4ff);
    expect(info.known).toBe(false);
    expect(info.name).toBe('Object 0x4FF');
    expect(info.category).toBe('Other');
  });
});

describe('object usage', () => {
  it('lists retail tracks by their player-facing names', () => {
    expect(getObjectUsedIn(0x193)).toEqual(['Moo Moo Meadows']);
    expect(describeObjectUsage([0x191])).toMatch(/^Used in Mario Circuit, Mushroom Gorge, GCN Mario Circuit and \d+ more$/);
    expect(describeObjectUsage([0x69])).toBeNull();
  });
});
