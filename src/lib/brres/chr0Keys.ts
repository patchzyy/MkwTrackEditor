import ArrayBufferSlice from '../../../vendor/noclip.website/src/ArrayBufferSlice';
import { parseCHR0, type CHR0 } from '../../../vendor/noclip.website/src/rres/brres';
import { commitSubFiles } from '../gxMaterial/materialAnim';
import { collectAnimationStringRefs, inverseKeyRange } from '../gxMaterial/materialAnimRaw';
import type { GxAnimKey } from '../gxMaterial/types';
import { makeSubFileNameReader, readBrresRaw, writeBrres } from './brresRaw';
import { readResDic } from './resDic';

export const boneFields = {
  scaleX: 'Scale X', scaleY: 'Scale Y', scaleZ: 'Scale Z',
  rotationX: 'Rotate X', rotationY: 'Rotate Y', rotationZ: 'Rotate Z',
  translationX: 'Move X', translationY: 'Move Y', translationZ: 'Move Z',
};
export type BoneField = keyof typeof boneFields;
type Bone = CHR0['nodeAnimations'][number];
const fields = Object.keys(boneFields) as BoneField[];

export function readBoneClip(bytes: Uint8Array, name: string) {
  const raw = readBrresRaw(bytes);
  const file = raw.layout.find(entry => entry.magic === 'CHR0' && entry.name === name);
  if (!file) throw new Error('Choose a skeletal clip in this archive.');
  const clip = parseCHR0(new ArrayBufferSlice(bytes.buffer, bytes.byteOffset + file.sourceOffset, bytes.length - file.sourceOffset));
  if (!clip.nodeAnimations.length) throw new Error('This clip has no bone tracks.');
  return clip;
}

export function boneCurve(node: Bone, field: BoneField) {
  const frames = node[field]?.frames;
  const neutral = field.startsWith('scale') ? 1 : 0;
  if (!frames?.length) return { value: neutral, keys: [] as GxAnimKey[] };
  if (!(frames instanceof Float32Array)) return { value: frames[0].value, keys: frames };
  if (frames.length === 1) return { value: frames[0], keys: [] as GxAnimKey[] };
  return {
    value: frames[0],
    keys: Array.from(frames, (value, frame) => {
      const first = Math.max(0, frame - 1), last = Math.min(frames.length - 1, frame + 1);
      return { frame, value, tangent: (frames[last] - frames[first]) / (last - first) };
    }),
  };
}

// only the edited bone is re-encoded. the remaining nodes keep their original packed curves.
function encodeBone(node: Bone, flags: number, field: BoneField, key: GxAnimKey, remove: boolean) {
  const editedGroup = Math.floor(fields.indexOf(field) / 3);
  if (flags & (1 << (7 + editedGroup))) throw new Error('This transform uses the bind pose. Choose an animated transform.');
  const tracks = fields.map(component => {
    const { value, keys } = boneCurve(node, component);
    if (component !== field) return { value, keys };
    const next = keys.filter(entry => entry.frame !== key.frame);
    if (!remove) {
      if (!keys.length && key.frame > 0) next.push({ frame: 0, value, tangent: 0 });
      next.push(key);
      next.sort((a, b) => a.frame - b.frame);
    }
    return { value, keys: next };
  });
  const emitted: typeof tracks = [];
  let bits = flags & (1 | (0x3f << 7));
  for (let group = 0; group < 3; group++) {
    if (flags & (1 << (7 + group))) {
      if (group === 0) bits |= 1 << 4;
      continue;
    }
    const groupTracks = tracks.slice(group * 3, group * 3 + 3);
    bits |= 1 << (22 + group);
    if (groupTracks.some(track => track.keys.length > 0)) bits |= 3 << [25, 27, 30][group];
    groupTracks.forEach((track, i) => {
      if (!track.keys.length) bits |= 1 << (13 + group * 3 + i);
      if (track.keys.length > 0xffff) throw new Error('Too many keys on this bone.');
      emitted.push(track);
    });
  }
  let cursor = 8 + emitted.length * 4;
  const data = new Uint8Array(cursor + emitted.reduce((sum, track) => sum + (track.keys.length ? 8 + 12 * track.keys.length : 0), 0));
  const view = new DataView(data.buffer);
  view.setUint32(4, bits);
  emitted.forEach(({ value, keys }, index) => {
    const slot = 8 + index * 4;
    if (!keys.length) {
      view.setFloat32(slot, value);
      return;
    }
    view.setUint32(slot, cursor);
    view.setUint16(cursor, keys.length);
    view.setFloat32(cursor + 4, inverseKeyRange(keys.map(point => point.frame)));
    cursor += 8;
    for (const point of keys) {
      view.setFloat32(cursor, point.frame);
      view.setFloat32(cursor + 4, point.value);
      view.setFloat32(cursor + 8, point.tangent);
      cursor += 12;
    }
  });
  return data;
}

// successive edits to the same bone can replace the trailing record written by this session
const lastBone = new WeakMap<Uint8Array, { file: string; offset: number }>();

export function changeBoneKey(bytes: Uint8Array, name: string, index: number, field: BoneField, key: GxAnimKey, remove = false) {
  const clip = readBoneClip(bytes, name);
  const node = clip.nodeAnimations[index];
  if (!node || !fields.includes(field)) throw new Error('Choose a bone and transform.');
  if (key.frame < 0 || key.frame > clip.duration || ![key.frame, key.value, key.tangent].every(v => Number.isFinite(Math.fround(v))))
    throw new Error('Use finite values and a frame within the clip.');
  const raw = readBrresRaw(bytes);
  const file = raw.layout.find(entry => entry.magic === 'CHR0' && entry.name === name)!;
  const view = new DataView(file.data.buffer, file.data.byteOffset, file.data.byteLength);
  const dic = readResDic(file.data, view.getUint32(0x10), makeSubFileNameReader(raw, file));
  const refs = collectAnimationStringRefs(raw, file);
  const entry = dic?.entries[index];
  if (!dic || !entry || !refs || entry.name !== node.nodeName || dic.entries.some(other => other !== entry && other.dataOffset === entry.dataOffset))
    throw new Error('The bone dictionary cannot be edited safely.');
  const bone = encodeBone(node, view.getUint32(entry.dataOffset + 4), field, key, remove);
  const last = lastBone.get(bytes);
  const offset = last?.file === name && last.offset === entry.dataOffset ? last.offset : (file.data.length + 3) & ~3;
  const data = new Uint8Array(offset + bone.length);
  data.set(file.data.subarray(0, offset));
  data.set(bone, offset);
  new DataView(data.buffer).setInt32(dic.tableOffset + 8 + (index + 1) * 16 + 12, offset - dic.tableOffset);
  const stringRefs = refs.map(ref => ref.offset === entry.dataOffset ? { ...ref, base: offset, offset } : ref);
  commitSubFiles(raw, new Map([[file, { data, stringRefs }]]), [], new Set(), new Set());
  const output = writeBrres(raw);
  lastBone.set(output, { file: name, offset });
  return output;
}
