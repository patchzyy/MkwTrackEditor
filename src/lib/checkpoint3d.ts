import type { KmpCheckpoint, KmpPathGroup, Vec3 } from './kmpFile';
import type { KmpDocument, KmpEntity } from './kmp';
import { raycastDown, raycastMesh, type KclMesh } from './kcl';

/**
 * Retro Rewind's CKPT trailer: with the CKPT header flag set to 0x5252 ('RR') the vanilla
 * entries are followed by one checkpoint-music action byte per checkpoint, padding to a
 * multiple of 4 (normally zero), and optionally a 'CK3D' block that makes every checkpoint a
 * 3D gate:
 *
 *   u32 'CK3D', u16 version (1), u16 count (== CKPT count, 1..256),
 *   count * { f32 leftY, rightY, upX, upY, upZ, heightAbove, heightBelow }
 *
 * X/Z of the left/right points stay in the vanilla entries. Heights <= 0 mean "unlimited".
 * The game (rr-pulsar MusicProgression.cpp) reads the music bytes whenever the flag is 'RR',
 * whatever follows them; it reads the block (Checkpoint3D.cpp FindBlock) only when it fits
 * before the next section and the end of the file.
 */
export const RR_CHECKPOINT_FLAG = 0x5252;
export const CK3D_MAGIC = 0x434b3344;
export const CK3D_VERSION = 1;
export const CK3D_HEADER_SIZE = 8;
export const CK3D_ENTRY_SIZE = 0x1c;
/** The game ignores the block on tracks with more checkpoints than this. */
export const CK3D_MAX_CHECKPOINTS = 256;
export const DEFAULT_GATE_HEIGHT_ABOVE = 3000;
export const DEFAULT_GATE_HEIGHT_BELOW = 1000;
export const WORLD_UP: Vec3 = { x: 0, y: 1, z: 0 };

export interface CheckpointGate3D {
  leftY: number;
  rightY: number;
  /** Away from the driving surface. Need not be normalised; zero/NaN means (0, 1, 0). */
  up: Vec3;
  heightAbove: number;
  heightBelow: number;
}

export interface CheckpointTrailer {
  /** One music action byte per checkpoint (0 = none). */
  music: number[];
  /**
   * The bytes between the music bytes and the next 4-byte boundary, as found: normally zero,
   * shorter when the section ends early. Written back as they are while the layout is unchanged.
   */
  padding: Uint8Array;
  /** One gate per checkpoint when the CK3D block is present, else null. */
  gates: CheckpointGate3D[] | null;
  /** Bytes after the recognised data, kept unchanged. */
  rest: Uint8Array;
}

/** Bytes after the music array up to 4-byte alignment; CKPT entries are 4-aligned, so only the count matters. */
export function checkpointMusicPadding(count: number): number {
  return (4 - (count % 4)) % 4;
}

/**
 * Reads the bytes that follow the `count` CKPT entries. Returns null when the flag is not 'RR'
 * or the music bytes don't fit (the bytes are then opaque and must be kept as they are).
 * `visibleLength` is how much of `tail` the game can see: up to the next section and the
 * declared end of the file. The CK3D block must fit inside it.
 */
export function readCheckpointTrailer(tail: Uint8Array, count: number, flag: number, visibleLength = tail.length): CheckpointTrailer | null {
  if (flag !== RR_CHECKPOINT_FLAG || tail.length < count) return null;
  const music = Array.from(tail.subarray(0, count));
  const blockAt = count + checkpointMusicPadding(count);
  const padding = tail.slice(count, Math.min(blockAt, tail.length));
  const gates = readGateBlock(tail, count, blockAt, Math.min(visibleLength, tail.length));
  const cursor = gates ? blockAt + CK3D_HEADER_SIZE + count * CK3D_ENTRY_SIZE : count + padding.length;
  return { music, padding, gates, rest: tail.slice(cursor) };
}

function readGateBlock(tail: Uint8Array, count: number, at: number, visible: number): CheckpointGate3D[] | null {
  if (count < 1 || count > CK3D_MAX_CHECKPOINTS || at + CK3D_HEADER_SIZE > visible) return null;
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  if (view.getUint32(at, false) !== CK3D_MAGIC || view.getUint16(at + 4, false) !== CK3D_VERSION || view.getUint16(at + 6, false) !== count) return null;
  if (at + CK3D_HEADER_SIZE + count * CK3D_ENTRY_SIZE > visible) return null;
  const gates: CheckpointGate3D[] = [];
  for (let i = 0; i < count; i++) {
    const entry = at + CK3D_HEADER_SIZE + i * CK3D_ENTRY_SIZE;
    gates.push({
      leftY: view.getFloat32(entry, false),
      rightY: view.getFloat32(entry + 4, false),
      up: { x: view.getFloat32(entry + 8, false), y: view.getFloat32(entry + 12, false), z: view.getFloat32(entry + 16, false) },
      heightAbove: view.getFloat32(entry + 20, false),
      heightBelow: view.getFloat32(entry + 24, false),
    });
  }
  return gates;
}

/**
 * Writes music, padding, the CK3D block and the rest. The padding is written as stored, padded
 * with zeros up to the boundary whenever a block or other bytes follow it.
 */
export function writeCheckpointTrailer(trailer: CheckpointTrailer): Uint8Array {
  const count = trailer.music.length;
  const fullPadding = checkpointMusicPadding(count);
  const paddingSize = trailer.gates || trailer.rest.length > 0 ? fullPadding : Math.min(trailer.padding.length, fullPadding);
  const musicSize = count + paddingSize;
  const gateSize = trailer.gates ? CK3D_HEADER_SIZE + count * CK3D_ENTRY_SIZE : 0;
  const out = new Uint8Array(musicSize + gateSize + trailer.rest.length);
  const view = new DataView(out.buffer);
  trailer.music.forEach((value, i) => (out[i] = value & 0xff));
  for (let i = 0; i < paddingSize; i++) out[count + i] = trailer.padding[i] ?? 0;
  if (trailer.gates) {
    view.setUint32(musicSize, CK3D_MAGIC, false);
    view.setUint16(musicSize + 4, CK3D_VERSION, false);
    view.setUint16(musicSize + 6, count, false);
    for (let i = 0; i < count; i++) {
      const gate = trailer.gates[i] ?? defaultCheckpointGate(0, 0);
      const at = musicSize + CK3D_HEADER_SIZE + i * CK3D_ENTRY_SIZE;
      view.setFloat32(at, gate.leftY, false);
      view.setFloat32(at + 4, gate.rightY, false);
      view.setFloat32(at + 8, gate.up.x, false);
      view.setFloat32(at + 12, gate.up.y, false);
      view.setFloat32(at + 16, gate.up.z, false);
      view.setFloat32(at + 20, gate.heightAbove, false);
      view.setFloat32(at + 24, gate.heightBelow, false);
    }
  }
  out.set(trailer.rest, musicSize + gateSize);
  return out;
}

/** True when `bytes` start like a CK3D block: an inactive (stale) block when found after the music. */
export function startsWithGateBlock(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, false) === CK3D_MAGIC;
}

export const STALE_GATE_BLOCK_WARNING =
  "CKPT: an inactive 'CK3D' block (wrong count, version or size) follows the checkpoint music bytes. The game ignores it; it is dropped when checkpoints are added, removed or reordered.";

/**
 * The opaque bytes to keep after the trailer once its layout changes (checkpoints added,
 * removed or reordered, or the CK3D block removed). A suffix that starts with the CK3D magic is
 * a stale 3D block: it is the only kind of suffix that could read as an active block at its
 * new place, so it is dropped. Anything else is kept.
 */
export function relaidCheckpointSuffix(rest: Uint8Array): Uint8Array {
  return startsWithGateBlock(rest) ? new Uint8Array(0) : rest;
}

export const HIDDEN_GATE_BLOCK_WARNING =
  "CKPT: a 'CK3D' block runs past the declared end of the file, so the game ignores it and the checkpoints are 2D. It is dropped whenever the file is rewritten (which fixes the declared size), so it never turns on.";

/**
 * True when the trailer's CK3D block would be read if the game could see all of `tail`, but
 * isn't within `visibleLength` (it runs past the declared end of the file).
 */
export function gateBlockHidden(tail: Uint8Array, count: number, flag: number, visibleLength: number): boolean {
  return !readCheckpointTrailer(tail, count, flag, visibleLength)?.gates && !!readCheckpointTrailer(tail, count, flag)?.gates;
}

/**
 * `tail` (the bytes after the CKPT entries, all visible to the game) without a CK3D block the
 * game would read. Writers that keep a track 2D run their output through this, so a block the
 * game ignored before (one past the old declared file end) can't turn active.
 */
export function withoutActiveGateBlock(tail: Uint8Array, count: number, flag: number): Uint8Array {
  const trailer = readCheckpointTrailer(tail, count, flag);
  if (!trailer?.gates) return tail;
  return writeCheckpointTrailer({ ...trailer, gates: null, rest: relaidCheckpointSuffix(trailer.rest) });
}

export function defaultCheckpointGate(leftY: number, rightY: number, up: Vec3 = WORLD_UP): CheckpointGate3D {
  return { leftY, rightY, up: { ...up }, heightAbove: DEFAULT_GATE_HEIGHT_ABOVE, heightBelow: DEFAULT_GATE_HEIGHT_BELOW };
}

// ---------------------------------------------------------------------------
// What the game makes of a gate (Checkpoint3D.cpp BuildGates)
// ---------------------------------------------------------------------------

/** Gate end height as the game reads it: NaN/inf count as 0. */
export function effectiveGateHeight(y: number): number {
  return Number.isFinite(y) ? y : 0;
}

/** Height band limit as the game reads it: 0 (= unlimited) unless finite and > 0. */
export function effectiveGateBand(height: number): number {
  return height > 0 && Number.isFinite(height) ? height : 0;
}

function normalizeOrNull(v: Vec3): Vec3 | null {
  const sq = v.x * v.x + v.y * v.y + v.z * v.z;
  if (!(sq > 1e-12)) return null;
  const inv = 1 / Math.sqrt(sq);
  return { x: v.x * inv, y: v.y * inv, z: v.z * inv };
}

/**
 * The up vector the game uses: scaled by its largest component, then normalised, so
 * (1e-8, 0, 0) and (1e20, 0, 0) both give +X. Zero/NaN/inf fall back to (0, 1, 0).
 */
export function normalizeGateUp(up: Vec3): Vec3 {
  if (!Number.isFinite(up.x) || !Number.isFinite(up.y) || !Number.isFinite(up.z)) return { ...WORLD_UP };
  const big = Math.max(Math.abs(up.x), Math.abs(up.y), Math.abs(up.z));
  if (big === 0) return { ...WORLD_UP };
  return normalizeOrNull({ x: up.x / big, y: up.y / big, z: up.z / big }) ?? { ...WORLD_UP };
}

export interface EffectiveCheckpointGate {
  left: Vec3;
  right: Vec3;
  /** Unit up; (0, 1, 0) when the stored up runs along the left-right line. */
  up: Vec3;
  /** cross(up, right - left), normalised, before facing it towards the next checkpoint. */
  normal: Vec3;
  /** 0 = unlimited. */
  above: number;
  below: number;
}

/**
 * The gate the game builds from a checkpoint, or null when it builds none (the line has no
 * length, or it runs along up and along +Y).
 */
export function effectiveCheckpointGate(left: Vec3, right: Vec3, gate: Pick<CheckpointGate3D, 'up' | 'heightAbove' | 'heightBelow'>): EffectiveCheckpointGate | null {
  const l = { x: left.x, y: effectiveGateHeight(left.y), z: left.z };
  const r = { x: right.x, y: effectiveGateHeight(right.y), z: right.z };
  const d = { x: r.x - l.x, y: r.y - l.y, z: r.z - l.z };
  const crossUp = (n: Vec3) => normalizeOrNull({ x: n.y * d.z - n.z * d.y, y: n.z * d.x - n.x * d.z, z: n.x * d.y - n.y * d.x });
  let up = normalizeGateUp(gate.up);
  let normal = crossUp(up);
  if (!normal) {
    up = { ...WORLD_UP };
    normal = crossUp(up);
  }
  if (!normal) return null;
  return { left: l, right: r, up, normal, above: effectiveGateBand(gate.heightAbove), below: effectiveGateBand(gate.heightBelow) };
}

/** Midpoint of the left-right line with the game's heights. */
export function effectiveGateMidpoint(left: Vec3, right: Vec3): Vec3 {
  return { x: (left.x + right.x) / 2, y: (effectiveGateHeight(left.y) + effectiveGateHeight(right.y)) / 2, z: (left.z + right.z) / 2 };
}

/**
 * Driving direction through a gate: cross(up, right - left), the vanilla convention (for
 * up = +Y it is vanilla's checkpoint direction). Like the game, it is flipped to face the next
 * checkpoint's midpoint, or, with no next checkpoint, to point away from the previous one.
 * Null when the game builds no gate.
 */
export function checkpointGateForward(left: Vec3, right: Vec3, up: Vec3, next?: Vec3 | null, prev?: Vec3 | null): Vec3 | null {
  const gate = effectiveCheckpointGate(left, right, { up, heightAbove: 0, heightBelow: 0 });
  if (!gate) return null;
  const mid = effectiveGateMidpoint(left, right);
  const dir = next ? { x: next.x - mid.x, y: next.y - mid.y, z: next.z - mid.z } : prev ? { x: mid.x - prev.x, y: mid.y - prev.y, z: mid.z - prev.z } : null;
  const n = gate.normal;
  if (dir && n.x * dir.x + n.y * dir.y + n.z * dir.z < 0) return { x: -n.x, y: -n.y, z: -n.z };
  return n;
}

/**
 * Corners of the gate rectangle for display: the left-right line extended `-below` to
 * `+above` along the game's up. Unlimited heights are drawn `displayExtent` long. Null when
 * the game builds no gate. Order: left-bottom, right-bottom, right-top, left-top.
 */
export function checkpointGateCorners(left: Vec3, right: Vec3, gate: Pick<CheckpointGate3D, 'up' | 'heightAbove' | 'heightBelow'>, displayExtent: number): [Vec3, Vec3, Vec3, Vec3] | null {
  const effective = effectiveCheckpointGate(left, right, gate);
  if (!effective) return null;
  const n = effective.up;
  const above = effective.above || displayExtent;
  const below = effective.below || displayExtent;
  const along = (p: Vec3, t: number): Vec3 => ({ x: p.x + n.x * t, y: p.y + n.y * t, z: p.z + n.z * t });
  return [along(effective.left, -below), along(effective.right, -below), along(effective.right, above), along(effective.left, above)];
}

// ---------------------------------------------------------------------------
// Checkpoint links as the game resolves them (MapdataCheckPoint::initCheckpointLinks)
// ---------------------------------------------------------------------------

export interface CheckpointLinkGroup {
  start: number;
  count: number;
  /** CKPH prev/next group links in file order, 0xFF entries left out. */
  prev: readonly number[];
  next: readonly number[];
}

/**
 * The checkpoints the game links `index` to first (holder.next[0] / prevHolders[0]): the raw
 * CKPT next/prev byte when it isn't 0xFF, otherwise the first CKPH group that contains the
 * checkpoint and its first next group's start (or first prev group's last checkpoint).
 * Null where the game ends up with no checkpoint.
 */
export function resolveCheckpointLinks(index: number, raw: { prev: number; next: number }, count: number, groups: readonly CheckpointLinkGroup[]): { next: number | null; prev: number | null } {
  const inRange = (value: number) => (value >= 0 && value < count ? value : null);
  const group = groups.find((candidate) => index >= candidate.start && index <= ((candidate.start + candidate.count - 1) & 0xff));
  const nextGroup = group && group.next.length > 0 ? groups[group.next[0]] : undefined;
  const prevGroup = group && group.prev.length > 0 ? groups[group.prev[0]] : undefined;
  return {
    next: raw.next !== 0xff ? inRange(raw.next) : nextGroup ? inRange(nextGroup.start) : null,
    prev: raw.prev !== 0xff ? inRange(raw.prev) : prevGroup ? inRange((prevGroup.start + prevGroup.count - 1) & 0xff) : null,
  };
}

// ---------------------------------------------------------------------------
// Links the game's left/right test can't follow
// ---------------------------------------------------------------------------

/** A gate as the game uses it: left/right swapped where needed so `normal` faces the next checkpoint. */
export interface OrientedCheckpointGate {
  left: Vec3;
  right: Vec3;
  up: Vec3;
  normal: Vec3;
}

export function orientedCheckpointGate(
  left: Vec3,
  right: Vec3,
  gate: Pick<CheckpointGate3D, 'up' | 'heightAbove' | 'heightBelow'>,
  next?: Vec3 | null,
  prev?: Vec3 | null,
): OrientedCheckpointGate | null {
  const effective = effectiveCheckpointGate(left, right, gate);
  const forward = checkpointGateForward(left, right, gate.up, next, prev);
  if (!effective || !forward) return null;
  const flipped = dot(forward, effective.normal) < 0;
  return { left: flipped ? effective.right : effective.left, right: flipped ? effective.left : effective.right, up: effective.up, normal: forward };
}

const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });

/**
 * The game keeps a driver between a link's side walls with a fixed winding (rr-pulsar
 * Checkpoint3D.cpp InsideSide): dot(cross(Lb - La, up), pos - La) >= 0 and
 * dot(cross(Rb - Ra, up), pos - Ra) <= 0, with up interpolated at the driver's ratio through the
 * link. When two neighbouring checkpoints differ hugely (lots of roll plus a big width change)
 * that cuts off road that's really there. This runs the rule on 9 spots along the link's centre
 * line (10 units above the road) and reports whether any of them fails.
 */
export function checkpointLinkLosesDrivers(a: OrientedCheckpointGate, b: OrientedCheckpointGate): boolean {
  const upAt = (t: number) => normalizeOrNull(lerp(a.up, b.up, t)) ?? a.up;
  for (let k = 1; k < 10; k++) {
    const t = k / 10;
    const lift = upAt(t);
    const centre = lerp(lerp(a.left, a.right, 0.5), lerp(b.left, b.right, 0.5), t);
    const pos = { x: centre.x + lift.x * 10, y: centre.y + lift.y * 10, z: centre.z + lift.z * 10 };
    // The ratio the game works out at this spot (CheckSector)
    const d0 = dot(sub(pos, a.left), a.normal);
    const d1 = dot(sub(pos, b.left), b.normal);
    const denom = d0 - d1;
    let ratio = denom !== 0 ? d0 / denom : d0 < 0 ? -1 : d0 > 0 ? 2 : 0;
    if (d0 < 0 && d1 < 0 && ratio >= 0) ratio = -1;
    if (d0 > 0 && d1 > 0 && ratio <= 1) ratio = 2;
    // In range but behind the first gate or past the second: the gates cross over the road
    // here, and the game skips the link.
    if (ratio >= 0 && ratio <= 1 && (d0 < 0 || d1 > 0)) return true;
    const up = upAt(Math.min(1, Math.max(0, ratio)));
    const insideLeft = dot(cross(sub(b.left, a.left), up), sub(pos, a.left)) >= 0;
    const insideRight = dot(cross(sub(b.right, a.right), up), sub(pos, a.right)) <= 0;
    if (!insideLeft || !insideRight) return true;
  }
  return false;
}

export function checkpointLinkGroups(kmp: KmpDocument): CheckpointLinkGroup[] {
  return (kmp.pathGraphs.find((candidate) => candidate.pointSection === 'CKPT')?.groups ?? []).map((group) => ({
    start: group.startIndex,
    count: group.pointCount,
    prev: group.prevGroups,
    next: group.nextGroups,
  }));
}

/**
 * The checkpoint a structured KMP's checkpoint `index` links to before or after it, as the
 * game resolves the links (resolveCheckpointLinks), or null.
 */
export function linkedCheckpoint(checkpoints: readonly KmpCheckpoint[], groups: readonly KmpPathGroup[], index: number, where: 'before' | 'after'): number | null {
  const checkpoint = checkpoints[index];
  if (!checkpoint) return null;
  const linkGroups = groups.map((group) => ({
    start: group.start,
    count: group.length,
    prev: group.prev.filter((link) => link !== 0xff),
    next: group.next.filter((link) => link !== 0xff),
  }));
  const links = resolveCheckpointLinks(index, checkpoint, checkpoints.length, linkGroups);
  return where === 'before' ? links.prev : links.next;
}

/**
 * The links a checkpoint can be inserted into from the viewport, in group `groupStart` ..
 * `groupStart + groupCount - 1`: each checkpoint to the one the game links it to next
 * (resolveCheckpointLinks), when that one is in the same group. Inserting "after" `from` splices
 * exactly that link (insertKmpPathPoint), so the snapped spot and the spliced link agree. With
 * standard links this is every stored neighbour pair, as before.
 */
export function checkpointInsertLinks(kmp: KmpDocument, groupStart: number, groupCount: number): { from: number; to: number }[] {
  const checkpoints = kmp.entities.filter((candidate) => candidate.section === 'CKPT' && candidate.checkpoint);
  const byIndex = new Map(checkpoints.map((candidate) => [candidate.index, candidate]));
  const groups = checkpointLinkGroups(kmp);
  const inGroup = (index: number | null): index is number => index !== null && index >= groupStart && index < groupStart + groupCount;
  const links: { from: number; to: number }[] = [];
  for (let from = groupStart; from < groupStart + groupCount; from++) {
    const checkpoint = byIndex.get(from)?.checkpoint;
    if (!checkpoint) continue;
    const to = resolveCheckpointLinks(from, checkpoint, checkpoints.length, groups).next;
    if (inGroup(to) && to !== from) links.push({ from, to });
  }
  return links;
}

/**
 * Routes the game link a newly inserted checkpoint splits through it: `from` -> `inserted` ->
 * `to` (indices after the insert; `from`/`to` null at a path end). The insert went `where` of
 * its anchor (`from` for 'after', `to` for 'before'): the anchor's link always moves to the new
 * checkpoint, the other end's back link only when it pointed at the anchor. Only bytes whose
 * resolved link (resolveCheckpointLinks) differs are rewritten, so standard links stay standard
 * and unrelated explicit links are untouched. Returns the updated raw bytes.
 */
export function spliceInsertedCheckpoint(
  raw: readonly { prev: number; next: number }[],
  groups: readonly CheckpointLinkGroup[],
  from: number | null,
  inserted: number,
  to: number | null,
  where: 'before' | 'after',
): { prev: number; next: number }[] {
  const out = raw.map((links) => ({ prev: links.prev, next: links.next }));
  const resolved = (index: number) => resolveCheckpointLinks(index, raw[index], raw.length, groups);
  const set = (index: number, field: 'prev' | 'next', target: number | null) => {
    if (out[index] && resolved(index)[field] !== target) out[index][field] = target ?? 0xff;
  };
  if (from !== null && (where === 'after' || resolved(from).next === to)) set(from, 'next', inserted);
  if (to !== null && (where === 'before' || resolved(to).prev === from)) set(to, 'prev', inserted);
  set(inserted, 'prev', from);
  set(inserted, 'next', to);
  // Inserted as the new end of a group that forks: every branch start that pointed back at the
  // old end now points back at the new one (not just `to`).
  const group = groups.find((candidate) => inserted >= candidate.start && inserted < candidate.start + candidate.count);
  if (from !== null && group && inserted === group.start + group.count - 1) {
    for (const link of group.next) {
      const start = groups[link]?.start;
      if (start !== undefined && start !== inserted && resolved(start).prev === from) set(start, 'prev', inserted);
    }
  }
  // Same at a group start several groups join into: every group end that led to the old start
  // now leads to the inserted one (not just `from`).
  if (to !== null && group && inserted === group.start) {
    for (const link of group.prev) {
      const before = groups[link];
      const end = before ? before.start + before.count - 1 : undefined;
      if (end !== undefined && end !== inserted && resolved(end).next === to) set(end, 'next', inserted);
    }
  }
  return out;
}

/**
 * Indices of the checkpoints `entity` links to where the game can lose drivers on the way (see
 * checkpointLinkLosesDrivers). Empty for 2D checkpoints. Follows every link the game builds:
 * the raw CKPT next byte, or at a group end every next group's first checkpoint.
 */
export function checkpointLinkWarnings(kmp: KmpDocument, entity: KmpEntity): number[] {
  const checkpoints = kmp.entities.filter((candidate) => candidate.section === 'CKPT' && candidate.checkpoint);
  const byIndex = new Map(checkpoints.map((candidate) => [candidate.index, candidate]));
  const groups = checkpointLinkGroups(kmp);
  const centre = (index: number | null) => {
    const found = index === null ? undefined : byIndex.get(index);
    return found ? effectiveGateMidpoint(found.checkpoint!.left, found.checkpoint!.right) : null;
  };
  const gateOf = (candidate: KmpEntity | undefined): OrientedCheckpointGate | null => {
    const cp = candidate?.checkpoint;
    if (!candidate || !cp || !cp.up || cp.heightAbove === undefined || cp.heightBelow === undefined) return null;
    const links = resolveCheckpointLinks(candidate.index, cp, checkpoints.length, groups);
    return orientedCheckpointGate(cp.left, cp.right, { up: cp.up, heightAbove: cp.heightAbove, heightBelow: cp.heightBelow }, centre(links.next), centre(links.prev));
  };

  const from = gateOf(entity);
  const cp = entity.checkpoint;
  if (!from || !cp) return [];
  let targets: number[];
  if (cp.next !== 0xff) {
    targets = [cp.next];
  } else {
    const group = groups.find((candidate) => entity.index >= candidate.start && entity.index <= ((candidate.start + candidate.count - 1) & 0xff));
    targets = (group?.next ?? []).map((link) => groups[link]?.start).filter((start): start is number => start !== undefined);
  }
  return targets.filter((index) => {
    const to = gateOf(byIndex.get(index));
    return to !== null && checkpointLinkLosesDrivers(from, to);
  });
}

// ---------------------------------------------------------------------------
// Seeding new checkpoints
// ---------------------------------------------------------------------------

/** An existing 3D checkpoint a new one is seeded from (stored heights; NaN reads as 0). */
export interface CheckpointSeedSource {
  left: Vec3;
  right: Vec3;
  up: Vec3;
  heightAbove: number;
  heightBelow: number;
}

/**
 * A new 3D checkpoint centred at `centre`, seeded from the checkpoints it goes next to
 * (`sources`, in driving order, normally the two it goes between as the links resolve them).
 * Its line runs along their averaged left-right lines, as wide as they are on average, each
 * first turned the way the game faces it (towards the later one); up is `fieldUp` (the
 * gravity field there) when given, else their averaged up; the height band is the first
 * one's. A line that would run along up is turned across it. With no sources: a `width` line
 * along X, made square to up.
 */
export function seedCheckpointGate(centre: Vec3, sources: readonly CheckpointSeedSource[], fieldUp: Vec3 | null, width: number): { left: Vec3; right: Vec3; gate: CheckpointGate3D } {
  const ends = sources.map((source) => ({
    left: { x: source.left.x, y: effectiveGateHeight(source.left.y), z: source.left.z },
    right: { x: source.right.x, y: effectiveGateHeight(source.right.y), z: source.right.z },
    up: normalizeGateUp(source.up),
  }));
  const travel = ends.length >= 2 ? sub(lerp(ends[ends.length - 1].left, ends[ends.length - 1].right, 0.5), lerp(ends[0].left, ends[0].right, 0.5)) : null;
  // The way a kart reaches the new gate: from the sources (or the one source) to it.
  const approach = ends.length >= 2 ? travel! : ends.length === 1 ? sub(centre, lerp(ends[0].left, ends[0].right, 0.5)) : null;
  let across: Vec3 = { x: 0, y: 0, z: 0 };
  let upSum: Vec3 = { x: 0, y: 0, z: 0 };
  let lengthSum = 0;
  let lines = 0;
  for (const end of ends) {
    let line = sub(end.right, end.left);
    if (travel && dot(cross(end.up, line), travel) < 0) line = { x: -line.x, y: -line.y, z: -line.z };
    const unit = normalizeOrNull(line);
    if (unit) {
      across = { x: across.x + unit.x, y: across.y + unit.y, z: across.z + unit.z };
      lengthSum += Math.sqrt(dot(line, line));
      lines++;
    }
    upSum = { x: upSum.x + end.up.x, y: upSum.y + end.up.y, z: upSum.z + end.up.z };
  }
  const up = fieldUp ? normalizeGateUp(fieldUp) : ends.length > 0 ? normalizeGateUp(upSum) : { ...WORLD_UP };
  let direction = normalizeOrNull(across) ?? { x: 1, y: 0, z: 0 };
  // Square to up, so the game gets a plane out of it.
  const flatten = (v: Vec3) => normalizeOrNull({ x: v.x - up.x * dot(v, up), y: v.y - up.y * dot(v, up), z: v.z - up.z * dot(v, up) });
  // Without a usable line, the line runs across a travel direction square to up: the approach
  // from the sources, else -Z (else +X), which gives the usual +X line on flat ground and a
  // line across the wall, not along the travel, on a wall.
  const acrossTravel = (travelDirection: Vec3 | null) => {
    const unit = travelDirection && flatten(travelDirection);
    return unit && normalizeOrNull(cross(unit, up));
  };
  const alongUp = Math.abs(dot(direction, up)) > 0.99;
  // An inherited line whose gate faces (nearly) square to the approach, e.g. a Z line on a wall
  // with up along X after the road turns to run along Z: no kart on the approach crosses it.
  const approachUnit = approach && flatten(approach);
  const normal = normalizeOrNull(cross(up, direction));
  // A line (nearly) along the new up has no usable gate either, so with a known approach that
  // case goes across the travel too (flattening it would lay the approach inside the gate plane).
  const sideways = lines > 0 && approachUnit !== null && (alongUp || (normal !== null && Math.abs(dot(normal, approachUnit)) < 0.1));
  if (lines === 0 || alongUp || sideways) {
    direction = (lines > 0 && !sideways ? flatten(direction) : null) ?? acrossTravel(approach) ?? acrossTravel({ x: 0, y: 0, z: -1 }) ?? acrossTravel({ x: 1, y: 0, z: 0 })!;
  }
  const half = (lines > 0 ? lengthSum / lines : width) / 2;
  const left = { x: centre.x - direction.x * half, y: centre.y - direction.y * half, z: centre.z - direction.z * half };
  const right = { x: centre.x + direction.x * half, y: centre.y + direction.y * half, z: centre.z + direction.z * half };
  const band = sources[0];
  return {
    left,
    right,
    gate: band
      ? { leftY: left.y, rightY: right.y, up, heightAbove: band.heightAbove, heightBelow: band.heightBelow }
      : defaultCheckpointGate(left.y, right.y, up),
  };
}

// ---------------------------------------------------------------------------
// Collision helpers
// ---------------------------------------------------------------------------

/** Top-most collision height under (x, z), or null when there is none. */
export function topCollisionHeight(kcl: KclMesh, x: number, z: number): number | null {
  return raycastDown(kcl, x, z)?.y ?? null;
}

/**
 * Height of the collision surface for a gate end: straight up and down from the end itself
 * (only the height is stored), taking the hit closest to the end's current height, so the
 * lower deck of a stacked section, or a ceiling, snaps to its own surface. A surface right at
 * the end counts (distance 0). Null with no hit.
 */
export function snapGateEndHeight(kcl: KclMesh, point: Vec3): number | null {
  const from = { x: point.x, y: effectiveGateHeight(point.y), z: point.z };
  const below = raycastMesh(kcl, from, { x: 0, y: -1, z: 0 });
  const above = raycastMesh(kcl, from, { x: 0, y: 1, z: 0 });
  const nearest = below && (!above || below.distance <= above.distance) ? below : above;
  return nearest ? nearest.position.y : null;
}
