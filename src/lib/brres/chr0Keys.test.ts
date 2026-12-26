import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readBrresRaw, writeBrres } from './brresRaw';
import { writeResDic } from './resDic';
import { createStringPool } from './stringPool';
import { boneCurve, boneFields, changeBoneKey, readBoneClip, type BoneField } from './chr0Keys';
import { parseWithNoclip } from './brresFixtures.testdata';

function fixture(version: number) {
  const name = version === 5 ? 0x18 : 0x14;
  const data = new Uint8Array(0xa0);
  const view = new DataView(data.buffer);
  data.set(new TextEncoder().encode('CHR0'));
  view.setUint32(8, version);
  view.setUint32(0x10, 0x30);
  view.setUint16(name + 8, 24);
  view.setUint16(name + 10, 2);
  view.setUint32(name + 12, 1);
  writeResDic(data, 0x30, [
    { name: 'Root', nameOffset: 0, dataOffset: 0x70 },
    { name: 'Child', nameOffset: 0, dataOffset: 0x80 },
  ]);
  view.setUint32(0x74, 0x7f);
  view.setUint32(0x84, 0x7f);
  const file = {
    name: 'idle', magic: 'CHR0', sourceOffset: -1, data,
    stringRefs: [
      { offset: name, value: 'idle' },
      { offset: 0x50, base: 0x30, value: 'Root' }, { offset: 0x70, base: 0x70, value: 'Root' },
      { offset: 0x60, base: 0x30, value: 'Child' }, { offset: 0x80, base: 0x80, value: 'Child' },
    ],
  };
  return writeBrres({
    version: 0, sourceFile: new Uint8Array(), pool: createStringPool(), poolSourceOffset: 0,
    groups: [{ name: 'AnmChr(NW4R)', entries: [file] }], layout: [file], padBefore: new Map(),
  });
}

describe('skeletal timeline', () => {
  it('updates a packed track in a real object while keeping its other animation available', async () => {
    const source = new Uint8Array(readFileSync('public/data/MarioKartWii/Race/Course/Object/kuribo.brres'));
    const files = readBrresRaw(source).layout.filter(file => file.magic === 'CHR0');
    const clip = readBoneClip(source, files[0].name);
    const fields = Object.keys(boneFields) as BoneField[];
    const index = clip.nodeAnimations.findIndex(node => fields.some(field => node[field]));
    const field = fields.find(component => clip.nodeAnimations[index][component])!;
    const key = { frame: 2, value: 1.125, tangent: -0.5 };
    const result = changeBoneKey(source, files[0].name, index, field, key);
    expect(boneCurve(readBoneClip(result, files[0].name).nodeAnimations[index], field).keys).toContainEqual(key);
    expect(readBoneClip(result, files[1].name)).toEqual(readBoneClip(source, files[1].name));
    await parseWithNoclip(result);
  });

  it.each([3, 4, 5])('round trips bone keys and leaves neighbouring nodes alone in CHR0 v%i', version => {
    const source = fixture(version);
    const original = source.slice();
    const key = { frame: 12, value: 42, tangent: 0.25 };
    const edited = changeBoneKey(source, 'idle', 0, 'rotationX', key);
    const clip = readBoneClip(edited, 'idle');
    expect(clip.duration).toBe(24);
    expect(clip.nodeAnimations[1]).toEqual(readBoneClip(source, 'idle').nodeAnimations[1]);
    expect(boneCurve(clip.nodeAnimations[0], 'rotationX').keys).toEqual([{ frame: 0, value: 0, tangent: 0 }, key]);
    expect(boneCurve(clip.nodeAnimations[0], 'scaleZ').value).toBe(1);
    const next = changeBoneKey(edited, 'idle', 0, 'rotationX', { ...key, value: -12 });
    expect(next.length).toBe(edited.length);
    const moved = changeBoneKey(next, 'idle', 1, 'translationZ', key);
    expect(boneCurve(readBoneClip(moved, 'idle').nodeAnimations[0], 'rotationX').keys[1].value).toBe(-12);
    const removed = changeBoneKey(moved, 'idle', 1, 'translationZ', key, true);
    expect(boneCurve(readBoneClip(removed, 'idle').nodeAnimations[1], 'translationZ').keys.map(k => k.frame)).toEqual([0]);
    expect(readBrresRaw(removed).layout[0].name).toBe('idle');
    expect(source).toEqual(original);
  });

  it('rejects invalid bones, clips, and non-finite key data', () => {
    const source = fixture(5);
    const key = { frame: 12, value: 5, tangent: 0 };
    expect(() => changeBoneKey(source, 'unknown', 0, 'scaleY', key)).toThrow();
    expect(() => changeBoneKey(source, 'idle', 2, 'scaleY', key)).toThrow();
    expect(() => changeBoneKey(source, 'idle', 1, 'scaleY', { ...key, tangent: Infinity })).toThrow();
    expect(() => changeBoneKey(source, 'idle', 1, 'scaleY', { ...key, frame: 25 })).toThrow();
  });
});
