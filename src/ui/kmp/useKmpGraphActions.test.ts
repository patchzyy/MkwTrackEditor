import { describe, expect, it } from 'vitest';
import { linkedCheckpoint } from '../../lib/checkpoint3d';
import { appendKmpCheckpoint, insertKmpPathPoint, parseKmp } from '../../lib/kmp';
import { createCheckpoint, checkpointLinkBytes, getCheckpointGraph, reverseCheckpointPath, setCheckpointGraph, splitGroupAtPoint } from '../../lib/kmpGraph';
import { createEmptyKmpFile, readKmpFile, writeKmpFile, type KmpFile } from '../../lib/kmpFile';
import { insertCheckpointPoint } from './useKmpGraphActions';

/** Four checkpoints A, B, C, D stored in that order in one group. */
function fourCheckpoints(): KmpFile {
  let kmp = parseKmp(writeKmpFile(createEmptyKmpFile()));
  for (let i = 0; i < 4; i++) kmp = parseKmp(appendKmpCheckpoint(kmp, { x: i * 1000, y: 0, z: 0 }));
  const file = readKmpFile(kmp.original);
  expect(file.checkpointGroups).toHaveLength(1);
  return file;
}

/** The same four checkpoints, explicitly linked A -> C -> B -> D. */
function crossLinked(): KmpFile {
  const file = fourCheckpoints();
  const links = [
    { prev: 0xff, next: 2 },
    { prev: 2, next: 3 },
    { prev: 0, next: 1 },
    { prev: 1, next: 0xff },
  ];
  return { ...file, checkpoints: file.checkpoints.map((checkpoint, i) => ({ ...checkpoint, ...links[i] })) };
}

/** The checkpoint indices the game visits from `start`, following the links that way. */
function walk(file: KmpFile, start: number, where: 'before' | 'after'): number[] {
  const order = [start];
  let at = linkedCheckpoint(file.checkpoints, file.checkpointGroups, start, where);
  while (at !== null && order.length <= file.checkpoints.length) {
    order.push(at);
    at = linkedCheckpoint(file.checkpoints, file.checkpointGroups, at, where);
  }
  return order;
}

const newCheckpoint = () => createCheckpoint({ x: 500, y: 0, z: -500 }, { x: 500, y: 0, z: 500 });

describe('inserting a checkpoint splits the game link it goes into', () => {
  it('routes an explicit link through a checkpoint inserted after its start (graph edit)', () => {
    // After A: new checkpoint stored at 1, so B, C, D move to 2, 3, 4.
    const out = insertCheckpointPoint(crossLinked(), 0, 0, newCheckpoint(), 'after');
    expect(walk(out, 0, 'after')).toEqual([0, 1, 3, 2, 4]);
    expect(walk(out, 4, 'before')).toEqual([4, 2, 3, 1, 0]);
  });

  it('routes an explicit link through a checkpoint inserted before its end (graph edit)', () => {
    // Before C (stored at 2): A is linked to C, so the new one goes between A and C.
    const out = insertCheckpointPoint(crossLinked(), 0, 2, newCheckpoint(), 'before');
    expect(walk(out, 0, 'after')).toEqual([0, 2, 3, 1, 4]);
    expect(walk(out, 4, 'before')).toEqual([4, 1, 3, 2, 0]);
  });

  it('routes an explicit link through a checkpoint inserted after its start (byte edit)', () => {
    const out = readKmpFile(insertKmpPathPoint(parseKmp(writeKmpFile(crossLinked())), 'CKPT', 0, 0, { x: 500, y: 0, z: 0 }));
    expect(walk(out, 0, 'after')).toEqual([0, 1, 3, 2, 4]);
    expect(walk(out, 4, 'before')).toEqual([4, 2, 3, 1, 0]);
  });

  it('leaves standard links standard', () => {
    const graph = insertCheckpointPoint(fourCheckpoints(), 0, 1, newCheckpoint(), 'after');
    const bytes = readKmpFile(insertKmpPathPoint(parseKmp(writeKmpFile(fourCheckpoints())), 'CKPT', 0, 1, { x: 1500, y: 0, z: 0 }));
    for (const file of [graph, bytes]) {
      expect(file.checkpoints).toHaveLength(5);
      file.checkpoints.forEach((checkpoint, i) => expect({ prev: checkpoint.prev, next: checkpoint.next }).toEqual(checkpointLinkBytes(i, file.checkpointGroups)));
    }
  });
});

describe('reversing a checkpoint path', () => {
  /** Groups A = [0, 1] -> B = [2, 3], with A's last checkpoint explicitly linked to B's first. */
  function explicitAcrossGroups(): KmpFile {
    const file = fourCheckpoints();
    const split = setCheckpointGraph(file, splitGroupAtPoint(getCheckpointGraph(file), 0, 2));
    expect(split.checkpointGroups.map((group) => [group.start, group.length])).toEqual([
      [0, 2],
      [2, 2],
    ]);
    const links = [{}, { next: 2 }, { prev: 1 }, {}];
    return { ...split, checkpoints: split.checkpoints.map((checkpoint, i) => ({ ...checkpoint, ...links[i] })) };
  }
  const standardLinks = (file: KmpFile) =>
    file.checkpoints.forEach((checkpoint, i) => expect({ prev: checkpoint.prev, next: checkpoint.next }, `checkpoint ${i}`).toEqual(checkpointLinkBytes(i, file.checkpointGroups)));

  it('gives a reversed group standard links instead of carrying its explicit links along', () => {
    const before = explicitAcrossGroups();
    const out = reverseCheckpointPath(before, 0);
    // A's old last checkpoint is now its first, and leads on through A.
    expect(out.checkpoints[0]).toMatchObject({ x1: before.checkpoints[1].x1 });
    expect(walk(out, 0, 'after')).toEqual([0, 1]);
    standardLinks(out);
  });

  it('gives the whole reversed path standard links', () => {
    standardLinks(reverseCheckpointPath(explicitAcrossGroups(), null));
  });

  it('keeps explicit links that do not touch the reversed group', () => {
    const before = explicitAcrossGroups();
    // B's first checkpoint: B gains no prev connection when A is reversed (B -> A is a next).
    const out = reverseCheckpointPath({ ...before, checkpoints: before.checkpoints.map((checkpoint, i) => (i === 2 ? { ...checkpoint, prev: 3 } : checkpoint)) }, 0);
    expect(out.checkpoints[2].prev).toBe(3);
  });

  it('resets an explicit link at a boundary that gained a connection, so the game takes it', () => {
    // A = [0], B = [1], C = [2], D = [3] in a line, C's last checkpoint explicitly linked to D.
    const file = fourCheckpoints();
    const graph = getCheckpointGraph(file);
    const split = setCheckpointGraph(file, splitGroupAtPoint(splitGroupAtPoint(splitGroupAtPoint(graph, 0, 1), 1, 1), 2, 1));
    expect(split.checkpointGroups.map((group) => [group.start, group.length, group.next.filter((link) => link !== 0xff)])).toEqual([
      [0, 1, [1]],
      [1, 1, [2]],
      [2, 1, [3]],
      [3, 1, []],
    ]);
    const before = { ...split, checkpoints: split.checkpoints.map((checkpoint, i) => (i === 2 ? { ...checkpoint, next: 3 } : i === 3 ? { ...checkpoint, prev: 2 } : checkpoint)) };
    const out = reverseCheckpointPath(before, 1);
    expect(out.checkpointGroups[2].next).toEqual(expect.arrayContaining([1]));
    // C -> B gained: C's last next goes back to standard (0xFF, so the game follows CKPH, which
    // now includes B); D's explicit prev, on a side that gained nothing, stays.
    expect(out.checkpoints[2].next).toBe(0xff);
    expect(out.checkpoints[3].prev).toBe(2);
  });
});
