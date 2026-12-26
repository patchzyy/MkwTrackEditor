#!/usr/bin/env node
/**
 * Material animations (SRT0 / PAT0 / CLR0) over a corpus of real tracks.
 *
 * For every archive in every track (and every object archive in the bundled Common.szs):
 *
 *  1. No-op: `decodeMaterialAnimations` then `applyMaterialAnimations` for every material of every
 *     model must give the archive back byte for byte.
 *  2. Edit: for every animated material, one change per animated slot (a key nudged, a frame
 *     swapped, a colour inverted), applied together. The result must re-parse with the vendored
 *     noclip reader (the viewport's), decode to exactly the edited doc, leave every other
 *     material's animations exactly as they were, keep every MDL0 / TEX0 / PLT0 the same size
 *     and at its offset modulo 32, and sample to the edited values in noclip.
 *  3. Remove: the same material with every animation dropped; files left empty must disappear.
 *  4. Create (course models only): a brand-new 123-frame texture scroll on an unanimated
 *     material, which has to land in a new file.
 *
 * Usage:
 *   node scripts/material-animation-coverage.mjs                 # the RetroRewind6 track folder
 *   node scripts/material-animation-coverage.mjs --limit 20      # the first 20 tracks
 *   node scripts/material-animation-coverage.mjs --dir <folder>  # another folder of .szs
 *   node scripts/material-animation-coverage.mjs --verbose       # print every failure
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_DIR = 'C:/Users/patchzy/AppData/Roaming/CT-MKWII/Dolphin/User/Load/Riivolution/WheelWizard/RetroRewind6/Tracks';
const COMMON_ARCHIVE = join(ROOT, 'public/data/MarioKartWii/Race/Common.szs');

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const dir = option('--dir') ?? DEFAULT_DIR;
const limit = Number(option('--limit') ?? Infinity);
const verbose = args.includes('--verbose');

const server = await createServer({
  root: ROOT,
  configFile: join(ROOT, 'vite.config.ts'),
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
  logLevel: 'error',
});
const load = (path) => server.ssrLoadModule(path);
const yaz0 = await load('/src/lib/yaz0.ts');
const u8 = await load('/src/lib/u8.ts');
const raw = await load('/src/lib/brres/brresRaw.ts');
const lib = await load('/src/lib/gxMaterial/index.ts');
const BRRES = await load('/vendor/noclip.website/src/rres/brres.ts');
const ArrayBufferSlice = (await load('/vendor/noclip.website/src/ArrayBufferSlice.ts')).default;

const counts = { archives: 0, materials: 0, noop: 0, noopFail: 0, edits: 0, editFail: 0, slots: 0, undoExact: 0, removes: 0, removeFail: 0, creates: 0, createFail: 0, objectCreates: 0, objectCreateFail: 0, skipped: 0 };
const undoMisses = [];
const scrollDoc = (duration) => ({
  duration, loop: true, texMatrixMode: 'maya',
  scaleS: { kind: 'constant', value: 1 }, scaleT: { kind: 'constant', value: 1 }, rotation: { kind: 'constant', value: 0 },
  translateS: { kind: 'keys', keys: [{ frame: 0, value: 0, tangent: Math.fround(1 / duration) }, { frame: duration, value: 1, tangent: Math.fround(1 / duration) }] },
  translateT: { kind: 'constant', value: 0 },
});
const failures = [];
const fail = (where, message) => {
  failures.push(`${where}: ${message}`);
  if (verbose) console.log(`FAIL ${where}: ${message}`);
};

const sources = [];
if (existsSync(COMMON_ARCHIVE)) sources.push({ label: 'Common.szs', path: COMMON_ARCHIVE });
if (existsSync(dir)) {
  for (const name of readdirSync(dir).filter((name) => name.toLowerCase().endsWith('.szs')).sort().slice(0, limit)) {
    sources.push({ label: name, path: join(dir, name) });
  }
}

const sameBytes = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
const toSlice = (bytes) => {
  const copy = bytes.slice();
  return new ArrayBufferSlice(copy.buffer, copy.byteOffset, copy.byteLength);
};
/** JSON with sorted keys, so two docs built in a different field order compare equal. */
const json = (value) => JSON.stringify(value, (_key, item) => (item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]]))
  : item));
/** A doc without the `file` hints, for comparing content. */
const content = (doc) => json({
  texSrt: doc.texSrt.map((slot) => slot && { ...slot, file: undefined }),
  pattern: doc.pattern.map((slot) => slot && { ...slot, file: undefined }),
  color: doc.color.map((slot) => slot && { ...slot, file: undefined }),
});

function nudgeTrack(track) {
  if (track.kind === 'constant') return { kind: 'constant', value: Math.fround(track.value + 0.25) };
  return { kind: 'keys', keys: track.keys.map((key, i) => (i === 0 ? { ...key, value: Math.fround(key.value + 0.25) } : key)) };
}

/** One visible change per animated slot. */
function editDoc(doc, textures) {
  const next = structuredClone(doc);
  next.texSrt = next.texSrt.map((slot) => slot && { ...slot, translateS: nudgeTrack(slot.translateS) });
  next.pattern = next.pattern.map((slot) => {
    if (!slot) return slot;
    const other = textures.find((name) => name !== slot.keys[0].texture) ?? slot.keys[0].texture;
    return { ...slot, keys: slot.keys.map((key, i) => (i === 0 && key.texture ? { ...key, texture: other } : key)) };
  });
  next.color = next.color.map((slot) => slot && { ...slot, frames: slot.frames.map((value, i) => (i === 0 ? (~value >>> 0) : value)) });
  return next;
}

function sampleHermite(keys, frame) {
  if (keys.length === 1 || frame <= keys[0].frame) return keys[0].value;
  for (let i = 1; i < keys.length; i++) {
    const k0 = keys[i - 1];
    const k1 = keys[i];
    if (frame > k1.frame) continue;
    const length = k1.frame - k0.frame;
    if (length <= 0) return k1.value;
    const t = (frame - k0.frame) / length;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * k0.value + (t3 - 2 * t2 + t) * k0.tangent * length + (-2 * t3 + 3 * t2) * k1.value + (t3 - t2) * k1.tangent * length;
  }
  return keys[keys.length - 1].value;
}

/** Checks that noclip, reading the result, sees `doc` for `material` (the file each slot came from). */
function checkNoclip(where, bytes, material, doc) {
  let parsed;
  try {
    parsed = BRRES.parseMaterialAnimations(toSlice(bytes));
  } catch (error) {
    fail(where, `noclip cannot parse the animations: ${error}`);
    return false;
  }
  let ok = true;
  doc.texSrt.forEach((slot, i) => {
    if (!slot) return;
    const file = [...parsed.srt0].reverse().find((candidate) => candidate.matAnimations.some((m) => m.materialName === material && m.texAnimations[i]));
    const tex = file?.matAnimations.find((m) => m.materialName === material)?.texAnimations[i];
    if (!tex) { fail(where, `noclip has no SRT0 for matrix ${i}`); ok = false; return; }
    if (file.duration !== slot.duration) { fail(where, `noclip SRT0 length ${file.duration} != ${slot.duration}`); ok = false; }
    const track = tex.translationS;
    const expected = slot.translateS.kind === 'constant' ? slot.translateS.value : sampleHermite(slot.translateS.keys, slot.duration / 3);
    const got = track === null ? 0 : track.type === 0 ? track.frames[0] : sampleHermite(track.frames, slot.duration / 3);
    if (Math.abs(expected - got) > 1e-4) { fail(where, `noclip samples offset U ${got}, expected ${expected}`); ok = false; }
  });
  doc.pattern.forEach((slot, i) => {
    if (!slot) return;
    const file = [...parsed.pat0].reverse().find((candidate) => candidate.matAnimations.some((m) => m.materialName === material && m.texAnimations[i]));
    const tex = file?.matAnimations.find((m) => m.materialName === material)?.texAnimations[i];
    if (!tex) return; // noclip skips palette-animating PAT0s entirely.
    const names = tex.animationTrack.map((key) => file.texNames[key.texIndex]);
    const wanted = slot.keys.map((key) => key.texture);
    if (json(names) !== json(wanted)) { fail(where, `noclip PAT0 frames ${json(names)} != ${json(wanted)}`); ok = false; }
  });
  doc.color.forEach((slot, i) => {
    if (!slot) return;
    const file = [...parsed.clr0].reverse().find((candidate) => candidate.matAnimations.some((m) => m.materialName === material && m.clrAnimations[i]));
    const color = file?.matAnimations.find((m) => m.materialName === material)?.clrAnimations[i];
    if (!color) { fail(where, `noclip has no CLR0 for colour ${i}`); ok = false; return; }
    if ((color.frames[0] >>> 0) !== (slot.frames[0] >>> 0) || (color.mask >>> 0) !== slot.mask) { fail(where, 'noclip CLR0 first frame / mask differs'); ok = false; }
  });
  return ok;
}

/** MDL0 / TEX0 / PLT0 must come through untouched and keep their alignment class. */
function checkContainer(where, before, after) {
  const a = raw.readBrresRaw(before);
  const b = raw.readBrresRaw(after);
  let ok = true;
  for (const subFile of a.layout) {
    if (!['MDL0', 'TEX0', 'PLT0', 'CHR0', 'SHP0', 'SCN0', 'VIS0'].includes(subFile.magic)) continue;
    const match = b.layout.find((candidate) => candidate.magic === subFile.magic && candidate.name === subFile.name);
    if (!match) { fail(where, `${subFile.magic} "${subFile.name}" disappeared`); ok = false; continue; }
    // Name pointers legitimately change when the pool moves, so the content is compared through
    // noclip (`checkFullParse`); here only size and alignment.
    if (subFile.sourceOffset % 32 !== match.sourceOffset % 32) { fail(where, `${subFile.magic} "${subFile.name}" lost its 32-byte alignment`); ok = false; }
    if (subFile.data.length !== match.data.length) { fail(where, `${subFile.magic} "${subFile.name}" changed size`); ok = false; }
  }
  return ok;
}

function checkFullParse(where, bytes, before) {
  let reference;
  try {
    reference = BRRES.parse(toSlice(before));
  } catch {
    return true; // noclip cannot read the original either; nothing to compare against.
  }
  try {
    const parsed = BRRES.parse(toSlice(bytes));
    const names = (rres) => json({
      mdl0: rres.mdl0.map((m) => [m.name, m.materials.map((mat) => mat.name), m.shapes.length]),
      tex0: rres.tex0.map((t) => [t.name, t.width, t.height, t.format]),
      chr0: rres.chr0.map((c) => [c.name, c.duration, c.nodeAnimations.map((n) => n.nodeName)]),
    });
    if (names(parsed) !== names(reference)) { fail(where, 'models / textures / CHR0 read back differently'); return false; }
  } catch (error) {
    fail(where, `noclip cannot parse the archive: ${error}`);
    return false;
  }
  return true;
}

for (const source of sources) {
  let entries;
  try {
    const bytes = new Uint8Array(readFileSync(source.path));
    entries = u8.parseU8(yaz0.isYaz0(bytes) ? yaz0.decodeYaz0(bytes) : bytes);
  } catch {
    counts.skipped++;
    continue;
  }
  for (const entry of entries) {
    if (entry.type !== 'file' || !entry.path.toLowerCase().endsWith('.brres') || !entry.data) continue;
    const archivePath = `./${entry.path.split('/').pop()}`;
    const label = `${source.label}:${archivePath.slice(2)}`;
    const brres = entry.data;
    let listing;
    try {
      listing = lib.listArchiveMaterials(archivePath, brres);
    } catch {
      counts.skipped++;
      continue;
    }
    counts.archives++;
    const textures = listing.textures.map((texture) => texture.name);
    const materials = listing.models.flatMap((model) => model.materials.map((material) => ({ model: model.modelName, material })));
    const docs = new Map();
    let fullParseDone = false;

    for (const { model, material } of materials) {
      counts.materials++;
      const where = `${label} ${model}/${material.materialName}`;
      let doc;
      try {
        doc = lib.decodeMaterialAnimations(brres, model, material.materialName);
        docs.set(material.materialName, doc);
        const result = lib.applyMaterialAnimations(brres, model, material.materialName, doc, { archivePath });
        if (sameBytes(result.brres, brres)) counts.noop++;
        else { counts.noopFail++; fail(where, 'no-op apply changed the archive'); }
      } catch (error) {
        counts.noopFail++;
        fail(where, `no-op: ${error?.message ?? error}`);
        continue;
      }
    }

    // Edits and removals, one material at a time, for every animated material.
    const animated = materials.filter(({ material }) => {
      const doc = docs.get(material.materialName);
      return doc && [...doc.texSrt, ...doc.pattern, ...doc.color].some(Boolean);
    });
    const seen = new Set();
    for (const { model, material } of animated) {
      if (seen.has(material.materialName)) continue;
      seen.add(material.materialName);
      const name = material.materialName;
      const where = `${label} ${model}/${name}`;
      const doc = docs.get(name);
      const edited = editDoc(doc, textures);
      counts.edits++;
      counts.slots += [...doc.texSrt, ...doc.pattern, ...doc.color].filter(Boolean).length;
      try {
        const result = lib.applyMaterialAnimations(brres, model, name, edited, { archivePath });
        let ok = true;
        const back = lib.decodeMaterialAnimations(result.brres, model, name);
        if (content(back) !== content(edited)) { fail(where, 'edit did not read back'); ok = false; }
        for (const [other, otherDoc] of docs) {
          if (other === name) continue;
          if (content(lib.decodeMaterialAnimations(result.brres, model, other)) !== content(otherDoc)) { fail(where, `editing changed "${other}"`); ok = false; break; }
        }
        ok = checkNoclip(where, result.brres, name, edited) && ok;
        ok = checkContainer(where, brres, result.brres) && ok;
        if (!fullParseDone) { ok = checkFullParse(where, result.brres, brres) && ok; fullParseDone = true; }
        // Writing the edit back again changes nothing.
        const again = lib.applyMaterialAnimations(result.brres, model, name, back, { archivePath });
        if (!sameBytes(again.brres, result.brres)) { fail(where, 're-applying the edited doc changed the archive'); ok = false; }
        // Undo: writing the original doc back. Byte-identical is the goal, not a guarantee: an
        // entry this edit re-encoded comes back in the Nintendo converter's flag style.
        const undone = lib.applyMaterialAnimations(result.brres, model, name, doc, { archivePath });
        if (sameBytes(undone.brres, brres)) counts.undoExact++;
        else {
          undoMisses.push(where);
          if (content(lib.decodeMaterialAnimations(undone.brres, model, name)) !== content(doc)) { fail(where, 'undo did not restore the doc'); ok = false; }
        }
        if (!ok) counts.editFail++;
      } catch (error) {
        counts.editFail++;
        fail(where, `edit: ${error?.message ?? error}`);
      }

      counts.removes++;
      try {
        const empty = lib.createEmptyMaterialAnimDoc();
        const result = lib.applyMaterialAnimations(brres, model, name, empty, { archivePath });
        let ok = content(lib.decodeMaterialAnimations(result.brres, model, name)) === content(empty);
        if (!ok) fail(where, 'removal left animations behind');
        const before = lib.describeAnimationTimebase(brres, archivePath).files;
        const after = lib.describeAnimationTimebase(result.brres, archivePath).files;
        // Files are compared as a multiset: a few tracks have two SRT0s of the same name.
        const key = (file) => `${file.kind}|${file.name}`;
        const expected = new Map();
        for (const file of before) {
          const keep = !file.materials.includes(name) || file.materials.some((m) => m !== name);
          if (keep) expected.set(key(file), (expected.get(key(file)) ?? 0) + 1);
        }
        const got = new Map();
        for (const file of after) got.set(key(file), (got.get(key(file)) ?? 0) + 1);
        for (const k of new Set([...expected.keys(), ...got.keys()])) {
          if ((expected.get(k) ?? 0) !== (got.get(k) ?? 0)) { fail(where, `expected ${expected.get(k) ?? 0} file(s) ${k} after removal, found ${got.get(k) ?? 0}`); ok = false; }
        }
        ok = checkContainer(where, brres, result.brres) && ok;
        try { BRRES.parseMaterialAnimations(toSlice(result.brres)); } catch (error) { fail(where, `noclip cannot parse after removal: ${error}`); ok = false; }
        if (!ok) counts.removeFail++;
      } catch (error) {
        counts.removeFail++;
        fail(where, `remove: ${error?.message ?? error}`);
      }
    }

    // An object archive with no SRT0 at all: a scroll makes the model-named file, with a warning,
    // and taking it out again restores the archive exactly.
    if (archivePath !== './course_model.brres' && materials.length > 0 && !lib.describeAnimationTimebase(brres, archivePath).files.some((file) => file.kind === 'srt0')) {
      const { model, material } = materials[0];
      const where = `${label} object create ${model}/${material.materialName}`;
      counts.objectCreates++;
      try {
        const doc = structuredClone(docs.get(material.materialName));
        doc.texSrt[0] = scrollDoc(60);
        const result = lib.applyMaterialAnimations(brres, model, material.materialName, doc, { archivePath });
        let ok = result.warnings.length > 0 && content(lib.decodeMaterialAnimations(result.brres, model, material.materialName)) === content(doc);
        if (!ok) fail(where, 'new object scroll did not read back with a warning');
        ok = checkContainer(where, brres, result.brres) && ok;
        const removed = lib.applyMaterialAnimations(result.brres, model, material.materialName, docs.get(material.materialName), { archivePath });
        if (!sameBytes(removed.brres, brres)) { fail(where, `create then remove is not byte-identical (${brres.length} -> ${removed.brres.length})`); ok = false; }
        if (!ok) counts.objectCreateFail++;
      } catch (error) {
        counts.objectCreateFail++;
        fail(where, `object create: ${error?.message ?? error}`);
      }
    }

    // A new scroll on a course model lands in a new file.
    if (archivePath === './course_model.brres') {
      const target = materials.find(({ material }) => {
        const doc = docs.get(material.materialName);
        return doc && !doc.texSrt.some(Boolean);
      });
      if (target) {
        counts.creates++;
        const where = `${label} create ${target.model}/${target.material.materialName}`;
        try {
          const doc = structuredClone(docs.get(target.material.materialName));
          doc.texSrt[0] = scrollDoc(123);
          const result = lib.applyMaterialAnimations(brres, target.model, target.material.materialName, doc, { archivePath });
          const back = lib.decodeMaterialAnimations(result.brres, target.model, target.material.materialName);
          let ok = content(back) === content(doc);
          if (!ok) fail(where, 'new scroll did not read back');
          const files = lib.describeAnimationTimebase(result.brres, archivePath).files;
          if (!files.some((file) => file.kind === 'srt0' && file.duration === 123 && file.name === back.texSrt[0]?.file)) { fail(where, 'no 123-frame SRT0'); ok = false; }
          ok = checkNoclip(where, result.brres, target.material.materialName, doc) && ok;
          ok = checkContainer(where, brres, result.brres) && ok;
          // Taking it out again gives the original archive back, byte for byte.
          const removed = lib.applyMaterialAnimations(result.brres, target.model, target.material.materialName, docs.get(target.material.materialName), { archivePath });
          if (!sameBytes(removed.brres, brres)) { fail(where, `create then remove is not byte-identical (${brres.length} -> ${removed.brres.length})`); ok = false; }
          if (!ok) counts.createFail++;
        } catch (error) {
          counts.createFail++;
          fail(where, `create: ${error?.message ?? error}`);
        }
      }
    }
  }
}

console.log(`tracks/sources: ${sources.length}, archives: ${counts.archives}, skipped: ${counts.skipped}`);
console.log(`no-op round trip: ${counts.noop}/${counts.materials} materials byte-identical (${counts.noopFail} failed)`);
console.log(`edits: ${counts.edits - counts.editFail}/${counts.edits} animated materials (${counts.slots} slots) edited cleanly`);
console.log(`removals: ${counts.removes - counts.removeFail}/${counts.removes}`);
console.log(`edit then undo byte-identical: ${counts.undoExact}/${counts.edits}${undoMisses.length ? ` (semantically restored: ${undoMisses.slice(0, 5).join('; ')}${undoMisses.length > 5 ? ', ...' : ''})` : ''}`);
console.log(`new files on course models, then removed: ${counts.creates - counts.createFail}/${counts.creates}`);
console.log(`new files in object archives without one, then removed: ${counts.objectCreates - counts.objectCreateFail}/${counts.objectCreates}`);
const total = counts.noopFail + counts.editFail + counts.removeFail + counts.createFail + counts.objectCreateFail;
if (!verbose && failures.length > 0) {
  console.log('\nFirst failures:');
  for (const line of failures.slice(0, 25)) console.log(`  ${line}`);
}
console.log(total === 0 ? '\nOK: 0 failures' : `\n${total} failures`);
await server.close();
process.exit(total === 0 ? 0 : 1);
