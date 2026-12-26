// Material animations (SRT0 / PAT0 / CLR0) in a BRRES, as `GxMaterialAnimDoc`.
//
// The archive stores animations per *file*, each file a dictionary of per-material entries that
// share the file's length and loop mode. The editor wants the opposite view: everything that moves
// one material. `decodeMaterialAnimations` gathers that material's entries out of every file;
// `applyMaterialAnimations` writes a changed view back, touching only the entries that changed.
//
// Rules the writer keeps (see `docs/MATERIAL-ANIMATIONS.md`):
//
//  - Nothing changed, nothing written: the archive comes back byte for byte.
//  - A file is rewritten only when one of its entries changed, and then the entries that did not
//    change are copied verbatim (`writeAnimFile`), never re-encoded.
//  - An edited slot lives in exactly one file afterwards; new slots go to a file whose length and
//    loop mode (and, for SRT0, matrix convention) match, honouring `GxAnimClip.file` first, or to
//    a new file named the retail way when the archive is one the game plays every file of.
//  - Every sub-file keeps its offset modulo 32 (textures and display lists need the alignment),
//    and every sub-file that moves relative to the string pool declares its names.
//
// Entries are keyed by material *name*: two models of one archive with a same-named material
// share their animations, on the console as in noclip. `applyMaterialAnimations` says so in a
// warning when it matters.

import {
  BRRES_MODELS_GROUP,
  BRRES_PALETTES_GROUP,
  BRRES_TEXTURES_GROUP,
  makeSubFileNameReader,
  readBrresRaw,
  writeBrres,
  type BrresGroupRaw,
  type BrresRaw,
  type BrresSubFileRaw,
} from '../brres/brresRaw';
import { Mdl0Editor } from '../brres/mdl0Raw';
import { readResDic, resDicSize } from '../brres/resDic';
import { internString, readCString } from '../brres/stringPool';
import {
  AnimFormatError,
  COLOR_SLOT_COUNT,
  MATERIAL_ANIM_GROUPS,
  MATERIAL_ANIM_KINDS,
  MATERIAL_ANIM_MAGICS,
  PATTERN_SLOT_COUNT,
  TEX_SRT_SLOT_COUNT,
  collectAnimationStringRefs,
  deriveStringRefs,
  encodeColorEntry,
  encodePatternEntry,
  encodeSrtEntry,
  inverseKeyRange,
  readAnimFile,
  writeAnimFile,
  type AnimEntryRaw,
  type AnimFileRaw,
  type AnimFileWrite,
  type ColorSlotRaw,
  type InverseKeyRange,
  type MaterialAnimKind,
  type PatternSlotRaw,
  type SlotRaw,
  type SrtSlotRaw,
} from './materialAnimRaw';
import {
  GxMaterialError,
  type ApplyMaterialAnimationsResult,
  type GxAnimTimebase,
  type GxColorAnimDoc,
  type GxFloatTrackDoc,
  type GxMaterialAnimDoc,
  type GxPatternAnimDoc,
  type GxTexMatrixMode,
  type GxTexSrtAnimDoc,
} from './types';

export type { MaterialAnimKind } from './materialAnimRaw';

const TEX_MATRIX_MODES: readonly GxTexMatrixMode[] = ['maya', 'xsi', 'max'];

type SlotDoc = GxTexSrtAnimDoc | GxPatternAnimDoc | GxColorAnimDoc;

const DOC_FIELD = { srt0: 'texSrt', pat0: 'pattern', clr0: 'color' } as const;
const SLOT_COUNT: Readonly<Record<MaterialAnimKind, number>> = { srt0: TEX_SRT_SLOT_COUNT, pat0: PATTERN_SLOT_COUNT, clr0: COLOR_SLOT_COUNT };
const KIND_WORDS: Readonly<Record<MaterialAnimKind, string>> = { srt0: 'texture animation', pat0: 'flipbook', clr0: 'colour animation' };

export function createEmptyMaterialAnimDoc(): GxMaterialAnimDoc {
  return {
    texSrt: new Array<null>(TEX_SRT_SLOT_COUNT).fill(null),
    pattern: new Array<null>(PATTERN_SLOT_COUNT).fill(null),
    color: new Array<null>(COLOR_SLOT_COUNT).fill(null),
  };
}

// ---------------------------------------------------------------------------------- file states

interface EntryState {
  name: string;
  /** The entry as read, or null for one this edit created. */
  source: AnimEntryRaw | null;
  slots: Array<SlotRaw | undefined>;
  /** True when the entry has to be re-encoded rather than copied. */
  dirty: boolean;
}

interface FileState {
  kind: MaterialAnimKind;
  raw: AnimFileRaw | null;
  subFile: BrresSubFileRaw | null;
  name: string;
  duration: number;
  loop: boolean;
  texMtxMode: number;
  entries: EntryState[];
  texNames: string[];
  palNames: string[];
  dirty: boolean;
}

/** Every readable SRT0 / PAT0 / CLR0, in group (dictionary) order. Unreadable versions are skipped and left alone. */
function loadFileStates(raw: BrresRaw): Record<MaterialAnimKind, FileState[]> {
  const out = { srt0: [], pat0: [], clr0: [] } as Record<MaterialAnimKind, FileState[]>;
  for (const kind of MATERIAL_ANIM_KINDS) {
    const group = raw.groups.find((candidate) => candidate.name === MATERIAL_ANIM_GROUPS[kind]);
    for (const subFile of group?.entries ?? []) {
      if (subFile.magic !== MATERIAL_ANIM_MAGICS[kind]) continue;
      let file: AnimFileRaw;
      try {
        file = readAnimFile(raw, subFile, kind);
      } catch (error) {
        if (error instanceof AnimFormatError || error instanceof RangeError) continue;
        throw error;
      }
      out[kind].push({
        kind,
        raw: file,
        subFile,
        name: file.name,
        duration: file.duration,
        loop: file.loop,
        texMtxMode: file.texMtxMode,
        entries: file.entries.map((entry) => ({ name: entry.name, source: entry, slots: [...entry.slots], dirty: false })),
        texNames: [...file.texNames],
        palNames: [...file.palNames],
        dirty: false,
      });
    }
  }
  return out;
}

function entryOf(file: FileState, materialName: string): EntryState | undefined {
  return file.entries.find((entry) => entry.name === materialName);
}

// -------------------------------------------------------------------------------------- decode

function cloneTrack(track: GxFloatTrackDoc): GxFloatTrackDoc {
  return track.kind === 'constant' ? { kind: 'constant', value: track.value } : { kind: 'keys', keys: track.keys.map((key) => ({ ...key })) };
}

function slotToDoc(file: FileState, slot: SlotRaw): SlotDoc {
  const clip = { duration: file.duration, loop: file.loop, file: file.name };
  if (file.kind === 'srt0') {
    const srt = slot as SrtSlotRaw;
    return {
      ...clip,
      scaleS: cloneTrack(srt.scaleS),
      scaleT: cloneTrack(srt.scaleT),
      rotation: cloneTrack(srt.rotation),
      translateS: cloneTrack(srt.translateS),
      translateT: cloneTrack(srt.translateT),
      texMatrixMode: TEX_MATRIX_MODES[file.texMtxMode] ?? 'maya',
    };
  }
  if (file.kind === 'pat0') return { ...clip, keys: (slot as PatternSlotRaw).keys.map((key) => ({ ...key })) };
  const color = slot as ColorSlotRaw;
  return { ...clip, mask: color.mask >>> 0, frames: color.frames.map((value) => value >>> 0), constant: color.constant };
}

/**
 * The file that drives a slot: the last one, in dictionary order, with an entry for it. noclip
 * binds every file in order and a later binding replaces an earlier one per slot, so that is the
 * one the viewport shows; a slot shadowed in an earlier file is left as it is.
 */
function winningFile(files: readonly FileState[], materialName: string, slot: number): FileState | null {
  for (let i = files.length - 1; i >= 0; i--) {
    if (entryOf(files[i], materialName)?.slots[slot]) return files[i];
  }
  return null;
}

function decodeFromStates(states: Record<MaterialAnimKind, FileState[]>, materialName: string): GxMaterialAnimDoc {
  const doc = createEmptyMaterialAnimDoc();
  for (const kind of MATERIAL_ANIM_KINDS) {
    const list = doc[DOC_FIELD[kind]] as Array<SlotDoc | null>;
    for (let i = 0; i < SLOT_COUNT[kind]; i++) {
      const file = winningFile(states[kind], materialName, i);
      list[i] = file ? slotToDoc(file, entryOf(file, materialName)!.slots[i]!) : null;
    }
  }
  return doc;
}

export function decodeMaterialAnimations(brres: Uint8Array, _modelName: string, materialName: string): GxMaterialAnimDoc {
  return decodeFromStates(loadFileStates(readBrresRaw(brres)), materialName);
}

/** Which material names have SRT0 / PAT0 / CLR0 entries, for `listArchiveMaterials`. */
export function listAnimatedMaterials(raw: BrresRaw): Map<string, { uv: boolean; flipbook: boolean; color: boolean }> {
  const states = loadFileStates(raw);
  const out = new Map<string, { uv: boolean; flipbook: boolean; color: boolean }>();
  const field = { srt0: 'uv', pat0: 'flipbook', clr0: 'color' } as const;
  for (const kind of MATERIAL_ANIM_KINDS) {
    for (const file of states[kind]) {
      for (const entry of file.entries) {
        if (!entry.slots.some(Boolean)) continue;
        const flags = out.get(entry.name) ?? { uv: false, flipbook: false, color: false };
        flags[field[kind]] = true;
        out.set(entry.name, flags);
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------ timebase

/**
 * Whether the game plays every animation file in this archive regardless of its name. Only the
 * course model does: across 222 tracks its SRT0s are called `course`, `course2`..`course8`, but
 * also `water`, `NewSRT`, `arrows_6334`, `Railings & Arrows`, `vrcorn`, ..., and authors ship
 * those because they play. Objects (and the skybox, whose files are almost all called `vrcorn`)
 * bind their animations by name, so a file the object does not ask for never plays.
 */
export function archivePlaysEveryAnimation(archivePath: string): boolean {
  const base = archivePath.replace(/\\/g, '/').split('/').pop()?.toLowerCase() ?? '';
  return base === 'course_model.brres';
}

function timebaseFromStates(states: Record<MaterialAnimKind, FileState[]>, archivePath: string): GxAnimTimebase {
  const files: GxAnimTimebase['files'] = [];
  for (const kind of MATERIAL_ANIM_KINDS) {
    for (const file of states[kind]) {
      files.push({ kind, name: file.name, duration: file.duration, loop: file.loop, materials: file.entries.map((entry) => entry.name) });
    }
  }
  return { canCreateFiles: archivePlaysEveryAnimation(archivePath), files };
}

export function describeAnimationTimebase(brres: Uint8Array, archivePath: string): GxAnimTimebase {
  return timebaseFromStates(loadFileStates(readBrresRaw(brres)), archivePath);
}

// ---------------------------------------------------------------------------------- validation

function fail(message: string): never {
  throw new GxMaterialError(message);
}

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function validateTrack(track: GxFloatTrackDoc | undefined, where: string): void {
  if (!track || (track.kind !== 'constant' && track.kind !== 'keys')) fail(`${where} is missing.`);
  if (track.kind === 'constant') {
    if (!isFiniteNumber(track.value)) fail(`${where} is not a number.`);
    return;
  }
  if (!Array.isArray(track.keys) || track.keys.length === 0) fail(`${where} has no keys.`);
  if (track.keys.length > 0xffff) fail(`${where} has more keys than a file can hold.`);
  track.keys.forEach((key, i) => {
    if (!isFiniteNumber(key.frame) || !isFiniteNumber(key.value) || !isFiniteNumber(key.tangent)) fail(`${where}, key ${i + 1}, is not a number.`);
  });
}

function validateClip(clip: SlotDoc, where: string): void {
  if (!Number.isInteger(clip.duration) || clip.duration < 1 || clip.duration > 0xffff) {
    fail(`${where} is ${clip.duration} frames long; an animation lasts 1 to 65535 frames.`);
  }
  if (typeof clip.loop !== 'boolean') fail(`${where} does not say whether it repeats.`);
  if (clip.file !== undefined && (typeof clip.file !== 'string' || clip.file === '')) fail(`${where} names an invalid file.`);
}

function validateAnimDoc(anim: GxMaterialAnimDoc): void {
  if (!anim || !Array.isArray(anim.texSrt) || !Array.isArray(anim.pattern) || !Array.isArray(anim.color)) fail('The animation data is incomplete.');
  if (anim.texSrt.length > TEX_SRT_SLOT_COUNT) fail(`A material has ${TEX_SRT_SLOT_COUNT} texture matrices (8 regular, 3 indirect), not ${anim.texSrt.length}.`);
  if (anim.pattern.length > PATTERN_SLOT_COUNT) fail(`A material has at most 8 layers, not ${anim.pattern.length}.`);
  if (anim.color.length > COLOR_SLOT_COUNT) fail(`A material has ${COLOR_SLOT_COUNT} animatable colours, not ${anim.color.length}.`);
  anim.texSrt.forEach((slot, i) => {
    if (!slot) return;
    const where = `The texture animation of matrix ${i}`;
    validateClip(slot, where);
    if (!TEX_MATRIX_MODES.includes(slot.texMatrixMode)) fail(`${where} has an unknown matrix convention "${slot.texMatrixMode}".`);
    validateTrack(slot.scaleS, `${where}, scale U,`);
    validateTrack(slot.scaleT, `${where}, scale V,`);
    validateTrack(slot.rotation, `${where}, rotation,`);
    validateTrack(slot.translateS, `${where}, offset U,`);
    validateTrack(slot.translateT, `${where}, offset V,`);
  });
  anim.pattern.forEach((slot, i) => {
    if (!slot) return;
    const where = `The flipbook of layer ${i}`;
    validateClip(slot, where);
    if (!Array.isArray(slot.keys) || slot.keys.length === 0) fail(`${where} has no frames.`);
    if (slot.keys.length > 0xffff) fail(`${where} has more frames than a file can hold.`);
    slot.keys.forEach((key, k) => {
      if (!isFiniteNumber(key.frame)) fail(`${where}, frame ${k + 1}, has no time.`);
      if (typeof key.texture !== 'string' || typeof key.palette !== 'string') fail(`${where}, frame ${k + 1}, names no texture.`);
    });
    if (!slot.keys.some((key) => key.texture !== '' || key.palette !== '')) fail(`${where} names no texture.`);
  });
  anim.color.forEach((slot, i) => {
    if (!slot) return;
    const where = `The colour animation of ${COLOR_TARGET_WORDS[i]}`;
    validateClip(slot, where);
    const isU32 = (value: unknown) => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 0xffffffff;
    if (!isU32(slot.mask)) fail(`${where} has an invalid mask.`);
    if (!Array.isArray(slot.frames) || !slot.frames.every(isU32)) fail(`${where} has an invalid colour.`);
    if (slot.constant ? slot.frames.length !== 1 : slot.frames.length !== slot.duration + 1 && slot.frames.length !== slot.duration) {
      fail(`${where} has ${slot.frames.length} colours for ${slot.duration} frames; it needs ${slot.constant ? 1 : slot.duration + 1}.`);
    }
  });
}

const isSorted = (frames: readonly number[]) => frames.every((frame, i) => i === 0 || frame >= frames[i - 1]);
const sameFrames = (a: readonly number[], b: readonly number[] | undefined) => !!b && a.length === b.length && a.every((frame, i) => frame === b[i]);

/**
 * The checks only a slot that is about to be written needs. Keys have to be in time order, except
 * where the stored slot already had exactly these (out-of-order) times: a few custom tracks ship
 * such flipbooks, and editing one of their pictures must not be refused. A flipbook frame has to
 * name a texture the archive has, unless the archive already named it (objects borrow textures
 * from Common.szs).
 */
function checkWrittenSlot(kind: MaterialAnimKind, slot: number, want: SlotDoc, have: SlotDoc | null, known: { textures: Set<string>; palettes: Set<string> }): void {
  if (kind === 'srt0') {
    const srt = want as GxTexSrtAnimDoc;
    const old = have as GxTexSrtAnimDoc | null;
    for (const field of ['scaleS', 'scaleT', 'rotation', 'translateS', 'translateT'] as const) {
      const track = srt[field];
      if (track.kind !== 'keys') continue;
      const frames = track.keys.map((key) => key.frame);
      const before = old?.[field].kind === 'keys' ? old[field].keys.map((key) => key.frame) : undefined;
      if (!isSorted(frames) && !sameFrames(frames, before)) fail(`The texture animation of ${slotWords(kind, slot)}: the keys are not in time order.`);
    }
  } else if (kind === 'pat0') {
    const keys = (want as GxPatternAnimDoc).keys;
    const old = (have as GxPatternAnimDoc | null)?.keys;
    const frames = keys.map((key) => key.frame);
    if (!isSorted(frames) && !sameFrames(frames, old?.map((key) => key.frame))) fail(`The flipbook of ${slotWords(kind, slot)}: the frames are not in time order.`);
    for (const key of keys) {
      if (key.texture && !known.textures.has(key.texture) && !old?.some((other) => other.texture === key.texture)) {
        fail(`This archive has no texture called "${key.texture}"; add it before using it in a flipbook.`);
      }
      if (key.palette && !known.palettes.has(key.palette) && !old?.some((other) => other.palette === key.palette)) {
        fail(`This archive has no palette called "${key.palette}".`);
      }
    }
  }
}

const COLOR_TARGET_WORDS = [
  'lighting colour 0', 'lighting colour 1', 'ambient colour 0', 'ambient colour 1',
  'colour register 0', 'colour register 1', 'colour register 2',
  'constant colour 0', 'constant colour 1', 'constant colour 2', 'constant colour 3',
];

// ------------------------------------------------------------------------------- doc <-> slots

function slotFromDoc(kind: MaterialAnimKind, doc: SlotDoc): SlotRaw {
  if (kind === 'srt0') {
    const srt = doc as GxTexSrtAnimDoc;
    return {
      scaleS: cloneTrack(srt.scaleS),
      scaleT: cloneTrack(srt.scaleT),
      rotation: cloneTrack(srt.rotation),
      translateS: cloneTrack(srt.translateS),
      translateT: cloneTrack(srt.translateT),
    };
  }
  if (kind === 'pat0') return { keys: (doc as GxPatternAnimDoc).keys.map((key) => ({ ...key })) };
  const color = doc as GxColorAnimDoc;
  const frames = color.frames.map((value) => value >>> 0);
  // The file stores one value more than the length (the frame *at* the end); a doc with exactly
  // `duration` values gets the frame the animation lands on repeated.
  if (!color.constant && frames.length === color.duration) frames.push(color.loop ? frames[0] : frames[frames.length - 1]);
  return { mask: color.mask >>> 0, frames, constant: color.constant };
}

function tracksEqual(a: GxFloatTrackDoc, b: GxFloatTrackDoc): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'constant') return a.value === (b as typeof a).value;
  const other = (b as typeof a).keys;
  return a.keys.length === other.length && a.keys.every((key, i) => key.frame === other[i].frame && key.value === other[i].value && key.tangent === other[i].tangent);
}

/** Same content, ignoring which file it lives in. */
function slotDocsEqual(kind: MaterialAnimKind, a: SlotDoc, b: SlotDoc): boolean {
  if (a.duration !== b.duration || a.loop !== b.loop) return false;
  if (kind === 'srt0') {
    const x = a as GxTexSrtAnimDoc;
    const y = b as GxTexSrtAnimDoc;
    return x.texMatrixMode === y.texMatrixMode && tracksEqual(x.scaleS, y.scaleS) && tracksEqual(x.scaleT, y.scaleT) &&
      tracksEqual(x.rotation, y.rotation) && tracksEqual(x.translateS, y.translateS) && tracksEqual(x.translateT, y.translateT);
  }
  if (kind === 'pat0') {
    const x = (a as GxPatternAnimDoc).keys;
    const y = (b as GxPatternAnimDoc).keys;
    return x.length === y.length && x.every((key, i) => key.frame === y[i].frame && key.texture === y[i].texture && key.palette === y[i].palette);
  }
  const x = a as GxColorAnimDoc;
  const y = b as GxColorAnimDoc;
  return x.constant === y.constant && (x.mask >>> 0) === (y.mask >>> 0) && x.frames.length === y.frames.length && x.frames.every((value, i) => (value >>> 0) === (y.frames[i] >>> 0));
}

/** Stretches a slot onto a file of a different length, keeping its shape (and a loop seamless). */
function rescaleSlot(kind: MaterialAnimKind, slot: SlotRaw, from: number, to: number): SlotRaw {
  const ratio = to / from;
  if (kind === 'srt0') {
    const srt = slot as SrtSlotRaw;
    const scale = (track: GxFloatTrackDoc): GxFloatTrackDoc => track.kind === 'constant'
      ? track
      : { kind: 'keys', keys: track.keys.map((key) => ({ frame: key.frame * ratio, value: key.value, tangent: key.tangent / ratio })) };
    return { scaleS: scale(srt.scaleS), scaleT: scale(srt.scaleT), rotation: scale(srt.rotation), translateS: scale(srt.translateS), translateT: scale(srt.translateT) };
  }
  if (kind === 'pat0') return { keys: (slot as PatternSlotRaw).keys.map((key) => ({ ...key, frame: key.frame * ratio })) };
  const color = slot as ColorSlotRaw;
  if (color.constant) return color;
  const frames: number[] = [];
  for (let f = 0; f <= to; f++) {
    const at = Math.min(from, f / ratio);
    const i0 = Math.floor(at);
    const i1 = Math.min(color.frames.length - 1, i0 + 1);
    const t = at - i0;
    const a = color.frames[Math.min(i0, color.frames.length - 1)];
    const b = color.frames[i1];
    let packed = 0;
    for (let shift = 24; shift >= 0; shift -= 8) {
      const channel = Math.round(((a >>> shift) & 0xff) * (1 - t) + ((b >>> shift) & 0xff) * t);
      packed = (packed | (channel << shift)) >>> 0;
    }
    frames.push(packed);
  }
  return { mask: color.mask, frames, constant: false };
}

// ---------------------------------------------------------------------------------------- apply

interface ApplyContext {
  raw: BrresRaw;
  states: Record<MaterialAnimKind, FileState[]>;
  modelName: string;
  materialName: string;
  canCreateFiles: boolean;
  warnings: string[];
}

function modeIndex(mode: GxTexMatrixMode): number {
  return Math.max(0, TEX_MATRIX_MODES.indexOf(mode));
}

function fileMatches(kind: MaterialAnimKind, file: FileState, doc: SlotDoc): boolean {
  return file.duration === doc.duration && file.loop === doc.loop && (kind !== 'srt0' || file.texMtxMode === modeIndex((doc as GxTexSrtAnimDoc).texMatrixMode));
}

function describeClip(duration: number, loop: boolean): string {
  return `${duration} frame${duration === 1 ? '' : 's'}${loop ? ', repeating' : ', playing once'}`;
}

/** A name for a new file, the way retail names them: `<model>`, `<model>2`, `<model>3`, ... */
function freeFileName(ctx: ApplyContext, kind: MaterialAnimKind, preferred?: string): string {
  const group = ctx.raw.groups.find((candidate) => candidate.name === MATERIAL_ANIM_GROUPS[kind]);
  const taken = new Set([...(group?.entries.map((entry) => entry.name) ?? []), ...ctx.states[kind].map((file) => file.name)]);
  if (preferred && !taken.has(preferred)) return preferred;
  const base = ctx.modelName || 'course';
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base}${i}`;
    if (!taken.has(name)) return name;
  }
}

function createFile(ctx: ApplyContext, kind: MaterialAnimKind, doc: SlotDoc, preferred?: string): FileState {
  const file: FileState = {
    kind,
    raw: null,
    subFile: null,
    name: freeFileName(ctx, kind, preferred),
    duration: doc.duration,
    loop: doc.loop,
    texMtxMode: kind === 'srt0' ? modeIndex((doc as GxTexSrtAnimDoc).texMatrixMode) : 0,
    entries: [],
    texNames: [],
    palNames: [],
    dirty: true,
  };
  ctx.states[kind].push(file);
  return file;
}

/** Where a new or changed slot goes, and how far it has to be stretched to get there. */
function chooseTarget(ctx: ApplyContext, kind: MaterialAnimKind, slot: number, want: SlotDoc, have: SlotDoc | null): FileState {
  const files = ctx.states[kind];
  const matching = files.filter((file) => fileMatches(kind, file, want));
  const named = want.file !== undefined ? files.find((file) => file.name === want.file) : undefined;
  if (named && matching.includes(named)) return named;
  const current = have?.file !== undefined ? matching.find((file) => file.name === have.file) : undefined;
  if (current) return current;
  // Join the material's other slots, in the file that wins when two have it.
  const withEntry = [...matching].reverse().find((file) => entryOf(file, ctx.materialName));
  if (withEntry) return withEntry;
  const modelNamed = matching.find((file) => file.name === ctx.modelName);
  if (modelNamed) return modelNamed;
  if (matching.length > 0) return matching[0];

  if (ctx.canCreateFiles) return createFile(ctx, kind, want, named ? undefined : want.file);

  const what = `the ${KIND_WORDS[kind]} of "${ctx.materialName}" (${slotWords(kind, slot)})`;
  if (files.length === 0) {
    const file = createFile(ctx, kind, want);
    ctx.warnings.push(
      `This archive had no ${KIND_WORDS[kind]} file, so a new one called "${file.name}" was made for ${what}. ` +
      'Objects only play the animation files their code asks for, usually the one named after the model; check it in game.',
    );
    return file;
  }
  // Objects play files by name, so a new file would never play: use the best existing one.
  const score = (file: FileState) =>
    (entryOf(file, ctx.materialName) ? 0 : 4) + (file.name === ctx.modelName ? 0 : 2) + (file.loop === want.loop ? 0 : 1);
  const best = [...files].sort((a, b) => score(a) - score(b) || Math.abs(a.duration - want.duration) - Math.abs(b.duration - want.duration))[0];
  const notes: string[] = [];
  if (best.duration !== want.duration) {
    const factor = want.duration / best.duration;
    notes.push(`stretched from ${want.duration} to ${best.duration} frames, so it runs ${factor > 1 ? `${round2(factor)}x faster` : `${round2(1 / factor)}x slower`}`);
  }
  if (best.loop !== want.loop) notes.push(best.loop ? 'it repeats rather than playing once' : 'it plays once rather than repeating');
  if (kind === 'srt0' && best.texMtxMode !== modeIndex((want as GxTexSrtAnimDoc).texMatrixMode)) {
    notes.push(`it uses the file's ${TEX_MATRIX_MODES[best.texMtxMode] ?? 'maya'} matrix convention`);
  }
  ctx.warnings.push(
    `This object only plays the animation files it already has, and none of them is ${describeClip(want.duration, want.loop)}; ` +
    `${what} was put in "${best.name}" (${describeClip(best.duration, best.loop)}) instead: ${notes.join('; ')}.`,
  );
  return best;
}

function round2(value: number): string {
  return (Math.round(value * 100) / 100).toString();
}

function slotWords(kind: MaterialAnimKind, slot: number): string {
  if (kind === 'srt0') return slot < 8 ? `texture matrix ${slot}` : `indirect matrix ${slot - 8}`;
  if (kind === 'pat0') return `layer ${slot}`;
  return COLOR_TARGET_WORDS[slot];
}

function ensureEntry(file: FileState, materialName: string): EntryState {
  let entry = entryOf(file, materialName);
  if (!entry) {
    entry = { name: materialName, source: null, slots: [], dirty: true };
    file.entries.push(entry);
  }
  return entry;
}

function setSlot(file: FileState, materialName: string, slot: number, value: SlotRaw | undefined): void {
  const entry = value ? ensureEntry(file, materialName) : entryOf(file, materialName);
  if (!entry) return;
  entry.slots[slot] = value;
  entry.dirty = true;
  file.dirty = true;
}

function modelMaterialNames(raw: BrresRaw): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const subFile of raw.groups.find((group) => group.name === BRRES_MODELS_GROUP)?.entries ?? []) {
    try {
      const editor = new Mdl0Editor(subFile.data, makeSubFileNameReader(raw, subFile));
      out.set(subFile.name, editor.getDic('material')?.entries.map((entry) => entry.name) ?? []);
    } catch {
      out.set(subFile.name, []);
    }
  }
  return out;
}

export function applyMaterialAnimations(
  brres: Uint8Array,
  modelName: string,
  materialName: string,
  anim: GxMaterialAnimDoc,
  options: { archivePath?: string } = {},
): ApplyMaterialAnimationsResult {
  validateAnimDoc(anim);
  const raw = readBrresRaw(brres);
  const models = modelMaterialNames(raw);
  const resolvedModel = models.has(modelName) ? modelName : modelName === '' ? [...models.keys()][0] : undefined;
  if (resolvedModel === undefined) fail(`This archive has no model called "${modelName}".`);
  if (!models.get(resolvedModel)!.includes(materialName)) fail(`Model "${resolvedModel}" has no material called "${materialName}".`);

  const states = loadFileStates(raw);
  const current = decodeFromStates(states, materialName);
  const ctx: ApplyContext = {
    raw,
    states,
    modelName: resolvedModel,
    materialName,
    canCreateFiles: archivePlaysEveryAnimation(options.archivePath ?? ''),
    warnings: [],
  };

  // Names a flipbook may use: the archive's own, plus any an existing PAT0 already refers to.
  const known = {
    textures: new Set(raw.groups.find((group) => group.name === BRRES_TEXTURES_GROUP)?.entries.map((entry) => entry.name) ?? []),
    palettes: new Set(raw.groups.find((group) => group.name === BRRES_PALETTES_GROUP)?.entries.map((entry) => entry.name) ?? []),
  };
  for (const file of states.pat0) {
    file.texNames.forEach((name) => known.textures.add(name));
    file.palNames.forEach((name) => known.palettes.add(name));
  }

  let changed = false;
  for (const kind of MATERIAL_ANIM_KINDS) {
    const wanted = anim[DOC_FIELD[kind]] as ReadonlyArray<SlotDoc | null | undefined>;
    const had = current[DOC_FIELD[kind]] as ReadonlyArray<SlotDoc | null>;
    for (let slot = 0; slot < SLOT_COUNT[kind]; slot++) {
      const want = wanted[slot] ?? null;
      const have = had[slot] ?? null;
      if (!want && !have) continue;
      if (want && have && slotDocsEqual(kind, want, have)) {
        // Same content. A `file` naming another existing, matching file is a request to move it.
        const target = want.file !== undefined && want.file !== have.file
          ? ctx.states[kind].find((file) => file.name === want.file && fileMatches(kind, file, want))
          : undefined;
        if (!target) continue;
      }
      changed = true;

      if (!want) {
        for (const file of ctx.states[kind]) setSlot(file, materialName, slot, undefined);
        continue;
      }
      checkWrittenSlot(kind, slot, want, have, known);
      const target = chooseTarget(ctx, kind, slot, want, have);
      let value = slotFromDoc(kind, want);
      if (target.duration !== want.duration) value = rescaleSlot(kind, value, want.duration, target.duration);
      for (const file of ctx.states[kind]) if (file !== target) setSlot(file, materialName, slot, undefined);
      setSlot(target, materialName, slot, value);
    }
  }
  if (!changed) return { brres: brres.slice(), warnings: [] };

  const sharing = [...models].filter(([name, materials]) => name !== resolvedModel && materials.includes(materialName)).map(([name]) => name);
  if (sharing.length > 0) {
    ctx.warnings.push(
      `Animations are stored by material name, so "${materialName}" in ${sharing.map((name) => `"${name}"`).join(', ')} ` +
      'animates the same way.',
    );
  }

  return { brres: commitFileStates(raw, states), warnings: ctx.warnings };
}

// ------------------------------------------------------------------------------------- rename

/**
 * Renames a material's animation entries in every file, or (`keepOld`) copies them under the new
 * name, for when another model still has a material with the old one. A file that already has an
 * entry under the new name keeps that one.
 */
export function renameMaterialAnimations(
  brres: Uint8Array,
  oldName: string,
  newName: string,
  options: { keepOld?: boolean } = {},
): ApplyMaterialAnimationsResult {
  if (!newName) fail('A material needs a name.');
  const raw = readBrresRaw(brres);
  const states = loadFileStates(raw);
  const warnings: string[] = [];
  let changed = false;
  for (const kind of MATERIAL_ANIM_KINDS) {
    for (const file of states[kind]) {
      const entry = entryOf(file, oldName);
      if (!entry || oldName === newName) continue;
      changed = true;
      file.dirty = true;
      if (entryOf(file, newName)) {
        warnings.push(`"${file.name}" already animates a material called "${newName}"; that ${KIND_WORDS[kind]} is kept${options.keepOld ? '' : ` and the one "${oldName}" had is dropped`}.`);
        if (!options.keepOld) file.entries = file.entries.filter((candidate) => candidate !== entry);
        continue;
      }
      if (options.keepOld) file.entries.push({ name: newName, source: null, slots: [...entry.slots], dirty: true });
      else entry.name = newName;
    }
  }
  if (!changed) return { brres: brres.slice(), warnings };
  return { brres: commitFileStates(raw, states), warnings };
}

// ------------------------------------------------------------------------------------- writing

/**
 * The `1/range` a new key table stores: what this file's tables already store for that range,
 * else what any table in the archive stores, else the true reciprocal. Converters disagree by an
 * ulp or two, and reusing theirs is what lets an edit that is undone give the same bytes back.
 */
function inverseFor(file: FileState, archive: ReadonlyMap<number, number>): InverseKeyRange {
  return (frames) => {
    const range = frames.length >= 2 ? frames[frames.length - 1] - frames[0] : 0;
    return file.raw?.inverseRanges.get(range) ?? archive.get(range) ?? inverseKeyRange(frames);
  };
}

function encodeEntry(file: FileState, entry: EntryState, archive: ReadonlyMap<number, number>): Uint8Array {
  const inverse = inverseFor(file, archive);
  if (file.kind === 'srt0') return encodeSrtEntry(entry.slots as Array<SrtSlotRaw | undefined>, inverse);
  if (file.kind === 'clr0') return encodeColorEntry(entry.slots as Array<ColorSlotRaw | undefined>);
  const index = (names: string[]) => (name: string) => {
    let at = names.indexOf(name);
    if (at < 0) at = names.push(name) - 1;
    return at;
  };
  return encodePatternEntry(entry.slots as Array<PatternSlotRaw | undefined>, index(file.texNames), index(file.palNames), inverse);
}

/** Writes every dirty file state back into `raw` and returns the archive. */
function commitFileStates(raw: BrresRaw, states: Record<MaterialAnimKind, FileState[]>): Uint8Array {
  const rewritten = new Map<BrresSubFileRaw, { data: Uint8Array; stringRefs: NonNullable<BrresSubFileRaw['stringRefs']> }>();
  const added: Array<{ kind: MaterialAnimKind; subFile: BrresSubFileRaw }> = [];
  const removed = new Set<BrresSubFileRaw>();
  const inverseRanges = new Map<number, number>();
  for (const kind of MATERIAL_ANIM_KINDS) {
    for (const file of states[kind]) {
      for (const [range, inverse] of file.raw?.inverseRanges ?? []) if (!inverseRanges.has(range)) inverseRanges.set(range, inverse);
    }
  }

  for (const kind of MATERIAL_ANIM_KINDS) {
    for (const file of states[kind]) {
      if (!file.dirty) continue;
      const live = file.entries.filter((entry) => entry.slots.some(Boolean));
      if (live.length === 0) {
        if (file.subFile) removed.add(file.subFile);
        continue;
      }
      // Encode first: a PAT0 entry may add texture names the tables then have to carry.
      const entries: AnimFileWrite['entries'] = live.map((entry) => (entry.dirty || !entry.source
        ? { name: entry.name, bytes: encodeEntry(file, entry, inverseRanges) }
        : { name: entry.name, root: entry.source.root, hull: entry.source.hull }));
      const written = writeAnimFile({
        kind,
        template: file.raw,
        name: file.name,
        duration: file.duration,
        loop: file.loop,
        texMtxMode: file.texMtxMode,
        entries,
        texNames: file.texNames,
        palNames: file.palNames,
      });
      if (file.subFile) {
        rewritten.set(file.subFile, written);
      } else {
        added.push({ kind, subFile: { name: file.name, magic: MATERIAL_ANIM_MAGICS[kind], data: written.data, sourceOffset: -1, stringRefs: written.stringRefs } });
      }
    }
  }
  // Names nothing may need any more, which `trimPool` may take back out of the pool.
  const unusedNames = new Set<string>();
  for (const subFile of removed) unusedNames.add(subFile.name);
  for (const kind of MATERIAL_ANIM_KINDS) {
    for (const file of states[kind]) {
      if (!file.dirty) continue;
      const live = new Set(file.entries.filter((entry) => entry.slots.some(Boolean)).map((entry) => entry.name));
      for (const entry of file.raw?.entries ?? []) if (!live.has(entry.name)) unusedNames.add(entry.name);
    }
  }
  const source = new DataView(raw.sourceFile.buffer, raw.sourceFile.byteOffset, raw.sourceFile.byteLength);
  const lengthSlack = source.getUint32(0x08) - raw.sourceFile.length;
  const sectionSlack = source.getUint16(0x0e) - (raw.layout.length + 1);
  // Every sub-file's word at 0x0C is its distance back to the archive start; `writeBrres` writes
  // it fresh, but a few files store something else there. Kept as stored, give or take the move.
  const backOffsetSlack = new Map<BrresSubFileRaw, number>();
  for (const subFile of raw.layout) {
    const stored = new DataView(subFile.data.buffer, subFile.data.byteOffset, subFile.data.byteLength).getInt32(0x0c);
    if (stored !== -subFile.sourceOffset) backOffsetSlack.set(subFile, stored + subFile.sourceOffset);
  }
  const trimmed = commitSubFiles(raw, rewritten, added, removed, unusedNames);
  let out = writeBrres(raw);
  // `internString` aligns an appended record to 4 within the pool; when the pool itself started
  // unaligned, taking the record out again leaves those zero bytes. Retail archives end on a
  // 32-byte boundary, so drop up to three trailing zeros when that is what restores it.
  const over = out.length % ALIGN;
  if (trimmed && over > 0 && over < 4 && out.subarray(out.length - over).every((value) => value === 0)) {
    out = out.slice(0, out.length - over);
    raw.pool.bytes = raw.pool.bytes.slice(0, raw.pool.bytes.length - over);
    new DataView(out.buffer).setUint32(0x08, out.length);
  }
  // `writeBrres` recomputes the header's length and section count, but some archives store values
  // that are off (the game ignores them). Keep them off by the same amount, so that creating a
  // file and removing it again gives the header back too.
  if (lengthSlack !== 0 || sectionSlack !== 0) {
    const header = new DataView(out.buffer, out.byteOffset, out.byteLength);
    header.setUint32(0x08, (out.length + lengthSlack) >>> 0);
    header.setUint16(0x0e, Math.max(0, raw.layout.length + 1 + sectionSlack) & 0xffff);
  }
  restoreDictionaries(raw, out);
  restoreBackOffsets(raw, out, backOffsetSlack);
  return out;
}

const ALIGN = 0x20;

function zeros(length: number): Uint8Array {
  return new Uint8Array(length);
}

/** Pads `data` to the smallest length >= its own that is congruent to `residue` modulo 32. */
function padToResidue(data: Uint8Array, residue: number): Uint8Array {
  const extra = (((residue - data.length) % ALIGN) + ALIGN) % ALIGN;
  if (extra === 0) return data;
  const out = new Uint8Array(data.length + extra);
  out.set(data, 0);
  return out;
}

function rootSectionSize(groups: readonly BrresGroupRaw[]): number {
  return 0x08 + resDicSize(groups.length) + groups.reduce((sum, group) => sum + resDicSize(group.entries.length), 0);
}

/**
 * Puts rewritten, added and removed sub-files into the container while keeping every other
 * sub-file at its offset modulo 32 (a TEX0's image data and an MDL0's display lists must stay
 * 32-byte aligned, and in a few archives a texture follows the animations). Sub-files laid out
 * ahead of the last change move relative to the string pool, so they declare their names.
 */
export function commitSubFiles(
  raw: BrresRaw,
  rewritten: ReadonlyMap<BrresSubFileRaw, { data: Uint8Array; stringRefs: NonNullable<BrresSubFileRaw['stringRefs']> }>,
  added: ReadonlyArray<{ kind: MaterialAnimKind; subFile: BrresSubFileRaw }>,
  removed: ReadonlySet<BrresSubFileRaw>,
  unusedNames: Set<string>,
): boolean {
  const endResidue = new Map<BrresSubFileRaw, number>();
  for (const subFile of raw.layout) endResidue.set(subFile, (subFile.sourceOffset + subFile.data.length) % ALIGN);
  const oldRootSize = rootSectionSize(raw.groups);
  const changePoints = new Set<BrresSubFileRaw | 'end'>();

  for (const [subFile, written] of rewritten) {
    const data = padToResidue(written.data, subFile.data.length % ALIGN);
    if (data.length !== subFile.data.length) changePoints.add(subFile);
    subFile.data = data;
    subFile.stringRefs = written.stringRefs;
  }

  for (const subFile of removed) {
    const index = raw.layout.indexOf(subFile);
    if (index < 0) continue;
    const pad = raw.padBefore.get(subFile) ?? zeros(0);
    const next = raw.layout[index + 1];
    if (next) {
      // What the next sub-file loses in front of it, modulo 32, it gets back as padding.
      const keep = (pad.length + subFile.data.length) % ALIGN;
      const nextPad = raw.padBefore.get(next) ?? zeros(0);
      const merged = new Uint8Array(keep + nextPad.length);
      merged.set(nextPad, keep);
      raw.padBefore.set(next, merged);
      changePoints.add(next);
    } else {
      changePoints.add('end');
    }
    changePoints.delete(subFile);
    raw.padBefore.delete(subFile);
    raw.layout.splice(index, 1);
    for (const group of raw.groups) group.entries = group.entries.filter((entry) => entry !== subFile);
  }
  for (const group of raw.groups) {
    if (group.entries.length === 0 && Object.values(MATERIAL_ANIM_GROUPS).includes(group.name)) unusedNames.add(group.name);
  }
  raw.groups = raw.groups.filter((group) => group.entries.length > 0 || !Object.values(MATERIAL_ANIM_GROUPS).includes(group.name));

  for (const { kind, subFile } of added) {
    const magic = MATERIAL_ANIM_MAGICS[kind];
    let anchor = -1;
    raw.layout.forEach((candidate, i) => { if (candidate.magic === magic) anchor = i; });
    if (anchor < 0) {
      // No file of this kind yet: right after the models and textures, ahead of the animations.
      const first = raw.layout.findIndex((candidate) => !['MDL0', 'TEX0', 'PLT0'].includes(candidate.magic));
      anchor = (first < 0 ? raw.layout.length : first) - 1;
    }
    const previous = raw.layout[anchor];
    const residue = previous ? endResidue.get(previous) ?? 0 : 0;
    raw.padBefore.set(subFile, zeros((ALIGN - residue) % ALIGN));
    subFile.data = padToResidue(subFile.data, residue);
    endResidue.set(subFile, residue);
    raw.layout.splice(anchor + 1, 0, subFile);
    changePoints.add(subFile);

    let group = raw.groups.find((candidate) => candidate.name === MATERIAL_ANIM_GROUPS[kind]);
    if (!group) {
      group = { name: MATERIAL_ANIM_GROUPS[kind], entries: [] };
      let at = raw.groups.length;
      raw.groups.forEach((candidate, i) => { if (candidate.name.startsWith('Anm')) at = i + 1; });
      raw.groups.splice(at, 0, group);
    }
    group.entries.push(subFile);
  }

  // The root section grows by a dictionary entry per added file (and a dictionary per added
  // group). Take that out of the first sub-file's padding so nothing shifts off its alignment.
  const rootDelta = rootSectionSize(raw.groups) - oldRootSize;
  const first = raw.layout[0];
  if (rootDelta !== 0 && first) {
    const pad = raw.padBefore.get(first) ?? zeros(0);
    // The shortest padding of the right class, so that adding a file and removing it again gives
    // the padding (and the archive) back exactly.
    const length = (((pad.length - rootDelta) % ALIGN) + ALIGN) % ALIGN;
    const next = new Uint8Array(length);
    next.set(pad.subarray(0, Math.min(length, pad.length)), 0);
    raw.padBefore.set(first, next);
    if (length !== pad.length - rootDelta) changePoints.add(first);
  }

  let last = -1;
  for (const point of changePoints) last = Math.max(last, point === 'end' ? raw.layout.length : raw.layout.indexOf(point));
  for (let i = 0; i < last; i++) {
    const subFile = raw.layout[i];
    if (subFile.stringRefs) continue;
    const refs = deriveStringRefs(raw, subFile);
    if (!refs) {
      fail(
        `This archive stores a ${subFile.magic} file ("${subFile.name}") ahead of its animations whose names this editor ` +
        'cannot re-derive, so its animations cannot be resized here.',
      );
    }
    subFile.stringRefs = refs;
  }

  pinSourceNames(raw, rewritten);
  for (const group of raw.groups) {
    internString(raw.pool, group.name);
    for (const entry of group.entries) internString(raw.pool, entry.name);
  }
  for (const subFile of raw.layout) for (const ref of subFile.stringRefs ?? []) internString(raw.pool, ref.value);
  return trimPool(raw, unusedNames);
}

/** Puts back the 0x0C words that were not the true distance (see `commitFileStates`), by the same amount off. */
function restoreBackOffsets(raw: BrresRaw, out: Uint8Array, slack: ReadonlyMap<BrresSubFileRaw, number>): void {
  if (slack.size === 0) return;
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const root = readResDic(out, view.getUint16(0x0c) + 0x08);
  for (const group of raw.groups) {
    const placed = readResDic(out, root?.entries.find((entry) => entry.name === group.name)?.dataOffset ?? 0)?.entries ?? [];
    group.entries.forEach((subFile, i) => {
      const extra = slack.get(subFile);
      const at = placed[i]?.dataOffset;
      if (extra !== undefined && at !== undefined) view.setInt32(at + 0x0c, -at + extra);
    });
  }
}

/**
 * Two things `writeResDic` re-derives that some archives store differently, carried over so the
 * root and group dictionaries come out as they went in. A root node's name pointer is zero when
 * written but some tools aim it into the pool (at nothing in particular; nothing reads it): it is
 * carried over, aimed at the same place relative to the pool. And a dictionary whose names are the
 * same, in the same order, keeps its search-tree words; a group that holds two files of the same
 * name has a tree the rebuilder does not reproduce.
 */
function restoreDictionaries(raw: BrresRaw, out: Uint8Array): void {
  const source = raw.sourceFile;
  const before = new DataView(source.buffer, source.byteOffset, source.byteLength);
  const after = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const poolAfter = out.length - raw.pool.bytes.length;
  const carry = (fromTable: number, toTable: number) => {
    const value = before.getInt32(fromTable + 0x08 + 0x08);
    if (value !== 0) {
      const poolRelative = fromTable + value - raw.poolSourceOffset;
      after.setInt32(toTable + 0x08 + 0x08, poolAfter + poolRelative - toTable);
    }
    const from = readResDic(source, fromTable);
    const to = readResDic(out, toTable);
    if (!from || !to) return;
    if (from.entries.length === to.entries.length && from.entries.every((entry, i) => entry.name === to.entries[i].name)) {
      for (let i = 0; i <= from.entries.length; i++) out.set(source.subarray(fromTable + 0x08 + i * 0x10, fromTable + 0x08 + i * 0x10 + 0x08), toTable + 0x08 + i * 0x10);
      return;
    }
    // Otherwise only the duplicate marker: tools disagree on the id of a repeated name (0xFFFF or
    // 0xFFF8), and the rebuilt tree always says 0xFFFF.
    const marks = new Map<string, number[]>();
    for (const entry of from.entries) if (entry.id >= 0xfff8) marks.set(entry.name, [...(marks.get(entry.name) ?? []), entry.id]);
    const seen = new Map<string, number>();
    to.entries.forEach((entry, i) => {
      if (entry.id !== 0xffff) return;
      const nth = seen.get(entry.name) ?? 0;
      seen.set(entry.name, nth + 1);
      const id = marks.get(entry.name)?.[nth];
      if (id !== undefined) after.setUint16(toTable + 0x08 + (i + 1) * 0x10, id);
    });
  };
  const rootBefore = before.getUint16(0x0c) + 0x08;
  const rootAfter = after.getUint16(0x0c) + 0x08;
  carry(rootBefore, rootAfter);
  const groupsAfter = new Map((readResDic(out, rootAfter)?.entries ?? []).map((entry) => [entry.name, entry.dataOffset]));
  for (const group of readResDic(source, rootBefore)?.entries ?? []) {
    const table = groupsAfter.get(group.name);
    if (table !== undefined) carry(group.dataOffset, table);
  }
}

/**
 * Points the pool's name index at the records the source archive's pointers actually use, for
 * names the index does not have. A few archives keep pool records the pool reader cannot index
 * (no length word, odd alignment); a re-declared name would otherwise be appended a second time
 * and every pointer to it would move, so an edit that is undone would not give the bytes back.
 */
function pinSourceNames(raw: BrresRaw, rewritten: ReadonlyMap<BrresSubFileRaw, unknown>): void {
  const source = raw.sourceFile;
  const pool = raw.pool;
  const pin = (name: string, absolute: number) => {
    const offset = absolute - raw.poolSourceOffset;
    if (pool.offsets.has(name) || offset < 0 || offset >= pool.bytes.length) return;
    if (readCString(pool.bytes, offset) === name) pool.offsets.set(name, offset);
  };
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  const root = readResDic(source, view.getUint16(0x0c) + 0x08);
  for (const group of root?.entries ?? []) {
    // A group name is only ever used by the root dictionary, so its record can be pinned even
    // when the pool holds the name twice.
    if (readCString(pool.bytes, group.nameOffset - raw.poolSourceOffset) === group.name) pool.offsets.delete(group.name);
    pin(group.name, group.nameOffset);
    for (const entry of readResDic(source, group.dataOffset)?.entries ?? []) pin(entry.name, entry.nameOffset);
  }
  for (const subFile of raw.layout) {
    if (subFile.sourceOffset < 0 || rewritten.has(subFile) || !subFile.stringRefs) continue;
    for (const ref of subFile.stringRefs) {
      const field = subFile.sourceOffset + ref.offset;
      if (field + 4 > source.length) continue;
      pin(ref.value, subFile.sourceOffset + (ref.base ?? 0) + view.getInt32(field));
    }
  }
}

/**
 * Drops string-pool records at the very end of the pool that only a removed file, group or entry
 * used: the names an earlier edit appended when it created them. Without this, creating a file
 * and removing it again would leave its name (and the group's) behind. A record is only dropped
 * when it is the last one, is one of `candidates`, and nothing left in the archive names it;
 * an untouched sub-file is asked for its names, and one that cannot say stops the trim.
 */
function trimPool(raw: BrresRaw, candidates: ReadonlySet<string>): boolean {
  if (candidates.size === 0) return false;
  let trimmed = false;
  let used: { names: Set<string>; opaque: BrresSubFileRaw[] } | null = null;
  const usedNames = () => {
    const names = new Set<string>();
    const opaque: BrresSubFileRaw[] = [];
    for (const group of raw.groups) {
      names.add(group.name);
      for (const entry of group.entries) names.add(entry.name);
    }
    for (const subFile of raw.layout) {
      const refs = subFile.stringRefs ?? deriveStringRefs(raw, subFile);
      if (refs) for (const ref of refs) names.add(ref.value);
      else opaque.push(subFile);
    }
    return { names, opaque };
  };
  /**
   * Whether a sub-file whose names cannot be listed might still point at `target` (an offset in
   * the source archive): any word that, read as an offset from somewhere inside the file, lands
   * there. Conservative; a false alarm only keeps a record.
   */
  const mightPointAt = (subFile: BrresSubFileRaw, target: number) => {
    if (subFile.sourceOffset < 0) return true;
    const view = new DataView(subFile.data.buffer, subFile.data.byteOffset, subFile.data.byteLength);
    for (let at = 0; at + 4 <= subFile.data.length; at += 4) {
      const base = target - view.getInt32(at);
      if (base >= subFile.sourceOffset && base < subFile.sourceOffset + subFile.data.length) return true;
    }
    return false;
  };
  const pool = raw.pool;
  for (;;) {
    let lastName: string | null = null;
    let lastOffset = -1;
    for (const [name, offset] of pool.offsets) {
      if (offset > lastOffset) {
        lastOffset = offset;
        lastName = name;
      }
    }
    if (lastName === null || !candidates.has(lastName)) return trimmed;
    const length = new TextEncoder().encode(lastName).length;
    const recordEnd = lastOffset + Math.ceil((length + 1) / 4) * 4;
    if (recordEnd !== pool.bytes.length) return trimmed; // Not the tail record (trailing padding, or another record after it).
    // An animation group's name is only ever named by the root dictionary.
    const groupName = Object.values(MATERIAL_ANIM_GROUPS).includes(lastName);
    if (groupName) {
      if (raw.groups.some((group) => group.name === lastName)) return trimmed;
    } else {
      used ??= usedNames();
      const target = raw.poolSourceOffset + lastOffset;
      if (used.names.has(lastName) || used.opaque.some((subFile) => mightPointAt(subFile, target))) return trimmed;
    }
    pool.bytes = pool.bytes.slice(0, lastOffset - 4);
    pool.offsets.delete(lastName);
    trimmed = true;
  }
}

// ------------------------------------------------------------------------------------ textures

/** Names of the materials whose flipbooks show `texture`, for `removeTexture`'s refusal. */
export function listFlipbookUsers(raw: BrresRaw, texture: string): string[] {
  const users: string[] = [];
  for (const file of loadFileStates(raw).pat0) {
    for (const entry of file.entries) {
      const uses = entry.slots.some((slot) => (slot as PatternSlotRaw | undefined)?.keys.some((key) => key.texture === texture || key.palette === texture));
      if (uses && !users.includes(entry.name)) users.push(entry.name);
    }
  }
  return users;
}

/**
 * Re-labels a texture in every PAT0 name table, for `renameTexture`. The tables only hold pool
 * pointers, so the bytes stay where they are and only the declared names change.
 */
export function renameFlipbookTexture(raw: BrresRaw, oldName: string, newName: string): void {
  for (const subFile of raw.groups.find((group) => group.name === MATERIAL_ANIM_GROUPS.pat0)?.entries ?? []) {
    const refs = subFile.stringRefs ?? collectAnimationStringRefs(raw, subFile);
    if (!refs) continue;
    const table = readAnimFileSafe(raw, subFile);
    if (!table || (!table.texNames.includes(oldName) && !table.palNames.includes(oldName))) continue;
    // Only the table entries name textures; an entry or file that happens to share the name keeps it.
    const view = new DataView(subFile.data.buffer, subFile.data.byteOffset, subFile.data.byteLength);
    const version = view.getUint32(0x08);
    const tables = [view.getUint32(0x14), view.getUint32(0x18)];
    const counts = version >= 4 ? [view.getUint16(0x34), view.getUint16(0x36)] : [view.getUint16(0x30), view.getUint16(0x32)];
    const inTable = (offset: number) => tables.some((start, t) => offset >= start && offset < start + counts[t] * 4 && ((offset - start) & 3) === 0);
    subFile.stringRefs = refs.map((ref) => (ref.value === oldName && inTable(ref.offset) ? { ...ref, value: newName } : ref));
  }
}

function readAnimFileSafe(raw: BrresRaw, subFile: BrresSubFileRaw): AnimFileRaw | null {
  try {
    return readAnimFile(raw, subFile, 'pat0');
  } catch {
    return null;
  }
}
