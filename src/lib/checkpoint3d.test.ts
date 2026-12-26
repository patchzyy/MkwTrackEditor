import { describe, expect, it } from 'vitest';
import {
  appendKmpCheckpoint,
  appendKmpGobj,
  deleteKmpEntity,
  forkKmpPathPoint,
  insertKmpPathPoint,
  mergeKmpPathGroupWithNext,
  moveKmpEntity,
  parseKmp,
  patchKmpCheckpointEndpoint,
  patchKmpCheckpointField,
  patchKmpCheckpointGate,
  patchKmpCheckpointMusic,
  patchKmpEntityPosition,
  readKmpCheckpointLayout,
  kmpGravityFieldUpAt,
  readKmpFile,
  setKmpCheckpoints3D,
  splitKmpPathGroup,
  writeKmpFile,
  type KmpDocument,
  type KmpEntity,
} from './kmp';
import { checkpointInsertLinks, checkpointLinkLosesDrivers, linkedCheckpoint, orientedCheckpointGate, seedCheckpointGate, spliceInsertedCheckpoint } from './checkpoint3d';
import {
  CK3D_MAGIC,
  HIDDEN_GATE_BLOCK_WARNING,
  RR_CHECKPOINT_FLAG,
  STALE_GATE_BLOCK_WARNING,
  checkpointGateCorners,
  checkpointGateForward,
  defaultCheckpointGate,
  effectiveCheckpointGate,
  normalizeGateUp,
  readCheckpointTrailer,
  resolveCheckpointLinks,
  snapGateEndHeight,
  writeCheckpointTrailer,
  type CheckpointGate3D,
} from './checkpoint3d';
import { kclFlagName, type KclMesh, type KclTriangle } from './kcl';
import { branchGroup, createCheckpointAcross, deletePointAt, editPathGroupLink, getCheckpointGraph, insertPoint, setCheckpointGraph, splitGroupAtPoint } from './kmpGraph';
import { appendCopiedEntity } from './kmpEdit';

const SECTION_NAMES = ['KTPT', 'ENPT', 'ENPH', 'ITPT', 'ITPH', 'CKPT', 'CKPH', 'GOBJ', 'POTI', 'AREA', 'CAME', 'JGPT', 'CNPT', 'MSPT', 'STGI'];
const NONE = new Uint8Array(0);

/** A course.kmp holding only `count` checkpoints in one group, with an optional CKPT trailer. */
function buildKmp(count: number, options: { flag?: number; tail?: Uint8Array } = {}): Uint8Array {
  const tail = options.tail ?? NONE;
  const payloads = new Map<string, { count: number; flag: number; bytes: Uint8Array }>();
  const ckpt = new Uint8Array(count * 0x14 + tail.length);
  const ckptView = new DataView(ckpt.buffer);
  for (let i = 0; i < count; i++) {
    const at = i * 0x14;
    ckptView.setFloat32(at, i * 1000, false);
    ckptView.setFloat32(at + 4, -500, false);
    ckptView.setFloat32(at + 8, i * 1000, false);
    ckptView.setFloat32(at + 12, 500, false);
    ckpt[at + 0x10] = 0xff;
    ckpt[at + 0x11] = i === 0 ? 0 : 0xff;
    ckpt[at + 0x12] = i === 0 ? 0xff : i - 1;
    ckpt[at + 0x13] = i === count - 1 ? 0xff : i + 1;
  }
  ckpt.set(tail, count * 0x14);
  payloads.set('CKPT', { count, flag: options.flag ?? 0, bytes: ckpt });
  if (count > 0) {
    const group = new Uint8Array(0x10).fill(0xff);
    group[0] = 0;
    group[1] = count;
    group[14] = 0;
    group[15] = 0;
    payloads.set('CKPH', { count: 1, flag: 0, bytes: group });
  }

  const headerSize = 0x10 + SECTION_NAMES.length * 4;
  const sizes = SECTION_NAMES.map((name) => 8 + (payloads.get(name)?.bytes.length ?? 0));
  const bytes = new Uint8Array(headerSize + sizes.reduce((a, b) => a + b, 0));
  const view = new DataView(bytes.buffer);
  const encoder = new TextEncoder();
  bytes.set(encoder.encode('RKMD'), 0);
  view.setUint32(0x04, bytes.length, false);
  view.setUint16(0x08, SECTION_NAMES.length, false);
  view.setUint16(0x0a, headerSize, false);
  view.setUint32(0x0c, 2520, false);
  let offset = headerSize;
  SECTION_NAMES.forEach((name, index) => {
    const payload = payloads.get(name);
    view.setUint32(0x10 + index * 4, offset - headerSize, false);
    bytes.set(encoder.encode(name), offset);
    view.setUint16(offset + 4, payload?.count ?? 0, false);
    view.setUint16(offset + 6, payload?.flag ?? 0, false);
    if (payload) bytes.set(payload.bytes, offset + 8);
    offset += sizes[index];
  });
  return bytes;
}

function gate(i: number): CheckpointGate3D {
  return { leftY: 100 + i, rightY: 200 + i, up: { x: 0, y: 1, z: 0 }, heightAbove: 3000, heightBelow: 1000 };
}

/** A music-only trailer with the usual zero padding. */
function musicKmp(music: number[], rest = NONE): Uint8Array {
  const padding = new Uint8Array((4 - (music.length % 4)) % 4);
  return buildKmp(music.length, { flag: RR_CHECKPOINT_FLAG, tail: writeCheckpointTrailer({ music, padding, gates: null, rest }) });
}

function kmp3D(music: number[], rest = NONE, gates = music.map((_, i) => gate(i))): Uint8Array {
  return buildKmp(music.length, { flag: RR_CHECKPOINT_FLAG, tail: writeCheckpointTrailer({ music, padding: NONE, gates, rest }) });
}

/** A complete CK3D block (header + entries) for `count` checkpoints. */
function gateBlock(count: number): Uint8Array {
  const trailer = writeCheckpointTrailer({ music: new Array<number>(count).fill(0), padding: NONE, gates: Array.from({ length: count }, (_, i) => gate(i)), rest: NONE });
  return trailer.slice(count + ((4 - (count % 4)) % 4));
}

function checkpoint(document: KmpDocument, index: number): KmpEntity {
  const found = document.entities.find((candidate) => candidate.id === `CKPT-${index}`);
  if (!found) throw new Error(`missing checkpoint ${index}`);
  return found;
}

function checkpoints(document: KmpDocument): NonNullable<KmpEntity['checkpoint']>[] {
  return document.entities.filter((entity) => entity.section === 'CKPT').map((entity) => entity.checkpoint!);
}

function links(document: KmpDocument): number[][] {
  return checkpoints(document).map((c) => [c.prev, c.next]);
}

function ckptSection(bytes: Uint8Array) {
  return parseKmp(bytes).sections.find((candidate) => candidate.name === 'CKPT')!;
}

/** The CKPT payload must be exactly entries + trailer, and the rest of the file must still parse. */
function expectConsistent(bytes: Uint8Array, rest = 0): KmpDocument {
  const document = parseKmp(bytes);
  const file = readKmpFile(bytes);
  expect(file.warnings).toEqual([]);
  expect(document.warnings).toEqual([]);
  expect(writeKmpFile(file)).toEqual(bytes);
  expect(new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, false)).toBe(bytes.length);
  const section = document.sections.find((candidate) => candidate.name === 'CKPT')!;
  expect(document.sections.map((candidate) => candidate.name)).toEqual(SECTION_NAMES);
  if (section.headerData === RR_CHECKPOINT_FLAG) {
    const trailer = readCheckpointTrailer(section.data.subarray(section.count * 0x14), section.count, section.headerData)!;
    expect(trailer).not.toBeNull();
    expect(trailer.rest.length).toBe(rest);
  } else {
    expect(section.data.length).toBe(section.count * 0x14);
  }
  return document;
}

describe('CKPT RR trailer codec', () => {
  it('creates a music trailer only on a real edit and edits multiple checkpoints independently', () => {
    const plain = parseKmp(buildKmp(3));
    expect(patchKmpCheckpointMusic(plain, [0], 'action', 0)).toBe(plain.original);
    expect(patchKmpCheckpointMusic(plain, [-1, 3], 'jingle', 1)).toBe(plain.original);
    const first = expectConsistent(patchKmpCheckpointMusic(plain, [1, 2], 'action', 2));
    const second = expectConsistent(patchKmpCheckpointMusic(first, [0, 1], 'jingle', 1));
    expect(checkpoints(second).map((row) => row.music)).toEqual([4, 6, 2]);
    expect(second.checkpoints3D).toBe(false);
  });

  it('preserves reserved bits, gates and opaque data while changing the BRSTM action', () => {
    const suffix = new Uint8Array([0xad, 0xb0, 0x11, 0x82]);
    const loaded = parseKmp(kmp3D([0x84, 0, 7], suffix));
    const bytes = patchKmpCheckpointMusic(loaded, [0, 2], 'action', 1);
    expect(bytes).toEqual(kmp3D([0x85, 0, 5], suffix));
    expect(checkpoints(loaded).map((row) => row.music)).toEqual([0x84, 0, 7]);
    expect(expectConsistent(bytes, suffix.length).checkpoints3D).toBe(true);
  });

  it('keeps an opaque CK3D suffix inactive when adding music', () => {
    const suffix = gateBlock(2);
    const loaded = parseKmp(buildKmp(2, { tail: suffix }));
    const bytes = patchKmpCheckpointMusic(loaded, [0], 'jingle', 1);
    expect(parseKmp(bytes).checkpoints3D).toBe(false);
    expect(ckptSection(bytes).data.slice(-suffix.length)).toEqual(suffix);
  });

  it('lays out music bytes, padding and the CK3D block as specified', () => {
    const bytes = writeCheckpointTrailer({ music: [1, 2, 3], padding: NONE, gates: [gate(0), gate(1), gate(2)], rest: NONE });
    const view = new DataView(bytes.buffer);
    expect(Array.from(bytes.subarray(0, 4))).toEqual([1, 2, 3, 0]);
    expect(view.getUint32(4, false)).toBe(CK3D_MAGIC);
    expect(view.getUint16(8, false)).toBe(1);
    expect(view.getUint16(10, false)).toBe(3);
    expect(view.getFloat32(12, false)).toBe(100);
    expect(view.getFloat32(16, false)).toBe(200);
    expect(view.getFloat32(20 + 4, false)).toBe(1);
    expect(view.getFloat32(32, false)).toBe(3000);
    expect(view.getFloat32(36, false)).toBe(1000);
    expect(view.getFloat32(12 + 0x1c, false)).toBe(101);
    expect(bytes.length).toBe(4 + 8 + 3 * 0x1c);
    expect(readCheckpointTrailer(bytes, 3, RR_CHECKPOINT_FLAG)).toEqual({ music: [1, 2, 3], padding: new Uint8Array([0]), gates: [gate(0), gate(1), gate(2)], rest: NONE });
  });

  it('reads the music bytes whenever the flag is RR and they fit, whatever follows', () => {
    const music = writeCheckpointTrailer({ music: [1, 2, 3], padding: NONE, gates: null, rest: NONE });
    expect(readCheckpointTrailer(music, 3, 0)).toBeNull();
    expect(readCheckpointTrailer(new Uint8Array([1, 2]), 3, RR_CHECKPOINT_FLAG)).toBeNull();
    // No padding at all, and nonzero padding, are both music-only trailers to the game.
    expect(readCheckpointTrailer(new Uint8Array([1, 2, 3]), 3, RR_CHECKPOINT_FLAG)).toEqual({ music: [1, 2, 3], padding: NONE, gates: null, rest: NONE });
    expect(readCheckpointTrailer(new Uint8Array([1, 2, 3, 9, 7]), 3, RR_CHECKPOINT_FLAG)).toEqual({ music: [1, 2, 3], padding: new Uint8Array([9]), gates: null, rest: new Uint8Array([7]) });
    // A CK3D block behind nonzero padding is still read, as the game does.
    const padded = writeCheckpointTrailer({ music: [1, 2, 3], padding: new Uint8Array([9]), gates: [gate(0), gate(1), gate(2)], rest: NONE });
    expect(padded[3]).toBe(9);
    expect(readCheckpointTrailer(padded, 3, RR_CHECKPOINT_FLAG)?.gates).toHaveLength(3);
    expect(writeCheckpointTrailer(readCheckpointTrailer(padded, 3, RR_CHECKPOINT_FLAG)!)).toEqual(padded);
  });

  it('only reads a CK3D block with a matching count in 1..256 that fits the visible bytes', () => {
    const wrongCount = writeCheckpointTrailer({ music: [1, 2, 3], padding: NONE, gates: [gate(0), gate(1), gate(2)], rest: NONE });
    new DataView(wrongCount.buffer).setUint16(10, 2, false);
    const parsed = readCheckpointTrailer(wrongCount, 3, RR_CHECKPOINT_FLAG)!;
    expect(parsed.gates).toBeNull();
    expect(parsed.rest.length).toBe(8 + 3 * 0x1c);

    const full = writeCheckpointTrailer({ music: [0, 0], padding: NONE, gates: [gate(0), gate(1)], rest: NONE });
    expect(readCheckpointTrailer(full, 2, RR_CHECKPOINT_FLAG, full.length)?.gates).toHaveLength(2);
    expect(readCheckpointTrailer(full, 2, RR_CHECKPOINT_FLAG, full.length - 1)?.gates).toBeNull();

    const many = Array.from({ length: 257 }, (_, i) => gate(i));
    const big = writeCheckpointTrailer({ music: new Array<number>(257).fill(0), padding: NONE, gates: many, rest: NONE });
    expect(readCheckpointTrailer(big, 257, RR_CHECKPOINT_FLAG)?.gates).toBeNull();
    const max = writeCheckpointTrailer({ music: new Array<number>(256).fill(0), padding: NONE, gates: many.slice(0, 256), rest: NONE });
    expect(readCheckpointTrailer(max, 256, RR_CHECKPOINT_FLAG)?.gates).toHaveLength(256);
  });
});

describe('parsing 3D checkpoints', () => {
  it('keeps vanilla checkpoints flat', () => {
    const document = parseKmp(buildKmp(3));
    expect(document.checkpoints3D).toBe(false);
    expect(checkpoints(document).map((c) => [c.left.y, c.right.y, c.music, c.up])).toEqual([
      [0, 0, undefined, undefined],
      [0, 0, undefined, undefined],
      [0, 0, undefined, undefined],
    ]);
  });

  it('exposes music bytes without making the track 3D', () => {
    const document = parseKmp(musicKmp([4, 0, 7]));
    expect(document.checkpoints3D).toBe(false);
    expect(checkpoints(document).map((c) => c.music)).toEqual([4, 0, 7]);
    expect(checkpoint(document, 0).checkpoint!.up).toBeUndefined();
  });

  it('exposes heights, up and the height band', () => {
    const document = parseKmp(kmp3D([0, 0]));
    expect(document.checkpoints3D).toBe(true);
    const first = checkpoint(document, 1);
    expect(first.checkpoint).toMatchObject({ left: { x: 1000, y: 101, z: -500 }, right: { x: 1000, y: 201, z: 500 }, up: { x: 0, y: 1, z: 0 }, heightAbove: 3000, heightBelow: 1000 });
    expect(first.position).toEqual({ x: 1000, y: 151, z: 0 });
    expect(readKmpFile(kmp3D([0, 0])).checkpoints3D).toBe(true);
  });

  it('round-trips every trailer variant byte for byte through the structured model', () => {
    const variants = [
      buildKmp(3),
      musicKmp([0, 0, 0, 0]),
      musicKmp([1, 2, 3, 4, 5]),
      kmp3D([1, 0, 2]),
      kmp3D([0, 0, 0, 0]),
      buildKmp(3, { flag: RR_CHECKPOINT_FLAG, tail: new Uint8Array([1, 2, 3]) }),
      buildKmp(3, { flag: RR_CHECKPOINT_FLAG, tail: new Uint8Array([1, 2, 3, 9]) }),
      buildKmp(3, { flag: 7, tail: new Uint8Array([1, 2, 3, 4, 5]) }),
    ];
    for (const bytes of variants) expect(writeKmpFile(readKmpFile(bytes))).toEqual(bytes);
  });

  it('caps the CK3D block at the declared end of the file', () => {
    const bytes = kmp3D([0, 0]);
    const section = ckptSection(bytes);
    const blockEnd = section.offset + 8 + 2 * 0x14 + 4 + 8 + 2 * 0x1c;
    new DataView(bytes.buffer).setUint32(4, blockEnd - 1, false);
    expect(parseKmp(bytes).checkpoints3D).toBe(false);
    expect(readKmpFile(bytes).checkpoints3D).toBeFalsy();
    new DataView(bytes.buffer).setUint32(4, blockEnd, false);
    expect(parseKmp(bytes).checkpoints3D).toBe(true);
  });

  it('reads NaN/inf heights as 0 without touching the stored floats', () => {
    const bytes = kmp3D([0, 0], NONE, [{ ...gate(0), leftY: Number.NaN, rightY: Number.POSITIVE_INFINITY }, gate(1)]);
    const document = parseKmp(bytes);
    expect(checkpoint(document, 0).checkpoint).toMatchObject({ left: { y: 0 }, right: { y: 0 } });
    expect(checkpoint(document, 0).position.y).toBe(0);
    const moved = patchKmpEntityPosition(document, checkpoint(document, 0), { ...checkpoint(document, 0).position, x: 50 });
    const stored = readKmpFile(moved).checkpoints[0].gate3d!;
    expect(Number.isNaN(stored.leftY)).toBe(true);
    expect(stored.rightY).toBe(Number.POSITIVE_INFINITY);
    const lifted = readKmpFile(patchKmpEntityPosition(document, checkpoint(document, 0), { ...checkpoint(document, 0).position, y: 40 })).checkpoints[0].gate3d!;
    expect([lifted.leftY, lifted.rightY]).toEqual([40, 40]);
  });
});

describe('checkpoint edits keep the RR trailer in sync', () => {
  for (const [label, build] of [['music only', musicKmp], ['3D', kmp3D]] as const) {
    describe(label, () => {
      it('appends a checkpoint with music 0 (crossing a padding boundary)', () => {
        const before = parseKmp(build([1, 2, 3, 4]));
        const after = expectConsistent(appendKmpCheckpoint(before, { x: 9000, y: 555, z: 0 }));
        expect(checkpoints(after).map((c) => c.music)).toEqual([1, 2, 3, 4, 0]);
        if (label === '3D') {
          // Seeded from checkpoint 3, which it goes after: banked like it (right end 100 above the left) around the given centre.
          expect(checkpoints(after).map((c) => c.left.y).slice(0, 4)).toEqual([100, 101, 102, 103]);
          expect(checkpoints(after)[4].left.y).toBeCloseTo(505, 3);
          expect(checkpoints(after)[4].right.y).toBeCloseTo(605, 3);
          expect(checkpoint(after, 4).checkpoint).toMatchObject({ up: { x: 0, y: 1, z: 0 }, heightAbove: 3000, heightBelow: 1000 });
        } else {
          expect(after.checkpoints3D).toBe(false);
        }
      });

      it('inserts in the middle of a group', () => {
        const before = parseKmp(build([1, 2, 3, 4]));
        const after = expectConsistent(insertKmpPathPoint(before, 'CKPT', 0, 1, { x: 1500, y: 77, z: 0 }));
        expect(checkpoints(after).map((c) => c.music)).toEqual([1, 2, 0, 3, 4]);
        if (label === '3D') {
          expect([0, 1, 3, 4].map((i) => checkpoints(after)[i].right.y)).toEqual([200, 201, 202, 203]);
          // Seeded from checkpoints 1 and 2: banked like them (right end 100 above the left) around the given centre.
          expect(checkpoints(after)[2].left.y).toBeCloseTo(27, 3);
          expect(checkpoints(after)[2].right.y).toBeCloseTo(127, 3);
        }
      });

      it('deletes a checkpoint and its row', () => {
        const before = parseKmp(build([1, 2, 3, 4, 5]));
        const after = expectConsistent(deleteKmpEntity(before, checkpoint(before, 1)));
        expect(checkpoints(after).map((c) => c.music)).toEqual([1, 3, 4, 5]);
        if (label === '3D') expect(checkpoints(after).map((c) => c.left.y)).toEqual([100, 102, 103, 104]);
      });

      it('reorders rows with their checkpoints', () => {
        const before = parseKmp(build([1, 2, 3]));
        const after = expectConsistent(moveKmpEntity(before, checkpoint(before, 0), 1));
        expect(checkpoints(after).map((c) => c.music)).toEqual([2, 1, 3]);
        if (label === '3D') expect(checkpoints(after).map((c) => c.left.y)).toEqual([101, 100, 102]);
      });

      it('keeps rows aligned through structured path-graph edits', () => {
        const file = readKmpFile(build([1, 2, 3, 4]));
        const bytes = writeKmpFile(setCheckpointGraph(file, deletePointAt(getCheckpointGraph(file), 2)));
        const after = expectConsistent(bytes);
        expect(checkpoints(after).map((c) => c.music)).toEqual([1, 2, 4]);
        if (label === '3D') expect(checkpoints(after).map((c) => c.left.y)).toEqual([100, 101, 103]);
      });

      it('keeps an opaque suffix that is not a CK3D block through structural edits', () => {
        const rest = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
        const before = parseKmp(build([1, 2, 3], rest));
        const after = expectConsistent(appendKmpCheckpoint(before, { x: 9000, y: 0, z: 0 }), 4);
        expect(Array.from(ckptSection(after.original).data.slice(-4))).toEqual([0xde, 0xad, 0xbe, 0xef]);
      });
    });
  }

  it('carries the music of a trailer without padding, and never turns nonzero padding into music', () => {
    const unpadded = parseKmp(buildKmp(3, { flag: RR_CHECKPOINT_FLAG, tail: new Uint8Array([1, 2, 3]) }));
    expect(checkpoints(unpadded).map((c) => c.music)).toEqual([1, 2, 3]);
    const swapped = expectConsistent(moveKmpEntity(unpadded, checkpoint(unpadded, 0), 1));
    expect(checkpoints(swapped).map((c) => c.music)).toEqual([2, 1, 3]);

    const padded = parseKmp(buildKmp(3, { flag: RR_CHECKPOINT_FLAG, tail: new Uint8Array([1, 2, 3, 9]) }));
    expect(checkpoints(padded).map((c) => c.music)).toEqual([1, 2, 3]);
    const appended = expectConsistent(appendKmpCheckpoint(padded, { x: 9000, y: 0, z: 0 }));
    expect(checkpoints(appended).map((c) => c.music)).toEqual([1, 2, 3, 0]);
    const file = readKmpFile(padded.original);
    const structured = expectConsistent(writeKmpFile(setCheckpointGraph(file, deletePointAt(getCheckpointGraph(file), 0))));
    expect(checkpoints(structured).map((c) => c.music)).toEqual([2, 3]);
  });

  it('leaves tracks without the trailer byte-identical to vanilla edits', () => {
    const before = parseKmp(buildKmp(4));
    const appended = expectConsistent(appendKmpCheckpoint(before, { x: 9000, y: 555, z: 0 }));
    expect(appended.original.length).toBe(before.original.length + 0x14);
    expect(checkpoint(appended, 4).checkpoint!.left.y).toBe(0);
    const inserted = expectConsistent(insertKmpPathPoint(before, 'CKPT', 0, 1, { x: 1500, y: 77, z: 0 }));
    expect(checkpoints(inserted).map((c) => c.left.x)).toEqual([0, 1000, 1500 - 600, 2000, 3000]);
    const deleted = expectConsistent(deleteKmpEntity(before, checkpoint(before, 1)));
    expect(deleted.original.length).toBe(before.original.length - 0x14);
    expect(writeKmpFile(readKmpFile(appended.original))).toEqual(appended.original);
  });
});

describe('structural CKPT edits rebuild the raw prev/next bytes', () => {
  const chain = (count: number) => Array.from({ length: count }, (_, i) => [i === 0 ? 0xff : i - 1, i === count - 1 ? 0xff : i + 1]);

  it('after insert, append, delete and swap', () => {
    const before = parseKmp(buildKmp(4));
    expect(links(parseKmp(insertKmpPathPoint(before, 'CKPT', 0, 1, { x: 1500, y: 0, z: 0 })))).toEqual(chain(5));
    expect(links(parseKmp(appendKmpCheckpoint(before, { x: 9000, y: 0, z: 0 })))).toEqual(chain(5));
    expect(links(parseKmp(deleteKmpEntity(before, checkpoint(before, 1))))).toEqual(chain(3));
    expect(links(parseKmp(moveKmpEntity(before, checkpoint(before, 0), 1)))).toEqual(chain(4));
  });

  it('after split and merge', () => {
    const split = parseKmp(splitKmpPathGroup(parseKmp(buildKmp(4)), 'CKPT', 0, 1));
    expect(links(split)).toEqual([
      [0xff, 1],
      [0, 0xff],
      [0xff, 3],
      [2, 0xff],
    ]);
    expect(links(parseKmp(mergeKmpPathGroupWithNext(split, 'CKPT', 0)))).toEqual(chain(4));
  });
});

describe('stale CK3D blocks in the opaque suffix', () => {
  it('drops a count-mismatched block instead of letting a delete activate it', () => {
    const bytes = musicKmp([1, 2, 3], gateBlock(2));
    const document = parseKmp(bytes);
    expect(document.checkpoints3D).toBe(false);
    expect(document.warnings).toContain(STALE_GATE_BLOCK_WARNING);
    expect(readKmpFile(bytes).warnings).toContain(STALE_GATE_BLOCK_WARNING);
    // Untouched, it stays exactly where it was.
    expect(writeKmpFile(readKmpFile(bytes))).toEqual(bytes);

    const deleted = expectConsistent(deleteKmpEntity(document, checkpoint(document, 0)));
    expect(deleted.checkpoints3D).toBe(false);
    expect(checkpoints(deleted).map((c) => c.music)).toEqual([2, 3]);

    const file = readKmpFile(bytes);
    const structured = expectConsistent(writeKmpFile(setCheckpointGraph(file, deletePointAt(getCheckpointGraph(file), 0))));
    expect(structured.checkpoints3D).toBe(false);
  });

  it('drops a second block exposed by turning 3D off', () => {
    const bytes = kmp3D([0, 0], gateBlock(2));
    expect(parseKmp(bytes).checkpoints3D).toBe(true);
    const off = expectConsistent(setKmpCheckpoints3D(parseKmp(bytes), false));
    expect(off.checkpoints3D).toBe(false);
    const file = readKmpFile(bytes);
    const structuredOff = parseKmp(writeKmpFile({ ...file, checkpoints3D: false }));
    expect(structuredOff.checkpoints3D).toBe(false);
  });
});

describe('3D checkpoint field edits', () => {
  it('moves gate ends in 3D only when the track is 3D', () => {
    const flat = parseKmp(buildKmp(2));
    const flatMoved = parseKmp(patchKmpCheckpointEndpoint(flat, checkpoint(flat, 0), 'left', { x: 5, y: 999, z: 6 }));
    expect(checkpoint(flatMoved, 0).checkpoint!.left).toEqual({ x: 5, y: 0, z: 6 });
    expect(patchKmpCheckpointGate(flat, checkpoint(flat, 0), { leftY: 5 })).toBe(flat.original);

    const document = parseKmp(kmp3D([0, 0]));
    const moved = parseKmp(patchKmpCheckpointEndpoint(document, checkpoint(document, 0), 'right', { x: 5, y: 999, z: 6 }));
    expect(checkpoint(moved, 0).checkpoint!.right).toEqual({ x: 5, y: 999, z: 6 });
    const shifted = parseKmp(patchKmpEntityPosition(moved, checkpoint(moved, 0), { ...checkpoint(moved, 0).position, y: checkpoint(moved, 0).position.y + 50 }));
    expect([checkpoint(shifted, 0).checkpoint!.left.y, checkpoint(shifted, 0).checkpoint!.right.y]).toEqual([150, 1049]);
  });

  it('patches up and the height band', () => {
    const document = parseKmp(kmp3D([3, 0]));
    const patched = parseKmp(patchKmpCheckpointGate(document, checkpoint(document, 1), { up: { x: 0, y: -1, z: 0 }, heightAbove: 0, heightBelow: 250 }));
    expect(checkpoint(patched, 1).checkpoint).toMatchObject({ up: { x: 0, y: -1, z: 0 }, heightAbove: 0, heightBelow: 250, music: 0 });
    expect(checkpoint(patched, 0).checkpoint).toMatchObject({ up: { x: 0, y: 1, z: 0 }, music: 3 });
  });

  it('turns 3D on with collision heights and defaults, and back off to the original bytes', () => {
    const original = buildKmp(3);
    const on = expectConsistent(setKmpCheckpoints3D(parseKmp(original), true, (x, z) => x + (z > 0 ? 10 : 0)));
    expect(on.checkpoints3D).toBe(true);
    expect(checkpoints(on).map((c) => [c.left.y, c.right.y, c.music])).toEqual([
      [0, 10, 0],
      [1000, 1010, 0],
      [2000, 2010, 0],
    ]);
    expect(checkpoint(on, 0).checkpoint).toMatchObject({ up: { x: 0, y: 1, z: 0 }, heightAbove: 3000, heightBelow: 1000 });
    expect(setKmpCheckpoints3D(on, false)).toEqual(original);
  });

  it('keeps music when toggling 3D, and keeps the music trailer when turning it off', () => {
    const original = musicKmp([5, 0, 6]);
    const on = expectConsistent(setKmpCheckpoints3D(parseKmp(original), true));
    expect(checkpoints(on).map((c) => [c.music, c.left.y])).toEqual([
      [5, 0],
      [0, 0],
      [6, 0],
    ]);
    expect(setKmpCheckpoints3D(on, false)).toEqual(original);
  });

  it('restores the original CKPT layout exactly when turned on and off again', () => {
    const variants = [
      buildKmp(3, { flag: 7, tail: new Uint8Array([1, 2, 3, 4, 5]) }),
      buildKmp(3, { flag: 7 }),
      buildKmp(3, { flag: 0, tail: new Uint8Array([9, 9]) }),
      buildKmp(3, { flag: RR_CHECKPOINT_FLAG, tail: new Uint8Array([1, 2]) }),
      musicKmp([0, 0, 0]),
      buildKmp(3, { flag: RR_CHECKPOINT_FLAG, tail: new Uint8Array([1, 2, 3, 9]) }),
      buildKmp(3, { flag: RR_CHECKPOINT_FLAG, tail: new Uint8Array([4, 5, 6]) }),
      musicKmp([1, 2, 3], new Uint8Array([7, 7, 7, 7])),
    ];
    for (const original of variants) {
      const document = parseKmp(original);
      const restore = readKmpCheckpointLayout(document);
      const on = parseKmp(setKmpCheckpoints3D(document, true));
      expect(on.checkpoints3D).toBe(true);
      expect(setKmpCheckpoints3D(on, false, undefined, restore)).toEqual(original);
    }
  });

  it('refuses checkpoint counts the game would ignore the 3D data for', () => {
    expect(() => setKmpCheckpoints3D(parseKmp(buildKmp(0)), true)).toThrow(/1 to 256/);
    expect(() => setKmpCheckpoints3D(parseKmp(buildKmp(257)), true)).toThrow(/1 to 256/);
    const full = parseKmp(kmp3D(new Array<number>(256).fill(0)));
    expect(full.checkpoints3D).toBe(true);
    expect(() => appendKmpCheckpoint(full, { x: 0, y: 0, z: 0 })).toThrow(/at most 255/);
    expect(() => insertKmpPathPoint(full, 'CKPT', 0, 0, { x: 0, y: 0, z: 0 })).toThrow(/at most 255/);
  });

  it('caps raw edits at 255 checkpoints, where a 256th could not be linked to, and still loads 256', () => {
    const flat = parseKmp(buildKmp(255));
    expect(() => appendKmpCheckpoint(flat, { x: 0, y: 0, z: 0 })).toThrow(/at most 255/);
    const split = parseKmp(splitKmpPathGroup(flat, 'CKPT', 0, 100));
    expect(() => insertKmpPathPoint(split, 'CKPT', 0, 10, { x: 0, y: 0, z: 0 })).toThrow(/at most 255/);
    expect(() => forkKmpPathPoint(flat, 'CKPT', 0, 10, { x: 0, y: 0, z: 0 })).toThrow(/at most 255/);
    expect(parseKmp(appendKmpCheckpoint(parseKmp(buildKmp(254)), { x: 0, y: 0, z: 0 })).sections.find((section) => section.name === 'CKPT')!.count).toBe(255);
    const loaded = parseKmp(buildKmp(256));
    expect(checkpoints(loaded)).toHaveLength(256);
    expect(readKmpFile(loaded.original).checkpoints).toHaveLength(256);
  });
});

describe('gate geometry', () => {
  it('points forward along cross(up, right - left), flipped towards the next checkpoint', () => {
    const left = { x: 0, y: 0, z: -500 };
    const right = { x: 0, y: 0, z: 500 };
    const forward = (up: { x: number; y: number; z: number }, next?: { x: number; y: number; z: number } | null, prev?: { x: number; y: number; z: number }) => {
      const f = checkpointGateForward(left, right, up, next, prev)!;
      return [f.x, f.y, f.z].map((value) => Math.round(value) + 0);
    };
    // Vanilla convention: forward = (z2 - z1, -(x2 - x1)) for up = +Y.
    expect(forward({ x: 0, y: 1, z: 0 })).toEqual([1, 0, 0]);
    expect(forward({ x: 0, y: 1, z: 0 }, { x: -1000, y: 0, z: 0 })).toEqual([-1, 0, 0]);
    // A ceiling gate placed from the floor's point of view still reads forward.
    expect(forward({ x: 0, y: -1, z: 0 })).toEqual([-1, 0, 0]);
    expect(forward({ x: 0, y: -1, z: 0 }, { x: 1000, y: 0, z: 0 })).toEqual([1, 0, 0]);
    // No next checkpoint: away from the previous one.
    expect(forward({ x: 0, y: 1, z: 0 }, null, { x: 1000, y: 0, z: 0 })).toEqual([-1, 0, 0]);
    expect(forward({ x: 0, y: 1, z: 0 }, null, { x: -1000, y: 0, z: 0 })).toEqual([1, 0, 0]);
  });

  it('extends the gate along up and caps unlimited heights', () => {
    const corners = checkpointGateCorners({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { ...defaultCheckpointGate(0, 0), up: { x: 0, y: 2, z: 0 }, heightAbove: 0 }, 5000)!;
    expect(corners.map((p) => p.y)).toEqual([-1000, -1000, 5000, 5000]);
    const odd = checkpointGateCorners({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { up: { x: 0, y: 1, z: 0 }, heightAbove: Number.NaN, heightBelow: Number.POSITIVE_INFINITY }, 5000)!;
    expect(odd.map((p) => p.y)).toEqual([-5000, -5000, 5000, 5000]);
  });

  it('uses the up the game uses', () => {
    expect(normalizeGateUp({ x: 1e-8, y: 0, z: 0 })).toEqual({ x: 1, y: 0, z: 0 });
    expect(normalizeGateUp({ x: 1e20, y: 0, z: 0 })).toEqual({ x: 1, y: 0, z: 0 });
    expect(normalizeGateUp({ x: 0, y: 0, z: 0 })).toEqual({ x: 0, y: 1, z: 0 });
    expect(normalizeGateUp({ x: Number.NaN, y: -1, z: 0 })).toEqual({ x: 0, y: 1, z: 0 });
    // Up along the span: stood upright, like the game does.
    const along = effectiveCheckpointGate({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { up: { x: 1, y: 0, z: 0 }, heightAbove: 0, heightBelow: 0 })!;
    expect(along.up).toEqual({ x: 0, y: 1, z: 0 });
    // A vertical span with a vertical up has no gate at all.
    const vertical = { up: { x: 0, y: 1, z: 0 }, heightAbove: 0, heightBelow: 0 };
    expect(effectiveCheckpointGate({ x: 0, y: 0, z: 0 }, { x: 0, y: 10, z: 0 }, vertical)).toBeNull();
    expect(checkpointGateCorners({ x: 0, y: 0, z: 0 }, { x: 0, y: 10, z: 0 }, vertical, 5000)).toBeNull();
    expect(checkpointGateForward({ x: 0, y: 0, z: 0 }, { x: 0, y: 10, z: 0 }, vertical.up)).toBeNull();
  });
});

describe('checkpoint links as the game resolves them', () => {
  const groups = [
    { start: 0, count: 3, prev: [1], next: [1] },
    { start: 3, count: 2, prev: [0], next: [0] },
  ];

  it('prefers the raw CKPT bytes and falls back to the first CKPH group link', () => {
    expect(resolveCheckpointLinks(1, { prev: 0, next: 2 }, 5, groups)).toEqual({ prev: 0, next: 2 });
    // A raw byte pointing somewhere else wins over the group order.
    expect(resolveCheckpointLinks(1, { prev: 0, next: 4 }, 5, groups)).toEqual({ prev: 0, next: 4 });
    expect(resolveCheckpointLinks(2, { prev: 1, next: 0xff }, 5, groups)).toEqual({ prev: 1, next: 3 });
    expect(resolveCheckpointLinks(0, { prev: 0xff, next: 1 }, 5, groups)).toEqual({ prev: 4, next: 1 });
    expect(resolveCheckpointLinks(4, { prev: 3, next: 0xff }, 5, [groups[0], { ...groups[1], next: [] }])).toEqual({ prev: 3, next: null });
    expect(resolveCheckpointLinks(1, { prev: 0, next: 9 }, 5, groups)).toEqual({ prev: 0, next: null });
  });
});

describe('snapping gate ends to collision', () => {
  const flat = (y: number): KclTriangle => ({
    a: { x: -1000, y, z: -1000 },
    b: { x: 1000, y, z: -1000 },
    c: { x: -1000, y, z: 1000 },
    flag: 0,
    typeName: kclFlagName(0),
    normal: { x: 0, y: 1, z: 0 },
    prismIndex: 0,
  });
  const stacked: KclMesh = { warnings: [], triangles: [flat(0), flat(2000)] };

  it('takes the surface nearest the end height, straight up or down', () => {
    expect(snapGateEndHeight(stacked, { x: -500, y: 300, z: -500 })).toBeCloseTo(0);
    expect(snapGateEndHeight(stacked, { x: -500, y: 1800, z: -500 })).toBeCloseTo(2000);
    expect(snapGateEndHeight(stacked, { x: -500, y: 1200, z: -500 })).toBeCloseTo(2000);
    expect(snapGateEndHeight(stacked, { x: -500, y: 2500, z: -500 })).toBeCloseTo(2000);
    expect(snapGateEndHeight(stacked, { x: -500, y: Number.NaN, z: -500 })).toBeCloseTo(0);
    expect(snapGateEndHeight(stacked, { x: 5000, y: 0, z: 5000 })).toBeNull();
  });
});

describe('checkpointLinkLosesDrivers', () => {
  const norm = (v: { x: number; y: number; z: number }) => {
    const l = Math.hypot(v.x, v.y, v.z);
    return { x: v.x / l, y: v.y / l, z: v.z / l };
  };
  const gate = (left: { x: number; y: number; z: number }, right: { x: number; y: number; z: number }, up: { x: number; y: number; z: number }, next: { x: number; y: number; z: number } | null, prev: { x: number; y: number; z: number } | null = null) =>
    orientedCheckpointGate(left, right, { up, heightAbove: 0, heightBelow: 0 }, next, prev)!;

  it('passes every link of a 16-checkpoint vertical loop', () => {
    const ring = Array.from({ length: 17 }, (_, k) => {
      const th = (2 * Math.PI * k) / 16;
      const pos = { x: 0, y: 1000 - 1000 * Math.cos(th), z: 1000 * Math.sin(th) };
      return { left: { ...pos, x: 300 }, right: { ...pos, x: -300 }, up: norm({ x: 0, y: 1000 - pos.y, z: -pos.z }), mid: pos };
    });
    for (let k = 0; k < 16; k++) {
      const a = gate(ring[k].left, ring[k].right, ring[k].up, ring[k + 1].mid);
      const b = gate(ring[k + 1].left, ring[k + 1].right, ring[k + 1].up, null, ring[k].mid);
      expect(checkpointLinkLosesDrivers(a, b)).toBe(false);
    }
  });

  it('flags a link that rolls 120 degrees and gets 20 times wider', () => {
    const c = Math.cos((2 * Math.PI) / 3);
    const s = Math.sin((2 * Math.PI) / 3);
    const a = gate({ x: 100, y: 0, z: 0 }, { x: -100, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1000 });
    const b = gate({ x: 2000 * c, y: 2000 * s, z: 1000 }, { x: -2000 * c, y: -2000 * s, z: 1000 }, { x: -s, y: c, z: 0 }, null, { x: 0, y: 0, z: 0 });
    expect(checkpointLinkLosesDrivers(a, b)).toBe(true);
  });
});

const chainLinks = (count: number) => Array.from({ length: count }, (_, i) => [i === 0 ? 0xff : i - 1, i === count - 1 ? 0xff : i + 1]);

describe('duplicating a checkpoint', () => {
  it('keeps the links the append gave the copy instead of the source links', () => {
    const document = parseKmp(buildKmp(4));
    const result = appendCopiedEntity(document, checkpoint(document, 1), { x: 5000, y: 0, z: 0 });
    expect(result.selectedId).toBe('CKPT-4');
    expect(links(parseKmp(result.bytes))).toEqual(chainLinks(5));
  });
});

describe('explicit checkpoint links', () => {
  /** Five checkpoints in one group, checkpoint 1 linking straight to checkpoint 4. */
  const explicit = () => {
    const document = parseKmp(buildKmp(5));
    return parseKmp(patchKmpCheckpointField(document, checkpoint(document, 1), 'next', 4));
  };
  const withNext = (count: number, index: number, next: number) => chainLinks(count).map((link, i) => (i === index ? [link[0], next] : link));

  it('survive raw edits, reindexed to the checkpoint they point at', () => {
    const document = explicit();
    expect(links(parseKmp(appendKmpCheckpoint(document, { x: 9000, y: 0, z: 0 })))).toEqual(withNext(6, 1, 4));
    expect(links(parseKmp(insertKmpPathPoint(document, 'CKPT', 0, 2, { x: 2500, y: 0, z: 0 })))).toEqual(withNext(6, 1, 5));
    expect(links(parseKmp(deleteKmpEntity(document, checkpoint(document, 3))))).toEqual(withNext(4, 1, 3));
    expect(links(parseKmp(moveKmpEntity(document, checkpoint(document, 3), 1)))).toEqual(withNext(5, 1, 3));
    // Split after checkpoint 3: only the links at the new group boundary change.
    expect(links(parseKmp(splitKmpPathGroup(document, 'CKPT', 0, 3)))).toEqual([
      [0xff, 1],
      [0, 4],
      [1, 3],
      [2, 0xff],
      [0xff, 0xff],
    ]);
  });

  it('give way to a new branch from their checkpoint', () => {
    const file = readKmpFile(explicit().original);
    const last = file.checkpoints.length - 1;
    file.checkpoints[last] = { ...file.checkpoints[last], next: 2 };  // explicit link from the group end
    const branched = setCheckpointGraph(file, branchGroup(getCheckpointGraph(file), 0, [createCheckpointAcross({ x: 9000, y: 0, z: 0 }, 0)]));
    // The group end now follows CKPH, which includes the new branch
    expect(branched.checkpoints[last].next).toBe(0xff);
  });

  it('fall back to the standard link when their checkpoint is deleted', () => {
    const document = explicit();
    expect(links(parseKmp(deleteKmpEntity(document, checkpoint(document, 4))))).toEqual(chainLinks(4));
  });

  it('survive structured path-graph edits', () => {
    const file = readKmpFile(explicit().original);
    const point = createCheckpointAcross({ x: 2500, y: 0, z: 0 }, 0);
    const inserted = setCheckpointGraph(file, insertPoint(getCheckpointGraph(file), 0, 2, point, 'after'));
    expect(inserted.checkpoints.map((c) => [c.prev, c.next])).toEqual(withNext(6, 1, 5));
    const deleted = setCheckpointGraph(file, deletePointAt(getCheckpointGraph(file), 4));
    expect(deleted.checkpoints.map((c) => [c.prev, c.next])).toEqual(chainLinks(4));
  });
});

describe('connecting and disconnecting checkpoint groups', () => {
  /**
   * Checkpoints 0-1 (A), 2-3 (B), 4-5 (C), CKPH A -> B -> C. A ends with an explicit raw link
   * to B, B starts with one back to A, and C's end links explicitly to A (unrelated).
   */
  const groups = () => {
    let file = readKmpFile(buildKmp(6));
    file = setCheckpointGraph(file, splitGroupAtPoint(getCheckpointGraph(file), 0, 2));
    file = setCheckpointGraph(file, splitGroupAtPoint(getCheckpointGraph(file), 1, 2));
    const raw: Record<number, { prev?: number; next?: number }> = { 1: { next: 2 }, 2: { prev: 1 }, 5: { next: 0 } };
    return { ...file, checkpoints: file.checkpoints.map((c, i) => ({ ...c, ...raw[i] })) };
  };
  const rawLinks = (file: ReturnType<typeof groups>) => file.checkpoints.map((c) => [c.prev, c.next]);

  it('makes the game follow CKPH again at the ends of a new connection', () => {
    const out = editPathGroupLink(groups(), 'CKPT', 0, 2, true);
    expect(out.checkpointGroups[0].next.filter((link) => link !== 0xff)).toEqual([1, 2]);
    expect(rawLinks(out)).toEqual([[0xff, 1], [0, 0xff], [1, 3], [2, 0xff], [0xff, 5], [4, 0]]);
    // A's end now reaches B and C through CKPH, not only B.
    expect(linkedCheckpoint(out.checkpoints, out.checkpointGroups, 1, 'after')).toBe(2);
    expect(out.checkpoints[1].next).toBe(0xff);
  });

  it('drops the explicit links of a removed connection', () => {
    const out = editPathGroupLink(groups(), 'CKPT', 0, 1, false);
    expect(out.checkpointGroups[0].next.filter((link) => link !== 0xff)).toEqual([]);
    expect(rawLinks(out)).toEqual([[0xff, 1], [0, 0xff], [0xff, 3], [2, 0xff], [0xff, 5], [4, 0]]);
    expect(linkedCheckpoint(out.checkpoints, out.checkpointGroups, 1, 'after')).toBeNull();
    expect(linkedCheckpoint(out.checkpoints, out.checkpointGroups, 2, 'before')).toBeNull();
  });

  it('leaves the links alone when the connection does not change', () => {
    expect(rawLinks(editPathGroupLink(groups(), 'CKPT', 0, 1, true))).toEqual(rawLinks(groups()));
    expect(rawLinks(editPathGroupLink(groups(), 'CKPT', 0, 2, false))).toEqual(rawLinks(groups()));
  });
});

describe('viewport insert candidates follow the checkpoint links', () => {
  it('offers the links the game follows, which are the links an insert splices', () => {
    // Stored A, B, C, D, linked A -> C -> B -> D.
    let document = parseKmp(buildKmp(4));
    for (const [index, field, value] of [[0, 'next', 2], [2, 'prev', 0], [2, 'next', 1], [1, 'prev', 2], [1, 'next', 3], [3, 'prev', 1]] as const) {
      document = parseKmp(patchKmpCheckpointField(document, checkpoint(document, index), field, value));
    }
    expect(checkpointInsertLinks(document, 0, 4)).toEqual([{ from: 0, to: 2 }, { from: 1, to: 3 }, { from: 2, to: 1 }]);
    // Inserting after A puts the new checkpoint (stored at 1) between A and C (now 3).
    const out = parseKmp(insertKmpPathPoint(document, 'CKPT', 0, 0, { x: 1000, y: 0, z: 0 }));
    expect(linkedCheckpoint(readKmpFile(out.original).checkpoints, readKmpFile(out.original).checkpointGroups, 0, 'after')).toBe(1);
    expect(linkedCheckpoint(readKmpFile(out.original).checkpoints, readKmpFile(out.original).checkpointGroups, 1, 'after')).toBe(3);
  });

  it('is every stored neighbour pair with standard links', () => {
    expect(checkpointInsertLinks(parseKmp(buildKmp(4)), 0, 4)).toEqual([{ from: 0, to: 1 }, { from: 1, to: 2 }, { from: 2, to: 3 }]);
  });
});

describe('dropping a checkpoint on a 3D track', () => {
  it('builds the line across the gravity up, so a checkpoint dropped on a wall gets a usable gate', () => {
    const file = readKmpFile(kmp3D([0, 0]));
    // A box field turned on its side: up runs along X.
    file.areas = [
      {
        shape: 0,
        type: 71,
        cameraIndex: 0xff,
        priority: 0,
        position: { x: 50000, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 90 },
        scale: { x: 1, y: 1, z: 1 },
        setting1: 1300,
        setting2: 0,
        routeIndex: 0,
        enemyPointIndex: 0,
        padding: 0,
      },
    ];
    const document = parseKmp(writeKmpFile(file));
    expect(document.checkpoints3D).toBe(true);
    const drop = { x: 45000, y: 0, z: 0 };
    const fieldUp = kmpGravityFieldUpAt(document, drop)!;
    expect(Math.abs(fieldUp.x)).toBeGreaterThan(0.99);

    const after = parseKmp(appendKmpCheckpoint(document, drop));
    const cp = checkpoint(after, 2).checkpoint!;
    const effective = effectiveCheckpointGate(cp.left, cp.right, { up: cp.up!, heightAbove: cp.heightAbove!, heightBelow: cp.heightBelow! })!;
    // The game keeps the field's up instead of falling back to +Y.
    expect(Math.abs(effective.up.x)).toBeGreaterThan(0.99);
    const span = { x: cp.right.x - cp.left.x, y: cp.right.y - cp.left.y, z: cp.right.z - cp.left.z };
    // Seeded from checkpoint 1 (1000 across, rising 100), which it goes after.
    expect(Math.hypot(span.x, span.y, span.z)).toBeCloseTo(Math.hypot(1000, 100), 0);
    expect(Math.abs(span.x * fieldUp.x + span.y * fieldUp.y + span.z * fieldUp.z)).toBeLessThan(1e-3);
    expect([cp.heightAbove, cp.heightBelow]).toEqual([3000, 1000]);
  });

  /** One checkpoint on a wall whose up runs along X (inside the same sideways field), crossed travelling along +Z. */
  const wallTrack = () => {
    const file = readKmpFile(kmp3D([0]));
    file.areas = [
      {
        shape: 0,
        type: 71,
        cameraIndex: 0xff,
        priority: 0,
        position: { x: 50000, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 90 },
        scale: { x: 1, y: 1, z: 1 },
        setting1: 1300,
        setting2: 0,
        routeIndex: 0,
        enemyPointIndex: 0,
        padding: 0,
      },
    ];
    file.checkpoints = [{ ...file.checkpoints[0], x1: 45000, z1: 0, x2: 45000, z2: 0, gate3d: { leftY: 500, rightY: -500, up: { x: 1, y: 0, z: 0 }, heightAbove: 3000, heightBelow: 1000 } }];
    return parseKmp(writeKmpFile(file));
  };

  it('seeds a checkpoint appended on a wall from the checkpoint before it, so travel along the wall crosses it', () => {
    const document = wallTrack();
    const drop = { x: 45000, y: 0, z: 2000 };
    expect(Math.abs(kmpGravityFieldUpAt(document, drop)!.x)).toBeGreaterThan(0.99);
    const cp = checkpoint(parseKmp(appendKmpCheckpoint(document, drop)), 1).checkpoint!;
    const effective = effectiveCheckpointGate(cp.left, cp.right, { up: cp.up!, heightAbove: cp.heightAbove!, heightBelow: cp.heightBelow! })!;
    expect(Math.abs(effective.up.x)).toBeGreaterThan(0.99);
    expect(Math.abs(cp.right.y - cp.left.y)).toBeCloseTo(1000, 0);
    expect(Math.abs(effective.normal.z)).toBeGreaterThan(0.99);
  });

  it('runs a line with no neighbour across a default travel direction square to up', () => {
    // Up along X: the line runs along Y, so the gate faces along Z (not Y, which no kart on the wall crosses).
    const wall = seedCheckpointGate({ x: 0, y: 0, z: 0 }, [], { x: 1, y: 0, z: 0 }, 1000);
    const wallGate = effectiveCheckpointGate(wall.left, wall.right, wall.gate)!;
    expect(Math.abs(wallGate.normal.z)).toBeGreaterThan(0.99);
    expect(Math.abs(wall.right.y - wall.left.y)).toBeCloseTo(1000, 6);
    // Flat ground keeps the usual +X line.
    const flat = seedCheckpointGate({ x: 0, y: 0, z: 0 }, [], null, 1000);
    expect([flat.left, flat.right]).toEqual([
      { x: -500, y: 0, z: 0 },
      { x: 500, y: 0, z: 0 },
    ]);
  });
});

describe('a CK3D block past the declared end of the file', () => {
  /** A valid block whose last byte lies one past the declared file size. */
  const hidden = () => {
    const bytes = kmp3D([0, 0]);
    const section = ckptSection(bytes);
    new DataView(bytes.buffer).setUint32(4, section.offset + 8 + 2 * 0x14 + 4 + 8 + 2 * 0x1c - 1, false);
    return parseKmp(bytes);
  };

  it('is reported and stays inactive through a structured save', () => {
    const document = hidden();
    expect(document.checkpoints3D).toBe(false);
    expect(document.warnings).toContain(HIDDEN_GATE_BLOCK_WARNING);
    const file = readKmpFile(document.original);
    expect(file.checkpoints3D).toBeFalsy();
    expect(file.warnings).toContain(HIDDEN_GATE_BLOCK_WARNING);
    const saved = parseKmp(writeKmpFile(file));
    expect(saved.checkpoints3D).toBe(false);
    expect(checkpoints(saved).map((c) => c.music)).toEqual([0, 0]);
  });

  it('stays inactive through raw edits that fix the declared size', () => {
    const document = hidden();
    expect(parseKmp(appendKmpCheckpoint(document, { x: 9000, y: 0, z: 0 })).checkpoints3D).toBe(false);
    expect(parseKmp(appendKmpGobj(document, 0x65, { x: 0, y: 0, z: 0 })).checkpoints3D).toBe(false);
  });

  it('stays inactive when 3D is turned on and off again', () => {
    const document = hidden();
    const restore = readKmpCheckpointLayout(document);
    const on = parseKmp(setKmpCheckpoints3D(document, true));
    expect(on.checkpoints3D).toBe(true);
    expect(parseKmp(setKmpCheckpoints3D(on, false, undefined, restore)).checkpoints3D).toBe(false);
    expect(parseKmp(setKmpCheckpoints3D(on, false)).checkpoints3D).toBe(false);
  });
});

describe('3D edits that change nothing in 3D', () => {
  it('keep a stored NaN height when an end moves flat', () => {
    const document = parseKmp(kmp3D([0, 0], NONE, [{ ...gate(0), leftY: Number.NaN }, gate(1)]));
    const left = checkpoint(document, 0).checkpoint!.left;
    const moved = patchKmpCheckpointEndpoint(document, checkpoint(document, 0), 'left', { ...left, x: left.x + 50 });
    expect(Number.isNaN(readKmpFile(moved).checkpoints[0].gate3d!.leftY)).toBe(true);
    const lifted = patchKmpCheckpointEndpoint(document, checkpoint(document, 0), 'left', { ...left, y: 30 });
    expect(readKmpFile(lifted).checkpoints[0].gate3d!.leftY).toBe(30);
  });

  it('turn 3D off and write no block once the last checkpoint is gone', () => {
    const file = readKmpFile(kmp3D([0]));
    const empty = setCheckpointGraph(file, deletePointAt(getCheckpointGraph(file), 0));
    expect(empty.checkpoints).toHaveLength(0);
    expect(empty.checkpoints3D).toBeFalsy();
    expect(ckptSection(writeKmpFile(empty)).data.length).toBe(0);
    // Even a model that still says 3D gets no block for no checkpoints.
    expect(ckptSection(writeKmpFile({ ...empty, checkpoints3D: true })).data.length).toBe(0);
  });
});

describe('seeding new 3D checkpoints', () => {
  const s = Math.SQRT1_2;
  /** A buildKmp checkpoint banked 45 degrees: its line rises 1000 from left to right. */
  const banked = (): CheckpointGate3D => ({ leftY: 0, rightY: 1000, up: { x: 0, y: s, z: -s }, heightAbove: 2500, heightBelow: 500 });
  const along = (left: { x: number; y: number; z: number }, right: { x: number; y: number; z: number }) => {
    const d = { x: right.x - left.x, y: right.y - left.y, z: right.z - left.z };
    const l = Math.hypot(d.x, d.y, d.z);
    return { x: d.x / l, y: d.y / l, z: d.z / l };
  };

  it('follows the banking of the gates it goes between, inserted in the viewport', () => {
    const document = parseKmp(kmp3D([0, 0, 0, 0], NONE, [banked(), banked(), banked(), banked()]));
    const after = parseKmp(insertKmpPathPoint(document, 'CKPT', 0, 1, { x: 1500, y: 500, z: 0 }));
    const cp = checkpoint(after, 2).checkpoint!;
    const dir = along(cp.left, cp.right);
    expect(dir.y).toBeCloseTo(s, 4);
    expect(dir.z).toBeCloseTo(s, 4);
    expect(cp.up!.y).toBeCloseTo(s, 4);
    expect(cp.up!.z).toBeCloseTo(-s, 4);
    expect([cp.heightAbove, cp.heightBelow]).toEqual([2500, 500]);
    expect(Math.abs(effectiveCheckpointGate(cp.left, cp.right, { up: cp.up!, heightAbove: 0, heightBelow: 0 })!.normal.x)).toBeCloseTo(1, 4);
  });

  it('follows the checkpoint a fork branches off', () => {
    const document = parseKmp(kmp3D([0, 0, 0], NONE, [banked(), banked(), banked()]));
    const forked = parseKmp(forkKmpPathPoint(document, 'CKPT', 0, 1, { x: 1500, y: 500, z: 3000 }));
    const cp = checkpoint(forked, 3).checkpoint!;
    expect(along(cp.left, cp.right).z).toBeCloseTo(s, 4);
    expect(cp.up!.z).toBeCloseTo(-s, 4);
  });

  it('turns the line across up instead of along it, and faces neighbours the way the game does', () => {
    const seed = seedCheckpointGate({ x: 0, y: 0, z: 0 }, [], { x: 1, y: 0, z: 0 }, 1000);
    expect(Math.abs(along(seed.left, seed.right).x)).toBeLessThan(1e-6);
    expect(effectiveCheckpointGate(seed.left, seed.right, seed.gate)).not.toBeNull();
    // Neighbours stored facing opposite ways are turned the same way before averaging.
    const a = { left: { x: 0, y: 0, z: -500 }, right: { x: 0, y: 0, z: 500 }, up: { x: 0, y: 1, z: 0 }, heightAbove: 0, heightBelow: 0 };
    const b = { ...a, left: { x: 1000, y: 0, z: 500 }, right: { x: 1000, y: 0, z: -500 } };
    const between = seedCheckpointGate({ x: 500, y: 0, z: 0 }, [a, b], null, 1000);
    expect(Math.abs(along(between.left, between.right).z)).toBeCloseTo(1, 6);
    expect(Math.abs(between.right.z - between.left.z)).toBeCloseTo(1000, 3);
  });

  it('turns an inherited line across the approach when its gate would face sideways to it', () => {
    // A wall with up along X: the end gate spans Z (facing along Y, the road ran along Y there),
    // and the road then turns to run along Z. Keeping the Z span would face the new gate along Y.
    const end = { left: { x: 0, y: 0, z: -500 }, right: { x: 0, y: 0, z: 500 }, up: { x: 1, y: 0, z: 0 }, heightAbove: 0, heightBelow: 0 };
    const seed = seedCheckpointGate({ x: 0, y: 0, z: 3000 }, [end], null, 1000);
    const gate = effectiveCheckpointGate(seed.left, seed.right, seed.gate)!;
    expect(Math.abs(gate.normal.z)).toBeGreaterThan(0.99);
    expect(Math.abs(seed.right.y - seed.left.y)).toBeCloseTo(1000, 3);
    // A gate that still faces the approach keeps the inherited line.
    const ahead = seedCheckpointGate({ x: 0, y: 3000, z: 0 }, [end], null, 1000);
    expect(Math.abs(along(ahead.left, ahead.right).z)).toBeCloseTo(1, 6);
  });

  it('turns a line that runs along the new up across the approach', () => {
    // Floor to wall along +Z: the floor gate's span (1000, 0, 10) is nearly along the wall's up (+X).
    const floor = { left: { x: -500, y: 0, z: -5 }, right: { x: 500, y: 0, z: 5 }, up: { x: 0, y: 1, z: 0 }, heightAbove: 0, heightBelow: 0 };
    const seed = seedCheckpointGate({ x: 0, y: 0, z: 3000 }, [floor], { x: 1, y: 0, z: 0 }, 1000);
    const gate = effectiveCheckpointGate(seed.left, seed.right, seed.gate)!;
    expect(Math.abs(gate.normal.z)).toBeGreaterThan(0.99);
  });

  it('points every branch start that pointed back at the old group end at the inserted end', () => {
    // After inserting N (2) at the end of A = [0, 1, 2], A forks to B = [3, 4] and C = [5, 6], and
    // both branch starts explicitly point back at the old end (1).
    const groups = [
      { start: 0, count: 3, prev: [], next: [1, 2] },
      { start: 3, count: 2, prev: [0], next: [] },
      { start: 5, count: 2, prev: [0], next: [] },
    ];
    const raw = [
      { prev: 0xff, next: 1 },
      { prev: 0, next: 2 },
      { prev: 1, next: 0xff },
      { prev: 1, next: 4 },
      { prev: 3, next: 0xff },
      { prev: 1, next: 6 },
      { prev: 5, next: 0xff },
    ];
    const out = spliceInsertedCheckpoint(raw, groups, 1, 2, 3, 'after');
    expect(out[3].prev).not.toBe(1);
    expect(out[5].prev).not.toBe(1);
    expect(resolveCheckpointLinks(3, out[3], out.length, groups).prev).toBe(2);
    expect(resolveCheckpointLinks(5, out[5], out.length, groups).prev).toBe(2);
  });

  it('points every group end that led to the old group start at the inserted start', () => {
    // A = [0, 1] and B = [2, 3] both join C; N (4) was inserted before C's old start (5), and both
    // group ends explicitly lead to it.
    const groups = [
      { start: 0, count: 2, prev: [], next: [2] },
      { start: 2, count: 2, prev: [], next: [2] },
      { start: 4, count: 3, prev: [0, 1], next: [] },
    ];
    const raw = [
      { prev: 0xff, next: 1 },
      { prev: 0, next: 5 },
      { prev: 0xff, next: 3 },
      { prev: 2, next: 5 },
      { prev: 0xff, next: 5 },
      { prev: 1, next: 6 },
      { prev: 5, next: 0xff },
    ];
    const out = spliceInsertedCheckpoint(raw, groups, 1, 4, 5, 'before');
    expect(resolveCheckpointLinks(1, out[1], out.length, groups).next).toBe(4);
    expect(resolveCheckpointLinks(3, out[3], out.length, groups).next).toBe(4);
  });

  it('takes the inspector neighbour through the links, not the next record in the file', () => {
    const file = readKmpFile(splitKmpPathGroup(parseKmp(buildKmp(4)), 'CKPT', 0, 1));
    expect(linkedCheckpoint(file.checkpoints, file.checkpointGroups, 1, 'after')).toBe(2);
    // Unlinked groups: the last gate of the first has no neighbour after it.
    const groups = file.checkpointGroups.map((group) => ({ ...group, prev: group.prev.map(() => 0xff), next: group.next.map(() => 0xff) }));
    expect(linkedCheckpoint(file.checkpoints, groups, 1, 'after')).toBeNull();
    expect(linkedCheckpoint(file.checkpoints, groups, 2, 'before')).toBeNull();
    // An explicit raw link wins.
    const explicit = file.checkpoints.map((c, i) => (i === 1 ? { ...c, next: 3 } : c));
    expect(linkedCheckpoint(explicit, groups, 1, 'after')).toBe(3);
  });
});

describe('checkpointLinkLosesDrivers follows CheckSector', () => {
  it('flags gates that cross over the road, where the game skips the link', () => {
    const a = orientedCheckpointGate({ x: 0, y: -100, z: 0 }, { x: 0, y: 100, z: 0 }, { up: { x: 1, y: 0, z: 0 }, heightAbove: 0, heightBelow: 0 }, { x: 0, y: 0, z: 1 })!;
    const b = orientedCheckpointGate({ x: 0, y: 0, z: 0.9 }, { x: 0, y: 0, z: 1.1 }, { up: { x: 0, y: 1, z: 0 }, heightAbove: 0, heightBelow: 0 }, null, { x: 0, y: 0, z: 0 })!;
    expect(checkpointLinkLosesDrivers(a, b)).toBe(true);
  });
});

describe('snapping right next to a surface', () => {
  const flat = (y: number): KclTriangle => ({
    a: { x: -1000, y, z: -1000 },
    b: { x: 1000, y, z: -1000 },
    c: { x: -1000, y, z: 1000 },
    flag: 0,
    typeName: kclFlagName(0),
    normal: { x: 0, y: 1, z: 0 },
    prismIndex: 0,
  });

  it('takes the nearest surface, also one within a unit of the end', () => {
    const close: KclMesh = { warnings: [], triangles: [flat(-0.9), flat(0.1), flat(0.9)] };
    expect(snapGateEndHeight(close, { x: -500, y: 0, z: -500 })).toBeCloseTo(0.1, 4);
    expect(snapGateEndHeight(close, { x: -500, y: 0.1, z: -500 })).toBeCloseTo(0.1, 4);
    expect(snapGateEndHeight(close, { x: -500, y: -0.6, z: -500 })).toBeCloseTo(-0.9, 4);
  });
});
