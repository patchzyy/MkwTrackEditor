// The bytes of SRT0 / PAT0 / CLR0 sub-files, both ways.
//
// All three kinds share one shape: a header, a resource dictionary of per-material entries, and
// for each entry a small tree of blocks that point at each other *forward and relative* (to the
// entry, to the texture-matrix block, or to the field that holds the pointer). That makes an entry
// rigidly movable: copy the byte range its blocks span (its "hull") and every internal pointer
// stays valid. Only the names aim out of the sub-file, into the archive's string pool, and those
// are re-declared as `BrresStringRef`s.
//
// The writer never builds a file from nothing when it has one to start from: it keeps the header,
// copies the hulls of the entries that did not change verbatim (merging hulls that overlap, which
// is how retail files that share key tables between entries survive), and appends freshly encoded
// entries after them. See `docs/MATERIAL-ANIMATIONS.md`.

import {
  makeSubFileNameReader,
  type BrresRaw,
  type BrresStringRef,
  type BrresSubFileRaw,
} from '../brres/brresRaw';
import { Mdl0Editor } from '../brres/mdl0Raw';
import { moveStringRefs, readUserData, type UserDataBlock } from '../brres/userData';
import { readResDic, resDicSize, writeResDic } from '../brres/resDic';
import { ByteBuffer } from '../byteBuffer';
import type { GxAnimKey, GxFloatTrackDoc, GxPatternKeyDoc } from './types';

export type MaterialAnimKind = 'srt0' | 'pat0' | 'clr0';

export const MATERIAL_ANIM_KINDS: readonly MaterialAnimKind[] = ['srt0', 'pat0', 'clr0'];

export const MATERIAL_ANIM_GROUPS: Readonly<Record<MaterialAnimKind, string>> = {
  srt0: 'AnmTexSrt(NW4R)',
  pat0: 'AnmTexPat(NW4R)',
  clr0: 'AnmClr(NW4R)',
};

export const MATERIAL_ANIM_MAGICS: Readonly<Record<MaterialAnimKind, string>> = { srt0: 'SRT0', pat0: 'PAT0', clr0: 'CLR0' };

/** The versions a new file is written in: the only ones Mario Kart Wii content uses. */
export const MATERIAL_ANIM_NEW_VERSION: Readonly<Record<MaterialAnimKind, number>> = { srt0: 5, pat0: 4, clr0: 4 };

export const TEX_SRT_SLOT_COUNT = 11;
export const PATTERN_SLOT_COUNT = 8;
export const COLOR_SLOT_COUNT = 11;

// --------------------------------------------------------------------------------- header layout

interface HeaderLayout {
  size: number;
  /** User-data pointer, or null for the versions that predate it. */
  userData: number | null;
  name: number;
  origPath: number;
  duration: number;
  count: number;
  loop: number;
  /** SRT0 only. */
  texMtxMode?: number;
  /** PAT0 only: the name / runtime-pointer tables and their counts. */
  texNameTable?: number;
  palNameTable?: number;
  texPtrTable?: number;
  palPtrTable?: number;
  numTex?: number;
  numPal?: number;
}

/**
 * Header fields by magic and version. SRT0 v5, PAT0 v4 and CLR0 v4 are the ones Mario Kart Wii
 * ships (every one of 2039 files in 222 tracks); the older versions differ only in lacking the
 * user-data pointer, which moves everything after it up by four bytes.
 */
function headerLayout(magic: string, version: number): HeaderLayout | null {
  switch (magic) {
    case 'SRT0':
      if (version === 5) return { size: 0x2c, userData: 0x14, name: 0x18, origPath: 0x1c, duration: 0x20, count: 0x22, texMtxMode: 0x24, loop: 0x28 };
      if (version === 4) return { size: 0x28, userData: null, name: 0x14, origPath: 0x18, duration: 0x1c, count: 0x1e, texMtxMode: 0x20, loop: 0x24 };
      return null;
    case 'PAT0': {
      const tables = { texNameTable: 0x14, palNameTable: 0x18, texPtrTable: 0x1c, palPtrTable: 0x20 };
      if (version === 4) return { size: 0x3c, ...tables, userData: 0x24, name: 0x28, origPath: 0x2c, duration: 0x30, count: 0x32, numTex: 0x34, numPal: 0x36, loop: 0x38 };
      if (version === 3) return { size: 0x38, ...tables, userData: null, name: 0x24, origPath: 0x28, duration: 0x2c, count: 0x2e, numTex: 0x30, numPal: 0x32, loop: 0x34 };
      return null;
    }
    case 'CLR0':
      if (version === 4) return { size: 0x28, userData: 0x14, name: 0x18, origPath: 0x1c, duration: 0x20, count: 0x22, loop: 0x24 };
      if (version === 3) return { size: 0x24, userData: null, name: 0x14, origPath: 0x18, duration: 0x1c, count: 0x1e, loop: 0x20 };
      return null;
    // Only ever read for their names (see `collectAnimationStringRefs`).
    case 'CHR0':
    case 'VIS0': {
      // CHR0 v5 / VIS0 v4 added the user-data pointer; the version before each lacks it.
      const current = magic === 'CHR0' ? 5 : 4;
      if (version === current) return { size: 0, userData: 0x14, name: 0x18, origPath: 0x1c, duration: 0x20, count: 0x22, loop: 0x24 };
      if (version === current - 1 || (magic === 'CHR0' && version === 3))
        return { size: 0, userData: null, name: 0x14, origPath: 0x18, duration: 0x1c, count: 0x1e, loop: 0x20 };
      return null;
    }
    default:
      return null;
  }
}

function viewOf(data: Uint8Array): DataView {
  return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

function alignUp(value: number, alignment: number): number {
  return Math.ceil(value / alignment) * alignment;
}

// ----------------------------------------------------------------------------------- slot data

/** One animated texture matrix, without the file-level clip. */
export interface SrtSlotRaw {
  scaleS: GxFloatTrackDoc;
  scaleT: GxFloatTrackDoc;
  rotation: GxFloatTrackDoc;
  translateS: GxFloatTrackDoc;
  translateT: GxFloatTrackDoc;
}

export interface PatternSlotRaw {
  keys: GxPatternKeyDoc[];
}

export interface ColorSlotRaw {
  mask: number;
  frames: number[];
  constant: boolean;
}

export type SlotRaw = SrtSlotRaw | PatternSlotRaw | ColorSlotRaw;

// SRT0 texture-matrix flags (nw4r `ResAnmTexSrt`).
const SRT_EXISTS = 0x001;
const SRT_SCALE_ONE = 0x002;
const SRT_ROT_ZERO = 0x004;
const SRT_TRANS_ZERO = 0x008;
const SRT_SCALE_UNIFORM = 0x010;
const SRT_SCALE_S_CONSTANT = 0x020;
const SRT_SCALE_T_CONSTANT = 0x040;
const SRT_ROT_CONSTANT = 0x080;
const SRT_TRANS_S_CONSTANT = 0x100;
const SRT_TRANS_T_CONSTANT = 0x200;

// PAT0 per-layer flags, four bits per layer.
const PAT_EXISTS = 0x1;
const PAT_CONSTANT = 0x2;
const PAT_TEX_EXISTS = 0x4;
const PAT_PAL_EXISTS = 0x8;

// CLR0 per-colour flags, two bits per colour.
const CLR_EXISTS = 0x1;
const CLR_CONSTANT = 0x2;

// --------------------------------------------------------------------------------- file reading

export interface AnimEntryRaw {
  name: string;
  /** Offset of the entry's block in the sub-file. */
  root: number;
  /** `[start, end)` of every byte the entry's blocks reach. */
  hull: [number, number];
  /** Sparse: indexed by texture matrix / layer / colour. */
  slots: Array<SlotRaw | undefined>;
}

export interface AnimFileRaw {
  kind: MaterialAnimKind;
  subFile: BrresSubFileRaw;
  version: number;
  name: string;
  duration: number;
  loop: boolean;
  /** SRT0 only: 0 maya, 1 xsi, 2 max. */
  texMtxMode: number;
  entries: AnimEntryRaw[];
  /** PAT0 only. */
  texNames: string[];
  palNames: string[];
  /** The header's original-path name, when the file has one (no Mario Kart Wii file does). */
  origPath: string | null;
  userData: UserDataBlock | null;
  /**
   * Key range (last frame - first frame) to the `1/range` its key tables store. Converters do not
   * agree on that reciprocal (some store one a few ulps short), so the writer reuses the file's.
   */
  inverseRanges: Map<number, number>;
}

export class AnimFormatError extends Error {}

/** Reads one SRT0 / PAT0 / CLR0 sub-file. Throws `AnimFormatError` on a version it does not know. */
export function readAnimFile(raw: BrresRaw, subFile: BrresSubFileRaw, kind: MaterialAnimKind): AnimFileRaw {
  const data = subFile.data;
  const view = viewOf(data);
  const version = view.getUint32(0x08);
  const layout = headerLayout(subFile.magic, version);
  if (!layout || subFile.magic !== MATERIAL_ANIM_MAGICS[kind]) {
    throw new AnimFormatError(`${subFile.magic} "${subFile.name}" is version ${version}, which this editor does not read.`);
  }
  const readName = makeSubFileNameReader(raw, subFile);
  const duration = view.getUint16(layout.duration);
  const dic = readResDic(data, view.getUint32(0x10), readName);
  const origPathOffset = view.getInt32(layout.origPath);
  const user = layout.userData !== null ? view.getUint32(layout.userData) : 0;

  const texNames: string[] = [];
  const palNames: string[] = [];
  if (kind === 'pat0') {
    const readTable = (tableField: number, countField: number, out: string[]) => {
      const table = view.getUint32(tableField);
      const count = view.getUint16(countField);
      for (let i = 0; i < count; i++) out.push(readName(table + view.getUint32(table + i * 4)));
    };
    readTable(layout.texNameTable!, layout.numTex!, texNames);
    readTable(layout.palNameTable!, layout.numPal!, palNames);
  }

  const inverseRanges = new Map<number, number>();
  const entries = (dic?.entries ?? []).map((entry): AnimEntryRaw => {
    const read = kind === 'srt0' ? readSrtEntry(view, entry.dataOffset, inverseRanges)
      : kind === 'pat0' ? readPatternEntry(view, entry.dataOffset, texNames, palNames, inverseRanges)
        : readColorEntry(view, entry.dataOffset, duration);
    return { name: entry.name, root: entry.dataOffset, hull: read.hull, slots: read.slots };
  });

  return {
    kind,
    subFile,
    version,
    name: subFile.name,
    duration,
    loop: view.getUint32(layout.loop) !== 0,
    texMtxMode: layout.texMtxMode !== undefined ? view.getUint32(layout.texMtxMode) : 0,
    entries,
    texNames,
    palNames,
    origPath: origPathOffset !== 0 ? readName(origPathOffset) : null,
    userData: user ? readUserData(data, user, data.length, readName) : null,
    inverseRanges,
  };
}

function readKeys(view: DataView, at: number, inverseRanges: Map<number, number>): GxAnimKey[] {
  const count = view.getUint16(at);
  const keys: GxAnimKey[] = [];
  for (let i = 0; i < count; i++) {
    const key = at + 0x08 + i * 0x0c;
    keys.push({ frame: view.getFloat32(key), value: view.getFloat32(key + 4), tangent: view.getFloat32(key + 8) });
  }
  recordInverseRange(inverseRanges, keys.map((key) => key.frame), view.getFloat32(at + 4));
  return keys;
}

function recordInverseRange(inverseRanges: Map<number, number>, frames: readonly number[], stored: number): void {
  if (frames.length < 2) return;
  const range = frames[frames.length - 1] - frames[0];
  if (range > 0 && !inverseRanges.has(range)) inverseRanges.set(range, stored);
}

function readSrtEntry(view: DataView, root: number, inverseRanges: Map<number, number>): { hull: [number, number]; slots: Array<SlotRaw | undefined> } {
  const flags = (view.getUint32(root + 0x04) | (view.getUint32(root + 0x08) << 8)) & 0xfff;
  let end = root + 0x0c;
  let slot = root + 0x0c;
  const slots: Array<SlotRaw | undefined> = [];
  // Twelve bits are read for the hull (the format has room for a fourth indirect matrix); the
  // eleven the game animates become slots.
  for (let i = 0; i < 12; i++) {
    if (!(flags & (1 << i))) continue;
    const texData = root + view.getUint32(slot);
    slot += 4;
    end = Math.max(end, slot);
    const texFlags = view.getUint32(texData);
    let track = texData + 0x04;
    const next = (constant: boolean): GxFloatTrackDoc => {
      let result: GxFloatTrackDoc;
      if (constant) {
        result = { kind: 'constant', value: view.getFloat32(track) };
      } else {
        const keysAt = track + view.getUint32(track);
        result = { kind: 'keys', keys: readKeys(view, keysAt, inverseRanges) };
        end = Math.max(end, keysAt + 0x08 + view.getUint16(keysAt) * 0x0c);
      }
      track += 4;
      end = Math.max(end, track);
      return result;
    };
    let scaleS: GxFloatTrackDoc = { kind: 'constant', value: 1 };
    let scaleT: GxFloatTrackDoc = scaleS;
    let rotation: GxFloatTrackDoc = { kind: 'constant', value: 0 };
    let translateS: GxFloatTrackDoc = { kind: 'constant', value: 0 };
    let translateT: GxFloatTrackDoc = { kind: 'constant', value: 0 };
    if (!(texFlags & SRT_SCALE_ONE)) {
      scaleS = next(!!(texFlags & SRT_SCALE_S_CONSTANT));
      scaleT = texFlags & SRT_SCALE_UNIFORM ? scaleS : next(!!(texFlags & SRT_SCALE_T_CONSTANT));
    }
    if (!(texFlags & SRT_ROT_ZERO)) rotation = next(!!(texFlags & SRT_ROT_CONSTANT));
    if (!(texFlags & SRT_TRANS_ZERO)) {
      translateS = next(!!(texFlags & SRT_TRANS_S_CONSTANT));
      translateT = next(!!(texFlags & SRT_TRANS_T_CONSTANT));
    }
    if (i < TEX_SRT_SLOT_COUNT) slots[i] = { scaleS, scaleT: scaleT === scaleS ? cloneTrack(scaleS) : scaleT, rotation, translateS, translateT };
  }
  return { hull: [root, alignUp(end, 4)], slots };
}

function cloneTrack(track: GxFloatTrackDoc): GxFloatTrackDoc {
  return track.kind === 'constant' ? { ...track } : { kind: 'keys', keys: track.keys.map((key) => ({ ...key })) };
}

function readPatternEntry(
  view: DataView,
  root: number,
  texNames: readonly string[],
  palNames: readonly string[],
  inverseRanges: Map<number, number>,
): { hull: [number, number]; slots: Array<SlotRaw | undefined> } {
  const flags = view.getUint32(root + 0x04);
  let slot = root + 0x08;
  let end = root + 0x08;
  const slots: Array<SlotRaw | undefined> = [];
  for (let i = 0; i < PATTERN_SLOT_COUNT; i++) {
    const layerFlags = (flags >>> (i * 4)) & 0x0f;
    if (!(layerFlags & PAT_EXISTS)) continue;
    const name = (index: number, valid: number, names: readonly string[]) => (layerFlags & valid ? names[index] ?? '' : '');
    let keys: GxPatternKeyDoc[];
    if (layerFlags & PAT_CONSTANT) {
      keys = [{ frame: 0, texture: name(view.getUint16(slot), PAT_TEX_EXISTS, texNames), palette: name(view.getUint16(slot + 2), PAT_PAL_EXISTS, palNames) }];
    } else {
      // Pattern track pointers are relative to the material entry, not to the field.
      const at = root + view.getUint32(slot);
      const count = view.getUint16(at);
      keys = [];
      for (let k = 0; k < count; k++) {
        const key = at + 0x08 + k * 0x08;
        keys.push({
          frame: view.getFloat32(key),
          texture: name(view.getUint16(key + 4), PAT_TEX_EXISTS, texNames),
          palette: name(view.getUint16(key + 6), PAT_PAL_EXISTS, palNames),
        });
      }
      end = Math.max(end, at + 0x08 + count * 0x08);
      recordInverseRange(inverseRanges, keys.map((key) => key.frame), view.getFloat32(at + 4));
    }
    slots[i] = { keys };
    slot += 4;
    end = Math.max(end, slot);
  }
  return { hull: [root, alignUp(end, 4)], slots };
}

function readColorEntry(view: DataView, root: number, duration: number): { hull: [number, number]; slots: Array<SlotRaw | undefined> } {
  const flags = view.getUint32(root + 0x04);
  let slot = root + 0x08;
  let end = root + 0x08;
  const slots: Array<SlotRaw | undefined> = [];
  for (let i = 0; i < COLOR_SLOT_COUNT; i++) {
    const colorFlags = (flags >>> (i * 2)) & 0x03;
    if (!(colorFlags & CLR_EXISTS)) continue;
    const mask = view.getUint32(slot);
    if (colorFlags & CLR_CONSTANT) {
      slots[i] = { mask, frames: [view.getUint32(slot + 4)], constant: true };
    } else {
      const table = slot + 4 + view.getUint32(slot + 4);
      // The game reads `duration + 1` values. A handful of custom files store one fewer and let the
      // last table run off the end of the file; past the end, the last stored value is repeated.
      const frames: number[] = [];
      for (let f = 0; f <= duration; f++) {
        const at = table + f * 4;
        frames.push(at + 4 <= view.byteLength ? view.getUint32(at) : frames[frames.length - 1] ?? 0);
      }
      slots[i] = { mask, frames, constant: false };
      // The hull keeps the full table even when it overhangs; `writeAnimFile` fills the overhang
      // with the repeated value, so the kept entry reads back exactly as it decoded.
      end = Math.max(end, table + (duration + 1) * 4);
    }
    slot += 8;
    end = Math.max(end, slot);
  }
  return { hull: [root, alignUp(end, 4)], slots };
}

// ------------------------------------------------------------------------------- entry encoding

/** Gives the `1/range` to store for a key table with these frames. */
export type InverseKeyRange = (frames: readonly number[]) => number;

function writeKeys(out: ByteBuffer, keys: readonly GxAnimKey[], inverse: InverseKeyRange): number {
  const at = out.alloc(0x08 + keys.length * 0x0c, 4);
  out.u16(at, keys.length);
  out.u16(at + 2, 0);
  out.f32(at + 4, inverse(keys.map((key) => key.frame)));
  keys.forEach((key, i) => {
    const k = at + 0x08 + i * 0x0c;
    out.f32(k, key.frame);
    out.f32(k + 4, key.value);
    out.f32(k + 8, key.tangent);
  });
  return at;
}

/** `1 / (last frame - first frame)`, which is what retail key tables store (0 for a single key). */
export function inverseKeyRange(frames: readonly number[]): number {
  if (frames.length < 2) return 0;
  const range = Math.fround(frames[frames.length - 1]) - Math.fround(frames[0]);
  return range > 0 ? 1 / range : 0;
}

function tracksEqual(a: GxFloatTrackDoc, b: GxFloatTrackDoc): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'constant') return a.value === (b as typeof a).value;
  const other = (b as typeof a).keys;
  return a.keys.length === other.length && a.keys.every((key, i) => key.frame === other[i].frame && key.value === other[i].value && key.tangent === other[i].tangent);
}

const isConstant = (track: GxFloatTrackDoc, value: number) => track.kind === 'constant' && track.value === value;

/**
 * One SRT0 material entry, in the Nintendo converter's style: identity components flagged
 * `SCALE_ONE` / `ROT_ZERO` / `TRANS_ZERO` and not stored, identical S and T scale stored once
 * (`SCALE_UNIFORM`), constants inline, keys in their own tables after the texture-matrix blocks.
 * The name field at +0 is left for the string-ref pass.
 */
export function encodeSrtEntry(slots: ReadonlyArray<SrtSlotRaw | undefined>, inverse: InverseKeyRange = inverseKeyRange): Uint8Array {
  const out = new ByteBuffer(0x200);
  const used = slots.map((slot, i) => (slot ? i : -1)).filter((i) => i >= 0);
  out.alloc(0x0c + used.length * 4);
  let texFlags = 0;
  let indFlags = 0;
  for (const i of used) {
    if (i < 8) texFlags |= 1 << i;
    else indFlags |= 1 << (i - 8);
  }
  out.u32(0x04, texFlags);
  out.u32(0x08, indFlags);

  const pending: Array<{ field: number; keys: GxAnimKey[] }> = [];
  used.forEach((i, n) => {
    const slot = slots[i]!;
    let flags = SRT_EXISTS;
    const tracks: GxFloatTrackDoc[] = [];
    if (isConstant(slot.scaleS, 1) && isConstant(slot.scaleT, 1)) {
      flags |= SRT_SCALE_ONE | SRT_SCALE_UNIFORM | SRT_SCALE_S_CONSTANT | SRT_SCALE_T_CONSTANT;
    } else if (tracksEqual(slot.scaleS, slot.scaleT)) {
      flags |= SRT_SCALE_UNIFORM;
      if (slot.scaleS.kind === 'constant') flags |= SRT_SCALE_S_CONSTANT | SRT_SCALE_T_CONSTANT;
      tracks.push(slot.scaleS);
    } else {
      if (slot.scaleS.kind === 'constant') flags |= SRT_SCALE_S_CONSTANT;
      if (slot.scaleT.kind === 'constant') flags |= SRT_SCALE_T_CONSTANT;
      tracks.push(slot.scaleS, slot.scaleT);
    }
    if (isConstant(slot.rotation, 0)) {
      flags |= SRT_ROT_ZERO | SRT_ROT_CONSTANT;
    } else {
      if (slot.rotation.kind === 'constant') flags |= SRT_ROT_CONSTANT;
      tracks.push(slot.rotation);
    }
    if (isConstant(slot.translateS, 0) && isConstant(slot.translateT, 0)) {
      flags |= SRT_TRANS_ZERO | SRT_TRANS_S_CONSTANT | SRT_TRANS_T_CONSTANT;
    } else {
      if (slot.translateS.kind === 'constant') flags |= SRT_TRANS_S_CONSTANT;
      if (slot.translateT.kind === 'constant') flags |= SRT_TRANS_T_CONSTANT;
      tracks.push(slot.translateS, slot.translateT);
    }
    const texData = out.alloc(0x04 + tracks.length * 4, 4);
    out.u32(0x0c + n * 4, texData);
    out.u32(texData, flags);
    tracks.forEach((track, t) => {
      const field = texData + 0x04 + t * 4;
      if (track.kind === 'constant') out.f32(field, track.value);
      else pending.push({ field, keys: track.keys });
    });
  });
  for (const { field, keys } of pending) {
    const at = writeKeys(out, keys, inverse);
    out.u32(field, at - field);
  }
  out.align(4);
  return out.data.slice(0, out.length);
}

/**
 * One PAT0 material entry. A layer with a single key at frame 0 is stored the retail way, as a
 * constant (texture / palette index inline); anything else gets a key table, whose pointer is
 * relative to the entry.
 */
export function encodePatternEntry(
  slots: ReadonlyArray<PatternSlotRaw | undefined>,
  texIndex: (name: string) => number,
  palIndex: (name: string) => number,
  inverse: InverseKeyRange = inverseKeyRange,
): Uint8Array {
  const out = new ByteBuffer(0x200);
  const used = slots.map((slot, i) => (slot ? i : -1)).filter((i) => i >= 0);
  out.alloc(0x08 + used.length * 4);
  let flags = 0;
  const pending: Array<{ field: number; keys: GxPatternKeyDoc[]; tex: boolean; pal: boolean }> = [];
  used.forEach((i, n) => {
    const keys = slots[i]!.keys;
    const tex = keys.some((key) => key.texture !== '');
    const pal = keys.some((key) => key.palette !== '');
    const constant = keys.length === 1 && keys[0].frame === 0;
    let layerFlags = PAT_EXISTS | (tex ? PAT_TEX_EXISTS : 0) | (pal ? PAT_PAL_EXISTS : 0);
    const field = 0x08 + n * 4;
    if (constant) {
      layerFlags |= PAT_CONSTANT;
      out.u16(field, tex ? texIndex(keys[0].texture) : 0);
      out.u16(field + 2, pal ? palIndex(keys[0].palette) : 0);
    } else {
      pending.push({ field, keys, tex, pal });
    }
    flags |= layerFlags << (i * 4);
  });
  out.u32(0x04, flags);
  for (const { field, keys, tex, pal } of pending) {
    const at = out.alloc(0x08 + keys.length * 0x08, 4);
    out.u16(at, keys.length);
    out.f32(at + 4, inverse(keys.map((key) => key.frame)));
    keys.forEach((key, k) => {
      const entry = at + 0x08 + k * 0x08;
      out.f32(entry, key.frame);
      out.u16(entry + 4, tex && key.texture ? texIndex(key.texture) : 0);
      out.u16(entry + 6, pal && key.palette ? palIndex(key.palette) : 0);
    });
    out.u32(field, at);
  }
  out.align(4);
  return out.data.slice(0, out.length);
}

/** One CLR0 material entry: mask then value (constant) or a pointer, relative to the field, to the table. */
export function encodeColorEntry(slots: ReadonlyArray<ColorSlotRaw | undefined>): Uint8Array {
  const out = new ByteBuffer(0x400);
  const used = slots.map((slot, i) => (slot ? i : -1)).filter((i) => i >= 0);
  out.alloc(0x08 + used.length * 8);
  let flags = 0;
  const pending: Array<{ field: number; frames: number[] }> = [];
  used.forEach((i, n) => {
    const slot = slots[i]!;
    const at = 0x08 + n * 8;
    out.u32(at, slot.mask);
    if (slot.constant) {
      out.u32(at + 4, slot.frames[0]);
      flags |= (CLR_EXISTS | CLR_CONSTANT) << (i * 2);
    } else {
      pending.push({ field: at + 4, frames: slot.frames });
      flags |= CLR_EXISTS << (i * 2);
    }
  });
  out.u32(0x04, flags);
  for (const { field, frames } of pending) {
    const at = out.alloc(frames.length * 4, 4);
    frames.forEach((value, f) => out.u32(at + f * 4, value));
    out.u32(field, at - field);
  }
  out.align(4);
  return out.data.slice(0, out.length);
}

// --------------------------------------------------------------------------------- file writing

export type AnimFileEntryWrite =
  /** An entry kept verbatim from `template`. */
  | { name: string; root: number; hull: [number, number] }
  /** A freshly encoded entry. */
  | { name: string; bytes: Uint8Array };

export interface AnimFileWrite {
  kind: MaterialAnimKind;
  /** The file being rewritten, or null for a new one. Supplies the header and the kept entries. */
  template: AnimFileRaw | null;
  name: string;
  duration: number;
  loop: boolean;
  texMtxMode: number;
  entries: AnimFileEntryWrite[];
  texNames: string[];
  palNames: string[];
}

/**
 * Lays a file out as header, dictionary, the kept entries' hulls (verbatim, overlapping hulls
 * copied as one block so that shared tables stay shared), the new entries, then (PAT0) the name
 * and runtime-pointer tables. Every name is returned as a string ref.
 */
export function writeAnimFile(file: AnimFileWrite): { data: Uint8Array; stringRefs: BrresStringRef[] } {
  const magic = MATERIAL_ANIM_MAGICS[file.kind];
  const version = file.template?.version ?? MATERIAL_ANIM_NEW_VERSION[file.kind];
  const layout = headerLayout(magic, version)!;
  const source = file.template?.subFile.data ?? null;
  const out = new ByteBuffer(0x400 + (source?.length ?? 0) * 2);
  const refs: BrresStringRef[] = [];

  out.alloc(layout.size);
  if (source) out.bytes(0, source.subarray(0, layout.size));
  else out.bytes(0, new TextEncoder().encode(magic));
  out.u32(0x08, version);

  const dicAt = out.alloc(resDicSize(file.entries.length), 4);

  // Kept entries: merge overlapping hulls into blocks and copy each block once.
  const roots = new Map<AnimFileEntryWrite, number>();
  const kept = file.entries.filter((entry): entry is Extract<AnimFileEntryWrite, { root: number }> => 'root' in entry);
  if (kept.length > 0 && source) {
    const sorted = [...kept].sort((a, b) => a.hull[0] - b.hull[0]);
    let block: { start: number; end: number; members: typeof kept } | null = null;
    const flush = () => {
      if (!block) return;
      const at = out.allocPhased(block.end - block.start, 4, (4 - (block.start & 3)) & 3);
      out.bytes(at, source.subarray(block.start, Math.min(block.end, source.length)));
      // Only a CLR0 table that ran off the end of its file overhangs; repeat its last value.
      for (let p = source.length; p + 4 <= block.end; p += 4) out.bytes(at + (p - block.start), source.subarray(source.length - 4));
      for (const member of block.members) roots.set(member, at + (member.root - block.start));
    };
    for (const entry of sorted) {
      if (block && entry.hull[0] < block.end) {
        block.end = Math.max(block.end, entry.hull[1]);
        block.members.push(entry);
      } else {
        flush();
        block = { start: entry.hull[0], end: entry.hull[1], members: [entry] };
      }
    }
    flush();
  }
  for (const entry of file.entries) {
    if (!('bytes' in entry)) continue;
    const at = out.alloc(entry.bytes.length, 4);
    out.bytes(at, entry.bytes);
    roots.set(entry, at);
  }

  writeResDic(out.data, dicAt, file.entries.map((entry) => ({ name: entry.name, nameOffset: dicAt, dataOffset: roots.get(entry)! })));
  file.entries.forEach((entry, i) => {
    refs.push({ offset: dicAt + 0x08 + (i + 1) * 0x10 + 0x08, base: dicAt, value: entry.name });
    const root = roots.get(entry)!;
    refs.push({ offset: root, base: root, value: entry.name });
  });

  if (file.kind === 'pat0') {
    const texTable = out.alloc(file.texNames.length * 4, 4);
    file.texNames.forEach((name, i) => refs.push({ offset: texTable + i * 4, base: texTable, value: name }));
    const palTable = out.alloc(file.palNames.length * 4, 4);
    file.palNames.forEach((name, i) => refs.push({ offset: palTable + i * 4, base: palTable, value: name }));
    // Filled in by the game at bind time.
    const texPtrs = out.alloc(file.texNames.length * 4, 4);
    const palPtrs = out.alloc(file.palNames.length * 4, 4);
    out.u32(layout.texNameTable!, texTable);
    out.u32(layout.palNameTable!, palTable);
    out.u32(layout.texPtrTable!, texPtrs);
    out.u32(layout.palPtrTable!, palPtrs);
    out.u16(layout.numTex!, file.texNames.length);
    out.u16(layout.numPal!, file.palNames.length);
  }

  if (layout.userData !== null) {
    const user = file.template?.userData;
    if (source && user) {
      const at = out.alloc(user.size, 4);
      out.bytes(at, source.subarray(user.offset, user.offset + user.size));
      out.u32(layout.userData, at);
      refs.push(...moveStringRefs(user.refs, at - user.offset));
    } else out.u32(layout.userData, 0);
  }
  out.u32(0x10, dicAt);
  refs.push({ offset: layout.name, value: file.name });
  if (file.template?.origPath) refs.push({ offset: layout.origPath, value: file.template.origPath });
  else out.u32(layout.origPath, 0);
  out.u16(layout.duration, file.duration);
  out.u16(layout.count, file.entries.length);
  out.u32(layout.loop, file.loop ? 1 : 0);
  if (layout.texMtxMode !== undefined) out.u32(layout.texMtxMode, file.texMtxMode);

  const total = out.align(4);
  out.u32(0x04, total);
  return { data: out.data.slice(0, total), stringRefs: refs };
}

// ---------------------------------------------------------------------------------- string refs

/**
 * Every pool pointer of an untouched animation sub-file (SRT0 / PAT0 / CLR0 / CHR0 / VIS0): the
 * header's name and original path, the dictionary's names, each entry's name at +0 and PAT0's
 * name tables, plus any user data. Null for a kind or version this cannot describe.
 */
export function collectAnimationStringRefs(raw: BrresRaw, subFile: BrresSubFileRaw): BrresStringRef[] | null {
  const data = subFile.data;
  const view = viewOf(data);
  const layout = headerLayout(subFile.magic, view.getUint32(0x08));
  if (!layout) return null;
  const user = layout.userData !== null ? view.getUint32(layout.userData) : 0;
  const readName = makeSubFileNameReader(raw, subFile);
  const refs: BrresStringRef[] = [{ offset: layout.name, value: readName(view.getInt32(layout.name)) }];
  const origPath = view.getInt32(layout.origPath);
  if (user) refs.push(...readUserData(data, user, data.length, readName).refs);
  if (origPath !== 0) refs.push({ offset: layout.origPath, value: readName(origPath) });
  const dicAt = view.getUint32(0x10);
  const dic = readResDic(data, dicAt, readName);
  dic?.entries.forEach((entry, i) => {
    refs.push({ offset: dicAt + 0x08 + (i + 1) * 0x10 + 0x08, base: dicAt, value: entry.name });
    refs.push({ offset: entry.dataOffset, base: entry.dataOffset, value: readName(entry.dataOffset + view.getInt32(entry.dataOffset)) });
  });
  if (subFile.magic === 'PAT0') {
    for (const [tableField, countField] of [[layout.texNameTable!, layout.numTex!], [layout.palNameTable!, layout.numPal!]]) {
      const table = view.getUint32(tableField);
      const count = view.getUint16(countField);
      for (let i = 0; i < count; i++) {
        refs.push({ offset: table + i * 4, base: table, value: readName(table + view.getInt32(table + i * 4)) });
      }
    }
  }
  return refs;
}

/** String refs for any sub-file kind this library can describe, or null. */
export function deriveStringRefs(raw: BrresRaw, subFile: BrresSubFileRaw): BrresStringRef[] | null {
  if (subFile.stringRefs) return subFile.stringRefs;
  if (subFile.magic === 'MDL0') {
    try {
      return new Mdl0Editor(subFile.data, makeSubFileNameReader(raw, subFile)).collectStringRefs();
    } catch {
      return null;
    }
  }
  return collectAnimationStringRefs(raw, subFile);
}
