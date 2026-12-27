import { BinReader } from './binary';

export type KmpSectionName =
  | 'KTPT'
  | 'ENPT'
  | 'ENPH'
  | 'ITPT'
  | 'ITPH'
  | 'CKPT'
  | 'CKPH'
  | 'GOBJ'
  | 'POTI'
  | 'AREA'
  | 'CAME'
  | 'JGPT'
  | 'CNPT'
  | 'MSPT'
  | 'STGI'
  | string;

export type { Vec3 } from './kmpFile';
import { cameraUsesRoute, readKmpFile, writeKmpFile, type Vec3 } from './kmpFile';
import {
  gravityRecordsFromEntities,
  planGravityChainExtension,
  planGravityLinksAfterAreaRemoval,
  planGravityLinksAfterAreaSwap,
  sampleGravity,
} from './gravityField';
import {
  CK3D_ENTRY_SIZE,
  CK3D_HEADER_SIZE,
  CK3D_MAX_CHECKPOINTS,
  checkpointLinkGroups,
  checkpointMusicPadding,
  defaultCheckpointGate,
  effectiveGateHeight,
  gateBlockHidden,
  HIDDEN_GATE_BLOCK_WARNING,
  readCheckpointTrailer,
  relaidCheckpointSuffix,
  resolveCheckpointLinks,
  RR_CHECKPOINT_FLAG,
  seedCheckpointGate,
  spliceInsertedCheckpoint,
  STALE_GATE_BLOCK_WARNING,
  startsWithGateBlock,
  withoutActiveGateBlock,
  WORLD_UP,
  writeCheckpointTrailer,
  type CheckpointGate3D,
  type CheckpointTrailer,
} from './checkpoint3d';
import { MAX_PATH_POINTS, relinkCheckpoint } from './kmpGraph';

/**
 * The lossless structured KMP model, the path-graph editing helpers and the validation
 * rules live in their own modules. They are re-exported here so callers that already import
 * from `./kmp` do not need a second import path.
 *
 * `KmpDocument` (this module) is the byte-patching view used by the older UI code paths;
 * `KmpFile` (`./kmpFile`) is the structured view that round-trips byte-for-byte and is what
 * new code should use.
 */
export {
  KMP_MAGIC,
  KMP_NULL_INDEX_8,
  KMP_NULL_INDEX_16,
  KMP_RECORD_SIZE,
  KMP_SECTION_ORDER,
  AREA_SHAPE_NAMES,
  AREA_TYPE_NAMES,
  CAMERA_TYPE_NAMES,
  CANNON_SHOOT_EFFECT_NAMES,
  areaShapeName,
  areaTypeName,
  cameraTypeName,
  cameraUsesRoute,
  cannonShootEffectName,
  checkpointTypeName,
  cloneKmpFile,
  createEmptyKmpFile,
  createPathGroup,
  createStageInfo,
  decodeRespawnExtraData,
  effectiveSpeedModifier,
  getStageInfo,
  isAlwaysPresent,
  presenceFlagLabels,
  readKmpFile,
  totalRoutePointCount,
  writeKmpFile,
} from './kmpFile';
export type {
  KmpArea,
  KmpCamera,
  KmpCannonPoint,
  KmpCheckpoint,
  KmpEnemyPoint,
  KmpFile,
  KmpItemPoint,
  KmpKnownSection,
  KmpObject,
  KmpPathGroup as KmpPathGroupRecord,
  KmpRawLayout,
  KmpRespawnPoint,
  KmpRoute as KmpRouteRecord,
  KmpRoutePoint as KmpRoutePointRecord,
  KmpStageInfo,
  KmpStartPoint,
  KmpUnknownSection,
  KmpBattleFinishPoint,
} from './kmpFile';

type RouteOwner = 'goomba' | 'traffic' | 'generic';

export interface KmpEntity {
  id: string;
  section: KmpSectionName;
  index: number;
  checkpoint?: {
    /** In 3D checkpoint mode `y` is the real height; otherwise it is always 0 (vanilla is 2D). */
    left: Vec3;
    right: Vec3;
    respawnIndex: number;
    type: number;
    prev: number;
    next: number;
    /** Retro Rewind checkpoint-music action byte, when the track carries the RR trailer. */
    music?: number;
    /** 3D gate fields; present exactly when the track has 3D checkpoints. */
    up?: Vec3;
    heightAbove?: number;
    heightBelow?: number;
  };
  pointDeviation?: number;
  pointSettings?: number[];
  routeGroup?: KmpPathGroup;
  area?: {
    shape: number;
    type: number;
    cameraIndex: number;
    priority: number;
    setting1: number;
    setting2: number;
    routeIndex: number;
    enemyIndex: number;
    /** u16 at 0x2E. Unused by Nintendo; gravity fields (type 71) keep their flags here. */
    flags: number;
  };
  camera?: {
    type: number;
    nextCam: number;
    shake: number;
    routeIndex: number;
    vCam: number;
    vZoom: number;
    vView: number;
    start: number;
    movie: number;
    zoomStart: number;
    zoomEnd: number;
    time: number;
  };
  cameraView?: {
    start: Vec3;
    end: Vec3;
  };
  respawn?: {
    id: number;
    soundData: number;
  };
  cannon?: {
    id: number;
    effect: number;
  };
  battleFinish?: {
    id: number;
  };
  ktptPlayerIndex?: number;
  stage?: {
    lapCount: number;
    polePosition: number;
    driverDistance: number;
    lensFlareFlash: number;
    unknown1: number;
    flareColor: number[];
    unknown2: number;
    speedMod: number;
  };
  objectId?: number;
  objectSettings?: number[];
  extendedPresence?: number;
  presenceFlags?: number;
  position: Vec3;
  rotation?: Vec3;
  scale?: Vec3;
  routeIndex?: number;
  routePoint?: { routeIndex: number; pointIndex: number };
  poti?: {
    owner?: RouteOwner;
    routeSetting1: number;
    routeSetting2: number;
    pointSetting1: number;
    pointSetting2: number;
  };
  rawOffset: number;
  recordSize: number;
}

export interface KmpPathGroup {
  section: 'ENPH' | 'ITPH' | 'CKPH';
  index: number;
  startIndex: number;
  pointCount: number;
  prevGroups: number[];
  nextGroups: number[];
  linkFlags: number;
}

export interface KmpPathGraph {
  pointSection: 'ENPT' | 'ITPT' | 'CKPT';
  groupSection: 'ENPH' | 'ITPH' | 'CKPH';
  groups: KmpPathGroup[];
  edges: Array<{ from: number; to: number; kind: 'sequence' | 'group' }>;
}

export interface KmpRoutePoint {
  position: Vec3;
  setting1: number;
  setting2: number;
  rawOffset: number;
  routeIndex: number;
  pointIndex: number;
}

export interface KmpRoute {
  index: number;
  rawOffset: number;
  setting1: number;
  setting2: number;
  points: KmpRoutePoint[];
}

export interface KmpSection {
  name: KmpSectionName;
  count: number;
  headerData: number;
  offset: number;
  data: Uint8Array;
  entries: KmpEntity[];
}

export interface KmpDocument {
  original: Uint8Array;
  sections: KmpSection[];
  entities: KmpEntity[];
  pathGraphs: KmpPathGraph[];
  routes: KmpRoute[];
  warnings: string[];
  /** The track has Retro Rewind 3D checkpoints (a valid CK3D block in CKPT). */
  checkpoints3D?: boolean;
}

export type AppendableKmpPointSection = 'KTPT' | 'ENPT' | 'ITPT' | 'JGPT' | 'CNPT' | 'MSPT';
export type AppendableKmpSection = AppendableKmpPointSection | 'CKPT' | 'POTI' | 'AREA' | 'CAME';
export type InsertableKmpPathPointSection = 'ENPT' | 'ITPT' | 'CKPT';
export type KmpRouteInsertTarget =
  | { section: 'POTI'; routeIndex: number; afterPointIndex: number }
  | { section: InsertableKmpPathPointSection; groupIndex: number; afterPointIndex: number; mode?: 'insert' }
  | { section: InsertableKmpPathPointSection; groupIndex: number; localPointIndex: number; mode: 'fork' };

const SECTION_RECORD_SIZE: Record<string, number> = {
  KTPT: 0x1c,
  ENPT: 0x14,
  ENPH: 0x10,
  ITPT: 0x14,
  ITPH: 0x10,
  CKPT: 0x14,
  CKPH: 0x10,
  GOBJ: 0x3c,
  AREA: 0x30,
  CAME: 0x48,
  JGPT: 0x1c,
  CNPT: 0x1c,
  MSPT: 0x1c,
  STGI: 0x0c,
};

const POSITION_OFFSETS: Record<string, number> = {
  KTPT: 0x00,
  ENPT: 0x00,
  ITPT: 0x00,
  GOBJ: 0x04,
  AREA: 0x04,
  CAME: 0x0c,
  JGPT: 0x00,
  CNPT: 0x00,
  MSPT: 0x00,
};

const ROTATION_OFFSETS: Record<string, number> = {
  KTPT: 0x0c,
  GOBJ: 0x10,
  AREA: 0x10,
  CAME: 0x18,
  JGPT: 0x0c,
  CNPT: 0x0c,
  MSPT: 0x0c,
};

const SCALE_OFFSETS: Record<string, number> = {
  GOBJ: 0x1c,
  AREA: 0x1c,
};

export function parseKmp(data: Uint8Array): KmpDocument {
  const buffer = data.slice().buffer;
  const reader = new BinReader(buffer);
  const warnings: string[] = [];
  if (reader.ascii(0, 4) !== 'RKMD') throw new Error('Not a Mario Kart Wii KMP file');

  const sectionCount = reader.u16(0x08);
  const headerSize = reader.u16(0x0a);
  const offsetsStart = 0x10;
  const offsets: number[] = [];
  for (let i = 0; i < sectionCount; i++) {
    const relative = reader.u32(offsetsStart + i * 4);
    const absolute = headerSize + relative;
    if (absolute >= headerSize && absolute < data.length) offsets.push(absolute);
  }
  offsets.sort((a, b) => a - b);
  // The game bounds the CKPT trailer by the declared file size as well as the real one.
  const fileEnd = Math.min(reader.u32(0x04), data.length);

  const sections: KmpSection[] = [];
  for (let i = 0; i < offsets.length; i++) {
    const offset = offsets[i];
    const nextOffset = offsets[i + 1] ?? data.length;
    if (offset + 8 > data.length) continue;
    const name = reader.ascii(offset, 4);
    const count = reader.u16(offset + 4);
    const headerData = reader.u16(offset + 6);
    const payloadStart = offset + 8;
    const payloadEnd = Math.max(payloadStart, Math.min(nextOffset, data.length));
    const payload = new Uint8Array(buffer.slice(payloadStart, payloadEnd));
    const recordSize = inferRecordSize(name, count, payload.length);
    const entries = parseSectionEntries(reader, name, offset, payloadStart, payload.length, count, recordSize, warnings, headerData, fileEnd);
    sections.push({ name, count, headerData, offset, data: payload, entries });
  }

  const routes = parseRoutes(reader, sections, warnings);
  const records = sections.flatMap((section) => section.entries);
  const entities = [...records, ...routePointEntities(routes, records)];
  const checkpointSection = sections.find((section) => section.name === 'CKPT');
  const checkpointTrailer = checkpointSection ? readSectionCheckpointTrailer(data, checkpointSection) : null;
  if (checkpointSection && checkpointTrailer && checkpointBlockHidden(data, checkpointSection)) warnings.push(HIDDEN_GATE_BLOCK_WARNING);
  else if (checkpointTrailer && startsWithGateBlock(checkpointTrailer.rest)) warnings.push(STALE_GATE_BLOCK_WARNING);
  return {
    original: data,
    sections,
    entities,
    pathGraphs: parsePathGraphs(reader, sections, entities, warnings),
    routes,
    warnings,
    checkpoints3D: !!checkpointTrailer?.gates,
  };
}

function inferRecordSize(section: string, count: number, payloadLength: number): number {
  const known = SECTION_RECORD_SIZE[section];
  if (known) return known;
  if (count > 0 && payloadLength % count === 0) return payloadLength / count;
  return payloadLength;
}

function parseSectionEntries(
  reader: BinReader,
  section: string,
  sectionOffset: number,
  payloadStart: number,
  payloadLength: number,
  count: number,
  recordSize: number,
  warnings: string[],
  headerData: number,
  fileEnd: number,
): KmpEntity[] {
  const entries: KmpEntity[] = [];
  if (section === 'CKPT') return parseCheckpointEntries(reader, payloadStart, payloadLength, count, recordSize, headerData, fileEnd);
  if (section === 'STGI') return parseStageEntries(reader, payloadStart, payloadLength, count, recordSize);

  const positionOffset = POSITION_OFFSETS[section];
  if (positionOffset === undefined || recordSize < positionOffset + 12) return entries;

  for (let index = 0; index < count; index++) {
    const rawOffset = payloadStart + index * recordSize;
    if (rawOffset + recordSize > payloadStart + payloadLength || rawOffset + positionOffset + 12 > reader.buffer.byteLength) break;
    const entity: KmpEntity = {
      id: `${section}-${index}`,
      section,
      index,
      rawOffset,
      recordSize,
      position: readVec3(reader, rawOffset + positionOffset),
    };

    const rotationOffset = ROTATION_OFFSETS[section];
    if (rotationOffset !== undefined && recordSize >= rotationOffset + 12) entity.rotation = readVec3(reader, rawOffset + rotationOffset);
    const scaleOffset = SCALE_OFFSETS[section];
    if (scaleOffset !== undefined && recordSize >= scaleOffset + 12) entity.scale = readVec3(reader, rawOffset + scaleOffset);
    if (section === 'ENPT' && recordSize >= 0x14) {
      entity.pointDeviation = reader.f32(rawOffset + 0x0c);
      entity.pointSettings = [reader.u16(rawOffset + 0x10), reader.u8(rawOffset + 0x12), reader.u8(rawOffset + 0x13)];
    }
    if (section === 'ITPT' && recordSize >= 0x14) {
      entity.pointDeviation = reader.f32(rawOffset + 0x0c);
      entity.pointSettings = [reader.u16(rawOffset + 0x10), reader.u16(rawOffset + 0x12)];
    }
    if (section === 'AREA' && recordSize >= 0x2e) {
      entity.area = {
        shape: reader.u8(rawOffset),
        type: reader.u8(rawOffset + 0x01),
        cameraIndex: reader.u8(rawOffset + 0x02),
        priority: reader.u8(rawOffset + 0x03),
        setting1: reader.u16(rawOffset + 0x28),
        setting2: reader.u16(rawOffset + 0x2a),
        routeIndex: reader.u8(rawOffset + 0x2c),
        enemyIndex: reader.u8(rawOffset + 0x2d),
        flags: recordSize >= 0x30 ? reader.u16(rawOffset + 0x2e) : 0,
      };
    }
    if (section === 'CAME' && recordSize >= 0x48) {
      entity.camera = {
        type: reader.u8(rawOffset),
        nextCam: reader.u8(rawOffset + 0x01),
        shake: reader.u8(rawOffset + 0x02),
        routeIndex: reader.u8(rawOffset + 0x03),
        vCam: reader.u16(rawOffset + 0x04),
        vZoom: reader.u16(rawOffset + 0x06),
        vView: reader.u16(rawOffset + 0x08),
        start: reader.u8(rawOffset + 0x0a),
        movie: reader.u8(rawOffset + 0x0b),
        zoomStart: reader.f32(rawOffset + 0x24),
        zoomEnd: reader.f32(rawOffset + 0x28),
        time: reader.f32(rawOffset + 0x44),
      };
      entity.cameraView = {
        start: readVec3(reader, rawOffset + 0x2c),
        end: readVec3(reader, rawOffset + 0x38),
      };
    }
    if (section === 'JGPT' && recordSize >= 0x1c) {
      entity.respawn = {
        id: reader.u16(rawOffset + 0x18),
        soundData: reader.u16(rawOffset + 0x1a),
      };
    }
    if (section === 'KTPT' && recordSize >= 0x1a) entity.ktptPlayerIndex = reader.i16(rawOffset + 0x18);
    if (section === 'CNPT' && recordSize >= 0x1c) {
      entity.cannon = {
        id: reader.u16(rawOffset + 0x18),
        effect: reader.u16(rawOffset + 0x1a),
      };
    }
    if (section === 'MSPT' && recordSize >= 0x1a) {
      entity.battleFinish = {
        id: reader.u16(rawOffset + 0x18),
      };
    }
    if (section === 'GOBJ') {
      entity.objectId = reader.u16(rawOffset);
      entity.extendedPresence = reader.u16(rawOffset + 2);
      entity.routeIndex = reader.u16(rawOffset + 0x28);
      entity.objectSettings = Array.from({ length: 8 }, (_, settingIndex) => reader.u16(rawOffset + 0x2a + settingIndex * 2));
      entity.presenceFlags = reader.u16(rawOffset + 0x3a);
    }
    entries.push(entity);
  }

  if (count > 0 && entries.length === 0) warnings.push(`${section} at 0x${sectionOffset.toString(16)} could not be decoded into editable records.`);
  return entries;
}

function parseCheckpointEntries(reader: BinReader, payloadStart: number, payloadLength: number, count: number, recordSize: number, flag: number, fileEnd: number): KmpEntity[] {
  const entries: KmpEntity[] = [];
  const tailStart = Math.min(payloadStart + count * recordSize, payloadStart + payloadLength);
  const trailer = readCheckpointTrailer(new Uint8Array(reader.buffer, tailStart, payloadStart + payloadLength - tailStart), count, flag, fileEnd - tailStart);
  for (let index = 0; index < count; index++) {
    const rawOffset = payloadStart + index * recordSize;
    if (rawOffset + recordSize > payloadStart + payloadLength || rawOffset + 0x14 > reader.buffer.byteLength) break;
    const x1 = reader.f32(rawOffset);
    const z1 = reader.f32(rawOffset + 4);
    const x2 = reader.f32(rawOffset + 8);
    const z2 = reader.f32(rawOffset + 12);
    const gate = trailer?.gates?.[index];
    // The heights the game uses (NaN/inf -> 0), so display and dragging stay sane; the stored
    // floats are only rewritten when the user changes the height.
    const y1 = effectiveGateHeight(gate?.leftY ?? 0);
    const y2 = effectiveGateHeight(gate?.rightY ?? 0);
    entries.push({
      id: `CKPT-${index}`,
      section: 'CKPT',
      index,
      rawOffset,
      recordSize,
      checkpoint: {
        left: { x: x1, y: y1, z: z1 },
        right: { x: x2, y: y2, z: z2 },
        respawnIndex: reader.u8(rawOffset + 0x10),
        type: reader.u8(rawOffset + 0x11),
        prev: reader.u8(rawOffset + 0x12),
        next: reader.u8(rawOffset + 0x13),
        ...(trailer ? { music: trailer.music[index] } : {}),
        ...(gate ? { up: gate.up, heightAbove: gate.heightAbove, heightBelow: gate.heightBelow } : {}),
      },
      position: { x: (x1 + x2) / 2, y: (y1 + y2) / 2, z: (z1 + z2) / 2 },
    });
  }
  return entries;
}

function parseStageEntries(reader: BinReader, payloadStart: number, payloadLength: number, count: number, recordSize: number): KmpEntity[] {
  const entries: KmpEntity[] = [];
  for (let index = 0; index < count; index++) {
    const rawOffset = payloadStart + index * recordSize;
    if (rawOffset + recordSize > payloadStart + payloadLength || rawOffset + 0x0c > reader.buffer.byteLength) break;
    entries.push({
      id: `STGI-${index}`,
      section: 'STGI',
      index,
      rawOffset,
      recordSize,
      position: { x: 0, y: 0, z: 0 },
      stage: {
        lapCount: reader.u8(rawOffset),
        polePosition: reader.u8(rawOffset + 0x01),
        driverDistance: reader.u8(rawOffset + 0x02),
        lensFlareFlash: reader.u8(rawOffset + 0x03),
        unknown1: reader.u8(rawOffset + 0x04),
        flareColor: [reader.u8(rawOffset + 0x05), reader.u8(rawOffset + 0x06), reader.u8(rawOffset + 0x07), reader.u8(rawOffset + 0x08)],
        unknown2: reader.u8(rawOffset + 0x09),
        speedMod: readFloat32Msb2(reader, rawOffset + 0x0a),
      },
    });
  }
  return entries;
}

function readVec3(reader: BinReader, offset: number): Vec3 {
  return {
    x: reader.f32(offset),
    y: reader.f32(offset + 4),
    z: reader.f32(offset + 8),
  };
}

function readFloat32Msb2(reader: BinReader, offset: number): number {
  const buffer = new ArrayBuffer(4);
  const view = new DataView(buffer);
  view.setUint8(0, reader.u8(offset));
  view.setUint8(1, reader.u8(offset + 1));
  view.setUint8(2, 0);
  view.setUint8(3, 0);
  return view.getFloat32(0, false);
}

function writeFloat32Msb2(view: DataView, offset: number, value: number) {
  const buffer = new ArrayBuffer(4);
  const source = new DataView(buffer);
  source.setFloat32(0, value, false);
  view.setUint8(offset, source.getUint8(0));
  view.setUint8(offset + 1, source.getUint8(1));
}

export function patchKmpEntityPosition(document: KmpDocument, entity: KmpEntity, position: Vec3): Uint8Array {
  const out = new Uint8Array(document.original);
  if (entity.section === 'POTI') {
    const view = new DataView(out.buffer);
    view.setFloat32(entity.rawOffset, position.x, false);
    view.setFloat32(entity.rawOffset + 4, position.y, false);
    view.setFloat32(entity.rawOffset + 8, position.z, false);
    return out;
  }

  if (entity.section === 'CKPT') {
    const view = new DataView(out.buffer);
    const x1 = view.getFloat32(entity.rawOffset, false);
    const z1 = view.getFloat32(entity.rawOffset + 4, false);
    const x2 = view.getFloat32(entity.rawOffset + 8, false);
    const z2 = view.getFloat32(entity.rawOffset + 12, false);
    const dx = position.x - entity.position.x;
    const dz = position.z - entity.position.z;
    view.setFloat32(entity.rawOffset, x1 + dx, false);
    view.setFloat32(entity.rawOffset + 4, z1 + dz, false);
    view.setFloat32(entity.rawOffset + 8, x2 + dx, false);
    view.setFloat32(entity.rawOffset + 12, z2 + dz, false);
    const gateOffset = checkpointGateOffset(document, entity.index);
    const dy = position.y - entity.position.y;
    // Heights are only written when they change, so stored floats (even NaN) survive flat moves.
    if (gateOffset !== null && entity.checkpoint && dy !== 0) {
      view.setFloat32(gateOffset, entity.checkpoint.left.y + dy, false);
      view.setFloat32(gateOffset + 4, entity.checkpoint.right.y + dy, false);
    }
    return out;
  }

  const section = document.sections.find((candidate) => candidate.name === entity.section);
  const positionOffset = POSITION_OFFSETS[entity.section];
  if (!section || positionOffset === undefined) return out;

  const view = new DataView(out.buffer);
  const base = entity.rawOffset + positionOffset;
  view.setFloat32(base, position.x, false);
  view.setFloat32(base + 4, position.y, false);
  view.setFloat32(base + 8, position.z, false);
  return out;
}

export function patchKmpEntityRotation(document: KmpDocument, entity: KmpEntity, rotation: Vec3): Uint8Array {
  const rotationOffset = ROTATION_OFFSETS[entity.section];
  if (rotationOffset === undefined || entity.recordSize < rotationOffset + 12) return document.original;
  return patchKmpVec3(document, entity, rotationOffset, rotation);
}

export function patchKmpCheckpointEndpoint(document: KmpDocument, entity: KmpEntity, side: 'left' | 'right', position: Vec3): Uint8Array {
  if (entity.section !== 'CKPT' || entity.recordSize < 0x10) return document.original;
  const out = new Uint8Array(document.original);
  const view = new DataView(out.buffer);
  const offset = side === 'left' ? 0x00 : 0x08;
  view.setFloat32(entity.rawOffset + offset, position.x, false);
  view.setFloat32(entity.rawOffset + offset + 4, position.z, false);
  const gateOffset = checkpointGateOffset(document, entity.index);
  // Only a changed height is written, so a flat move keeps the stored float (even NaN).
  if (gateOffset !== null && position.y !== entity.checkpoint?.[side].y) view.setFloat32(gateOffset + (side === 'left' ? 0 : 4), position.y, false);
  return out;
}

/** Sets 3D gate fields of a checkpoint. No-op unless the track has 3D checkpoints. */
export function patchKmpCheckpointGate(document: KmpDocument, entity: KmpEntity, patch: Partial<CheckpointGate3D>): Uint8Array {
  const gateOffset = entity.section === 'CKPT' ? checkpointGateOffset(document, entity.index) : null;
  if (gateOffset === null) return document.original;
  const out = new Uint8Array(document.original);
  const view = new DataView(out.buffer);
  if (patch.leftY !== undefined) view.setFloat32(gateOffset, patch.leftY, false);
  if (patch.rightY !== undefined) view.setFloat32(gateOffset + 4, patch.rightY, false);
  if (patch.up) {
    view.setFloat32(gateOffset + 8, patch.up.x, false);
    view.setFloat32(gateOffset + 12, patch.up.y, false);
    view.setFloat32(gateOffset + 16, patch.up.z, false);
  }
  if (patch.heightAbove !== undefined) view.setFloat32(gateOffset + 20, patch.heightAbove, false);
  if (patch.heightBelow !== undefined) view.setFloat32(gateOffset + 24, patch.heightBelow, false);
  return out;
}

/** The gravity field "up" at a point (AREA type 71 fields), or `fallback` ((0, 1, 0)) outside every field. */
export function kmpGravityUpAt(document: KmpDocument, position: Vec3, fallback: Vec3 = WORLD_UP): Vec3 {
  return kmpGravityFieldUpAt(document, position) ?? { ...fallback };
}

/** The gravity field "up" at a point, or null outside every field the game builds. */
export function kmpGravityFieldUpAt(document: KmpDocument, position: Vec3): Vec3 | null {
  return sampleGravity(gravityRecordsFromEntities(document.entities), position)?.up ?? null;
}

/** A CKPT section's count, header flag and the bytes after its entries. */
export interface KmpCheckpointLayout {
  count: number;
  flag: number;
  tail: Uint8Array;
}

export function readKmpCheckpointLayout(document: KmpDocument): KmpCheckpointLayout | null {
  const section = document.sections.find((candidate) => candidate.name === 'CKPT');
  if (!section) return null;
  return { count: section.count, flag: section.headerData, tail: section.data.slice(Math.min(section.data.length, section.count * SECTION_RECORD_SIZE.CKPT)) };
}

/**
 * Turns Retro Rewind 3D checkpoints on or off for the whole track. Turning them on gives every
 * checkpoint heights from `groundY` (0 without collision), the gravity-field up at its
 * midpoint and the default height band; the music bytes, padding and anything after them are
 * kept. Turning them off drops the CK3D block. Pass the layout read before 3D was turned on
 * as `restore` and, if nothing but the 3D data changed since, the original flag and bytes come
 * back exactly. Without it the RR trailer is dropped too when it carries nothing.
 */
export function setKmpCheckpoints3D(document: KmpDocument, enabled: boolean, groundY?: (x: number, z: number) => number | null, restore?: KmpCheckpointLayout | null): Uint8Array {
  const section = document.sections.find((candidate) => candidate.name === 'CKPT');
  if (!section || enabled === !!document.checkpoints3D) return document.original;
  if (enabled && (section.count < 1 || section.count > CK3D_MAX_CHECKPOINTS)) {
    throw new Error(`3D checkpoints need 1 to ${CK3D_MAX_CHECKPOINTS} checkpoints (the game ignores the 3D data otherwise); this track has ${section.count}.`);
  }
  const trailer = readSectionCheckpointTrailer(document.original, section);
  const entriesLength = section.count * SECTION_RECORD_SIZE.CKPT;
  let flag = RR_CHECKPOINT_FLAG;
  let tail: Uint8Array;
  if (enabled) {
    const checkpoints = document.entities.filter((entity) => entity.section === 'CKPT' && entity.checkpoint).sort((a, b) => a.index - b.index);
    const gates = checkpoints.map((entity) => {
      const { left, right } = entity.checkpoint!;
      const leftY = groundY?.(left.x, left.z) ?? 0;
      const rightY = groundY?.(right.x, right.z) ?? 0;
      const up = kmpGravityUpAt(document, { x: (left.x + right.x) / 2, y: (leftY + rightY) / 2, z: (left.z + right.z) / 2 });
      return defaultCheckpointGate(leftY, rightY, up);
    });
    // Without a readable RR trailer the old bytes become an opaque suffix after the block.
    tail = writeCheckpointTrailer(
      trailer
        ? { ...trailer, gates }
        : { music: new Array<number>(section.count).fill(0), padding: new Uint8Array(0), gates, rest: section.data.slice(entriesLength) },
    );
  } else {
    const current: CheckpointTrailer = { ...trailer!, gates: null };
    const sameCount = !!restore && restore.count === section.count;
    const restoredTrailer = sameCount ? readCheckpointTrailer(restore!.tail, restore!.count, restore!.flag) : null;
    const untouched = current.music.every((value) => value === 0) && current.padding.every((value) => value === 0);
    if (sameCount && !restoredTrailer && untouched && equalBytes(current.rest, restore!.tail)) {
      // 3D was turned on for a track without the RR trailer: put its CKPT back exactly.
      flag = restore!.flag;
      tail = restore!.tail;
    } else if (restoredTrailer) {
      // The track had the RR trailer before: keep it, with its original padding and suffix.
      tail = writeCheckpointTrailer({ ...current, padding: restoredTrailer.padding });
    } else {
      const rest = relaidCheckpointSuffix(current.rest);
      if (current.music.some((value) => value !== 0) || current.padding.some((value) => value !== 0) || rest.length > 0) {
        tail = writeCheckpointTrailer({ ...current, rest });
      } else {
        flag = 0;
        tail = new Uint8Array(0);
      }
    }
    // The rewrite fixes the declared file size, so a block the game ignored before (one that
    // ran past the old declared end) must not end up where the game reads it.
    tail = withoutActiveGateBlock(tail, section.count, flag);
  }
  return replaceCheckpointTail(document, section, tail, flag);
}

function replaceCheckpointTail(document: KmpDocument, section: KmpSection, tail: Uint8Array, flag: number): Uint8Array {
  const entriesLength = section.count * SECTION_RECORD_SIZE.CKPT;
  const payload = new Uint8Array(entriesLength + tail.length);
  payload.set(section.data.subarray(0, entriesLength), 0);
  payload.set(tail, entriesLength);
  const out = replaceKmpSectionPayload(document, 'CKPT', payload, section.count, false);
  new DataView(out.buffer).setUint16(section.offset + 6, flag, false);
  return out;
}

export function patchKmpCheckpointMusic(document: KmpDocument, indices: readonly number[], field: 'action' | 'jingle' | 'byte', value: number): Uint8Array {
  const section = document.sections.find((candidate) => candidate.name === 'CKPT');
  if (!section || section.data.length < section.count * SECTION_RECORD_SIZE.CKPT) return document.original;
  const existing = readSectionCheckpointTrailer(document.original, section);
  const music = existing?.music ?? new Array<number>(section.count).fill(0);
  const mask = field === 'action' ? 3 : field === 'jingle' ? 4 : 0xff;
  const bits = field === 'jingle' ? (value ? 4 : 0) : value & mask;
  let changed = false;
  for (const index of indices) {
    if (!Number.isInteger(index) || index < 0 || index >= section.count || (music[index] & mask) === bits) continue;
    music[index] = (music[index] & ~mask) | bits;
    changed = true;
  }
  if (!changed) return document.original;
  if (existing) {
    // Keep every other byte, including unknown gate versions and nonstandard padding.
    const out = document.original.slice();
    out.set(music, section.offset + 8 + section.count * SECTION_RECORD_SIZE.CKPT);
    return out;
  }
  const { tail } = sectionCheckpointTail(document.original, section);
  // Keep opaque suffixes out of the slot where the game would interpret them as 3D gates.
  const rest = startsWithGateBlock(tail) ? new Uint8Array(4 + tail.length) : tail;
  if (rest !== tail) rest.set(tail, 4);
  const padding = new Uint8Array(checkpointMusicPadding(section.count));
  return replaceCheckpointTail(document, section, writeCheckpointTrailer({ music, padding, gates: null, rest }), RR_CHECKPOINT_FLAG);
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

export type KmpCheckpointField = 'respawnIndex' | 'type' | 'prev' | 'next';

const CHECKPOINT_FIELD_OFFSETS: Record<KmpCheckpointField, number> = {
  respawnIndex: 0x10,
  type: 0x11,
  prev: 0x12,
  next: 0x13,
};

export function patchKmpCheckpointField(document: KmpDocument, entity: KmpEntity, field: KmpCheckpointField, value: number): Uint8Array {
  if (entity.section !== 'CKPT' || entity.recordSize < 0x14) return document.original;
  const out = new Uint8Array(document.original);
  const view = new DataView(out.buffer);
  view.setUint8(entity.rawOffset + CHECKPOINT_FIELD_OFFSETS[field], value & 0xff);
  return out;
}

export function patchKmpPointSetting(document: KmpDocument, entity: KmpEntity, settingIndex: number, value: number): Uint8Array {
  const out = new Uint8Array(document.original);
  const view = new DataView(out.buffer);
  if (entity.section === 'ENPT') {
    if (settingIndex === 0 && entity.recordSize >= 0x12) view.setUint16(entity.rawOffset + 0x10, value & 0xffff, false);
    else if (settingIndex === 1 && entity.recordSize >= 0x13) view.setUint8(entity.rawOffset + 0x12, value & 0xff);
    else if (settingIndex === 2 && entity.recordSize >= 0x14) view.setUint8(entity.rawOffset + 0x13, value & 0xff);
    return out;
  }
  if (entity.section === 'ITPT') {
    if (settingIndex === 0 && entity.recordSize >= 0x12) view.setUint16(entity.rawOffset + 0x10, value & 0xffff, false);
    else if (settingIndex === 1 && entity.recordSize >= 0x14) view.setUint16(entity.rawOffset + 0x12, value & 0xffff, false);
    return out;
  }
  return document.original;
}

export function patchKmpPointDeviation(document: KmpDocument, entity: KmpEntity, value: number): Uint8Array {
  if ((entity.section !== 'ENPT' && entity.section !== 'ITPT') || entity.recordSize < 0x10) return document.original;
  const out = new Uint8Array(document.original);
  new DataView(out.buffer).setFloat32(entity.rawOffset + 0x0c, value, false);
  return out;
}

export function patchKmpPotiRouteSetting(document: KmpDocument, entity: KmpEntity, settingIndex: number, value: number): Uint8Array {
  if (entity.section !== 'POTI' || !entity.routePoint || settingIndex < 0 || settingIndex > 1) return document.original;
  const route = document.routes[entity.routePoint.routeIndex];
  if (!route) return document.original;
  const out = new Uint8Array(document.original);
  new DataView(out.buffer).setUint8(route.rawOffset + 0x02 + settingIndex, value & 0xff);
  return out;
}

export function patchKmpPotiPointSetting(document: KmpDocument, entity: KmpEntity, settingIndex: number, value: number): Uint8Array {
  if (entity.section !== 'POTI' || settingIndex < 0 || settingIndex > 1 || entity.recordSize < 0x10) return document.original;
  const out = new Uint8Array(document.original);
  new DataView(out.buffer).setUint16(entity.rawOffset + 0x0c + settingIndex * 2, value & 0xffff, false);
  return out;
}

export type KmpAreaField = keyof NonNullable<KmpEntity['area']>;

export function patchKmpAreaField(document: KmpDocument, entity: KmpEntity, field: KmpAreaField, value: number): Uint8Array {
  if (entity.section !== 'AREA' || entity.recordSize < 0x2e) return document.original;
  const out = new Uint8Array(document.original);
  writeKmpAreaField(new DataView(out.buffer), entity, field, value);
  return out;
}

/** Applies several AREA field changes (possibly on different AREAs) as one edit. */
export function patchKmpAreaFields(document: KmpDocument, patches: ReadonlyArray<{ index: number; field: KmpAreaField; value: number }>): Uint8Array {
  const out = new Uint8Array(document.original);
  const view = new DataView(out.buffer);
  for (const patch of patches) {
    const entity = document.entities.find((candidate) => candidate.section === 'AREA' && candidate.index === patch.index);
    if (entity && entity.recordSize >= 0x2e) writeKmpAreaField(view, entity, patch.field, patch.value);
  }
  return out;
}

function writeKmpAreaField(view: DataView, entity: KmpEntity, field: KmpAreaField, value: number): void {
  const base = entity.rawOffset;
  switch (field) {
    case 'shape':
      view.setUint8(base, value & 0xff);
      break;
    case 'type':
      view.setUint8(base + 0x01, value & 0xff);
      break;
    case 'cameraIndex':
      view.setUint8(base + 0x02, value & 0xff);
      break;
    case 'priority':
      view.setUint8(base + 0x03, value & 0xff);
      break;
    case 'setting1':
      view.setUint16(base + 0x28, value & 0xffff, false);
      break;
    case 'setting2':
      view.setUint16(base + 0x2a, value & 0xffff, false);
      break;
    case 'routeIndex':
      view.setUint8(base + 0x2c, value & 0xff);
      break;
    case 'enemyIndex':
      view.setUint8(base + 0x2d, value & 0xff);
      break;
    case 'flags':
      if (entity.recordSize >= 0x30) view.setUint16(base + 0x2e, value & 0xffff, false);
      break;
  }
}

export type KmpCameraField = keyof NonNullable<KmpEntity['camera']>;
export type KmpCameraHeaderField = 'firstIntroCam' | 'firstSelectionCam';

export function getKmpCameraHeader(document: KmpDocument): { firstIntroCam: number; firstSelectionCam: number } {
  const section = document.sections.find((candidate) => candidate.name === 'CAME');
  return {
    firstIntroCam: section ? (section.headerData >> 8) & 0xff : 0,
    firstSelectionCam: section ? section.headerData & 0xff : 0,
  };
}

export function patchKmpCameraHeaderField(document: KmpDocument, field: KmpCameraHeaderField, value: number): Uint8Array {
  const section = document.sections.find((candidate) => candidate.name === 'CAME');
  if (!section) return document.original;
  const out = new Uint8Array(document.original);
  const view = new DataView(out.buffer);
  view.setUint8(section.offset + (field === 'firstIntroCam' ? 6 : 7), value & 0xff);
  return out;
}

export function patchKmpCameraField(document: KmpDocument, entity: KmpEntity, field: KmpCameraField, value: number): Uint8Array {
  if (entity.section !== 'CAME' || entity.recordSize < 0x48) return document.original;
  const out = new Uint8Array(document.original);
  const view = new DataView(out.buffer);
  const base = entity.rawOffset;
  switch (field) {
    case 'type':
      view.setUint8(base, value & 0xff);
      break;
    case 'nextCam':
      view.setUint8(base + 0x01, value & 0xff);
      break;
    case 'shake':
      view.setUint8(base + 0x02, value & 0xff);
      break;
    case 'routeIndex':
      view.setUint8(base + 0x03, value & 0xff);
      break;
    case 'vCam':
      view.setUint16(base + 0x04, value & 0xffff, false);
      break;
    case 'vZoom':
      view.setUint16(base + 0x06, value & 0xffff, false);
      break;
    case 'vView':
      view.setUint16(base + 0x08, value & 0xffff, false);
      break;
    case 'start':
      view.setUint8(base + 0x0a, value & 0xff);
      break;
    case 'movie':
      view.setUint8(base + 0x0b, value & 0xff);
      break;
    case 'zoomStart':
      view.setFloat32(base + 0x24, value, false);
      break;
    case 'zoomEnd':
      view.setFloat32(base + 0x28, value, false);
      break;
    case 'time':
      view.setFloat32(base + 0x44, value, false);
      break;
  }
  return out;
}

export function patchKmpCameraViewPosition(document: KmpDocument, entity: KmpEntity, side: 'start' | 'end', position: Vec3): Uint8Array {
  if (entity.section !== 'CAME' || entity.recordSize < 0x44) return document.original;
  return patchKmpVec3(document, entity, side === 'start' ? 0x2c : 0x38, position);
}

export type KmpRespawnField = keyof NonNullable<KmpEntity['respawn']>;

export function patchKmpRespawnField(document: KmpDocument, entity: KmpEntity, field: KmpRespawnField, value: number): Uint8Array {
  if (entity.section !== 'JGPT' || entity.recordSize < 0x1c) return document.original;
  const out = new Uint8Array(document.original);
  const view = new DataView(out.buffer);
  view.setUint16(entity.rawOffset + (field === 'id' ? 0x18 : 0x1a), value & 0xffff, false);
  return out;
}

export type KmpCannonField = keyof NonNullable<KmpEntity['cannon']>;

export function patchKmpCannonField(document: KmpDocument, entity: KmpEntity, field: KmpCannonField, value: number): Uint8Array {
  if (entity.section !== 'CNPT' || entity.recordSize < 0x1c) return document.original;
  const out = new Uint8Array(document.original);
  const view = new DataView(out.buffer);
  view.setUint16(entity.rawOffset + (field === 'id' ? 0x18 : 0x1a), value & 0xffff, false);
  return out;
}

export type KmpBattleFinishField = keyof NonNullable<KmpEntity['battleFinish']>;

export function patchKmpBattleFinishField(document: KmpDocument, entity: KmpEntity, field: KmpBattleFinishField, value: number): Uint8Array {
  if (entity.section !== 'MSPT' || field !== 'id' || entity.recordSize < 0x1a) return document.original;
  const out = new Uint8Array(document.original);
  new DataView(out.buffer).setUint16(entity.rawOffset + 0x18, value & 0xffff, false);
  return out;
}

export type KmpStageField = Exclude<keyof NonNullable<KmpEntity['stage']>, 'flareColor'>;

export function patchKmpStageField(document: KmpDocument, entity: KmpEntity, field: KmpStageField, value: number): Uint8Array {
  if (entity.section !== 'STGI' || entity.recordSize < 0x0c) return document.original;
  const out = new Uint8Array(document.original);
  const view = new DataView(out.buffer);
  const base = entity.rawOffset;
  switch (field) {
    case 'lapCount':
      view.setUint8(base, value & 0xff);
      break;
    case 'polePosition':
      view.setUint8(base + 0x01, value & 0xff);
      break;
    case 'driverDistance':
      view.setUint8(base + 0x02, value & 0xff);
      break;
    case 'lensFlareFlash':
      view.setUint8(base + 0x03, value & 0xff);
      break;
    case 'unknown1':
      view.setUint8(base + 0x04, value & 0xff);
      break;
    case 'unknown2':
      view.setUint8(base + 0x09, value & 0xff);
      break;
    case 'speedMod':
      writeFloat32Msb2(view, base + 0x0a, value);
      break;
  }
  return out;
}

/**
 * Sets a start point's player index: -1 means "any player", 0..11 pins the start to one grid
 * slot (only battle arenas use that).
 */
export function patchKmpKtptPlayerIndex(document: KmpDocument, entity: KmpEntity, playerIndex: number): Uint8Array {
  if (entity.section !== 'KTPT' || entity.recordSize < 0x1a) return document.original;
  const out = new Uint8Array(document.original);
  new DataView(out.buffer).setInt16(entity.rawOffset + 0x18, Math.max(-1, Math.min(11, Math.trunc(playerIndex))), false);
  return out;
}

export function patchKmpStageFlareColor(document: KmpDocument, entity: KmpEntity, channelIndex: number, value: number): Uint8Array {
  if (entity.section !== 'STGI' || entity.recordSize < 0x09 || channelIndex < 0 || channelIndex >= 4) return document.original;
  const out = new Uint8Array(document.original);
  new DataView(out.buffer).setUint8(entity.rawOffset + 0x05 + channelIndex, value & 0xff);
  return out;
}

export function patchKmpEntityScale(document: KmpDocument, entity: KmpEntity, scale: Vec3): Uint8Array {
  const scaleOffset = SCALE_OFFSETS[entity.section];
  if (scaleOffset === undefined || entity.recordSize < scaleOffset + 12) return document.original;
  return patchKmpVec3(document, entity, scaleOffset, scale);
}

export function patchKmpEntityRouteIndex(document: KmpDocument, entity: KmpEntity, routeIndex: number): Uint8Array {
  if (entity.section !== 'GOBJ' || entity.recordSize < 0x2a) return document.original;
  const out = new Uint8Array(document.original);
  new DataView(out.buffer).setUint16(entity.rawOffset + 0x28, routeIndex & 0xffff, false);
  return out;
}

export function patchKmpGobjObjectId(document: KmpDocument, entity: KmpEntity, objectId: number): Uint8Array {
  if (entity.section !== 'GOBJ' || entity.recordSize < 0x02) return document.original;
  const out = new Uint8Array(document.original);
  new DataView(out.buffer).setUint16(entity.rawOffset, objectId & 0xffff, false);
  return out;
}

export function patchKmpGobjSetting(document: KmpDocument, entity: KmpEntity, settingIndex: number, value: number): Uint8Array {
  if (entity.section !== 'GOBJ' || settingIndex < 0 || settingIndex >= 8 || entity.recordSize < 0x3a) return document.original;
  const out = new Uint8Array(document.original);
  new DataView(out.buffer).setUint16(entity.rawOffset + 0x2a + settingIndex * 2, value & 0xffff, false);
  return out;
}

export function patchKmpGobjPresenceFlags(document: KmpDocument, entity: KmpEntity, value: number, mask = 0xffff): Uint8Array {
  if (entity.section !== 'GOBJ' || entity.recordSize < 0x3c) return document.original;
  const out = new Uint8Array(document.original);
  const view = new DataView(out.buffer);
  const offset = entity.rawOffset + 0x3a;
  view.setUint16(offset, (view.getUint16(offset) & ~mask) | (value & mask));
  return out;
}

export function resetKmpGobjBehavior(document: KmpDocument, entity: KmpEntity): Uint8Array {
  if (entity.section !== 'GOBJ' || entity.recordSize < 0x3c || entity.objectId === undefined) return document.original;
  const out = new Uint8Array(document.original);
  writeGobjBehavior(new DataView(out.buffer, entity.rawOffset, entity.recordSize), entity.objectId);
  return out;
}

export function patchKmpPathGroupLinks(document: KmpDocument, groupSectionName: 'ENPH' | 'ITPH' | 'CKPH', groupIndex: number, side: 'prev' | 'next', links: number[]): Uint8Array {
  const groupSection = document.sections.find((section) => section.name === groupSectionName);
  if (!groupSection) throw new Error(`Cannot edit ${groupSectionName}: section is missing.`);
  if (groupIndex < 0 || groupIndex >= groupSection.count) throw new Error(`Cannot edit ${groupSectionName}: group ${groupIndex} is missing.`);
  const normalized = normalizeGroupLinks(links, groupSection.count);
  const out = new Uint8Array(document.original);
  const base = groupSection.offset + 8 + groupIndex * 0x10 + (side === 'prev' ? 2 : 8);
  out.fill(0xff, base, base + 6);
  for (let i = 0; i < normalized.length; i++) out[base + i] = normalized[i];
  return out;
}

export function deleteKmpEntity(document: KmpDocument, entity: KmpEntity): Uint8Array {
  if (entity.section === 'STGI') throw new Error('Cannot delete STGI track settings.');
  if (entity.routePoint) return deleteKmpPotiPoint(document, entity.routePoint.routeIndex, entity.routePoint.pointIndex);
  if (entity.section === 'ENPT') return deleteKmpPathPoint(document, entity, 'ENPT', 'ENPH');
  if (entity.section === 'ITPT') return deleteKmpPathPoint(document, entity, 'ITPT', 'ITPH');
  if (entity.section === 'CKPT') {
    const removed = entity.index;
    return relinkCheckpoints(document, deleteKmpPathPoint(document, entity, 'CKPT', 'CKPH'), (index) => (index === removed ? null : index > removed ? index - 1 : index));
  }
  if (entity.section === 'AREA') {
    // Gravity path gates link to other AREAs by index.
    const remaining = parseKmp(deleteKmpFixedRecord(document, 'AREA', entity.index));
    const patches = planGravityLinksAfterAreaRemoval(gravityRecordsFromEntities(remaining.entities), entity.index);
    return patches.length > 0 ? patchKmpAreaFields(remaining, patches) : remaining.original;
  }
  return deleteKmpFixedRecord(document, entity.section, entity.index);
}

export function moveKmpEntity(document: KmpDocument, entity: KmpEntity, direction: -1 | 1): Uint8Array {
  if (entity.section === 'STGI') throw new Error('Cannot reorder STGI track settings.');
  if (entity.routePoint) return moveKmpPotiPoint(document, entity.routePoint.routeIndex, entity.routePoint.pointIndex, direction);
  const moved = moveKmpFixedRecord(document, entity.section, entity.index, direction);
  if (entity.section === 'AREA' && moved !== document.original) {
    // Gravity gate links follow the two AREAs that swapped places.
    const swapped = parseKmp(moved);
    const patches = planGravityLinksAfterAreaSwap(gravityRecordsFromEntities(swapped.entities), entity.index, entity.index + direction);
    return patches.length > 0 ? patchKmpAreaFields(swapped, patches) : moved;
  }
  if (entity.section === 'CKPT' && moved !== document.original) {
    const a = entity.index;
    const b = entity.index + direction;
    return relinkCheckpoints(document, moved, (index) => (index === a ? b : index === b ? a : index));
  }
  return moved;
}

export function splitKmpPathGroup(document: KmpDocument, pointSectionName: 'ENPT' | 'ITPT' | 'CKPT', groupIndex: number, localPointIndex: number): Uint8Array {
  const graph = document.pathGraphs.find((candidate) => candidate.pointSection === pointSectionName);
  if (!graph) throw new Error(`Cannot split ${pointSectionName}: path graph is missing.`);
  const group = graph.groups[groupIndex];
  if (!group) throw new Error(`Cannot split ${pointSectionName}: group ${groupIndex} is missing.`);
  if (localPointIndex < 0 || localPointIndex >= group.pointCount - 1) throw new Error(`Cannot split ${pointSectionName}: choose a point before the end of the group.`);
  if (graph.groups.length >= 0xffff) throw new Error(`Cannot split ${pointSectionName}: maximum group count reached.`);

  const insertIndex = groupIndex + 1;
  const remap = (index: number) => (index >= insertIndex ? index + 1 : index);
  const newGroup: KmpPathGroup = {
    section: graph.groupSection,
    linkFlags: group.linkFlags,
    index: insertIndex,
    startIndex: group.startIndex + localPointIndex + 1,
    pointCount: group.pointCount - localPointIndex - 1,
    prevGroups: [groupIndex],
    nextGroups: group.nextGroups.map(remap),
  };
  const groups = graph.groups.map((candidate) => ({ ...candidate, prevGroups: [...candidate.prevGroups], nextGroups: [...candidate.nextGroups] }));
  groups[groupIndex] = { ...groups[groupIndex], pointCount: localPointIndex + 1, nextGroups: [insertIndex] };
  groups.splice(insertIndex, 0, newGroup);
  const remappedOldNextGroups = group.nextGroups.map(remap);
  for (const candidate of groups) {
    candidate.index = groups.indexOf(candidate);
    if (candidate.index !== groupIndex && candidate.index !== insertIndex) {
      candidate.prevGroups = candidate.prevGroups.map((link) => (link === groupIndex && remappedOldNextGroups.includes(candidate.index) ? insertIndex : remap(link)));
      candidate.nextGroups = candidate.nextGroups.map(remap);
    }
  }
  const out = replaceKmpSectionPayload(document, graph.groupSection, buildPathGroupPayload(groups), groups.length);
  return pointSectionName === 'CKPT' ? relinkCheckpoints(document, out, sameIndex) : out;
}

export function mergeKmpPathGroupWithNext(document: KmpDocument, pointSectionName: 'ENPT' | 'ITPT' | 'CKPT', groupIndex: number): Uint8Array {
  const graph = document.pathGraphs.find((candidate) => candidate.pointSection === pointSectionName);
  if (!graph) throw new Error(`Cannot merge ${pointSectionName}: path graph is missing.`);
  const group = graph.groups[groupIndex];
  if (!group) throw new Error(`Cannot merge ${pointSectionName}: group ${groupIndex} is missing.`);
  if (group.nextGroups.length !== 1) throw new Error(`Cannot merge ${pointSectionName}: group must have exactly one next group.`);
  const nextIndex = group.nextGroups[0];
  const nextGroup = graph.groups[nextIndex];
  if (!nextGroup) throw new Error(`Cannot merge ${pointSectionName}: next group ${nextIndex} is missing.`);
  if (group.startIndex + group.pointCount !== nextGroup.startIndex) throw new Error(`Cannot merge ${pointSectionName}: next group is not contiguous.`);

  const groups = graph.groups.map((candidate) => ({ ...candidate, prevGroups: [...candidate.prevGroups], nextGroups: [...candidate.nextGroups] }));
  groups[groupIndex] = { ...groups[groupIndex], pointCount: group.pointCount + nextGroup.pointCount, nextGroups: [...nextGroup.nextGroups] };
  groups.splice(nextIndex, 1);
  const remap = (index: number) => (index > nextIndex ? index - 1 : index);
  for (const candidate of groups) {
    candidate.index = groups.indexOf(candidate);
    candidate.prevGroups = candidate.prevGroups.map((link) => (link === nextIndex ? groupIndex : remap(link))).filter((link, index, links) => link !== candidate.index && links.indexOf(link) === index);
    candidate.nextGroups = candidate.nextGroups.map((link) => (link === nextIndex ? groupIndex : remap(link))).filter((link, index, links) => link !== candidate.index && links.indexOf(link) === index);
  }
  const out = replaceKmpSectionPayload(document, graph.groupSection, buildPathGroupPayload(groups), groups.length);
  return pointSectionName === 'CKPT' ? relinkCheckpoints(document, out, sameIndex) : out;
}

export function appendKmpGobj(document: KmpDocument, objectId: number, position: Vec3, rotation?: Vec3, source?: KmpEntity): Uint8Array {
  if (source) {
    if (source.section !== 'GOBJ' || source.objectId !== objectId || !document.entities.includes(source))
      throw new Error('Select an object from this track to copy.');
    const record = document.original.slice(source.rawOffset, source.rawOffset + SECTION_RECORD_SIZE.GOBJ);
    const placement = createGobjRecord(objectId, position, rotation ?? source.rotation);
    record.set(placement.subarray(4, 0x1c), 4);
    return appendKmpRecord(document, 'GOBJ', record);
  }
  return appendKmpRecord(document, 'GOBJ', createGobjRecord(objectId, position, rotation));
}

export function appendKmpArea(document: KmpDocument, position: Vec3): Uint8Array {
  return appendKmpRecord(document, 'AREA', createAreaRecord(position));
}

/**
 * Adds a gravity path gate after the gate at AREA `index`: a copy of it placed further along
 * the chain, inserted between the gate and its current next gate. Returns the new AREA index.
 */
export function appendKmpGravityGate(document: KmpDocument, index: number): { bytes: Uint8Array; index: number } {
  const source = document.entities.find((candidate) => candidate.section === 'AREA' && candidate.index === index);
  const section = document.sections.find((candidate) => candidate.name === 'AREA');
  if (!source || !section) throw new Error(`Cannot extend the chain: area ${index + 1} is missing.`);
  if (section.count >= 0xff) throw new Error('Cannot extend the chain: the AREA limit (255) is reached.');
  const placement = planGravityChainExtension(gravityRecordsFromEntities(document.entities), index);
  if (!placement) throw new Error(`Cannot extend the chain: area ${index + 1} is not a gravity path gate.`);
  const record = document.original.slice(source.rawOffset, source.rawOffset + SECTION_RECORD_SIZE.AREA);
  const view = new DataView(record.buffer);
  view.setFloat32(0x04, placement.position.x, false);
  view.setFloat32(0x08, placement.position.y, false);
  view.setFloat32(0x0c, placement.position.z, false);
  view.setUint8(0x2d, placement.next);
  const appended = parseKmp(appendKmpRecord(document, 'AREA', record));
  const newIndex = section.count;
  return { bytes: patchKmpAreaFields(appended, [{ index, field: 'enemyIndex', value: newIndex }]), index: newIndex };
}

export function appendKmpCamera(document: KmpDocument, position: Vec3): Uint8Array {
  return appendKmpRecord(document, 'CAME', createCameraRecord(position));
}

export function appendKmpPoint(document: KmpDocument, sectionName: AppendableKmpPointSection, position: Vec3): Uint8Array {
  const record = createKmpPointRecord(sectionName, position);
  const appended = appendKmpRecord(document, sectionName, record);
  if (sectionName === 'ENPT') return connectAppendedPathPoint(appended, 'ENPT', 'ENPH');
  if (sectionName === 'ITPT') return connectAppendedPathPoint(appended, 'ITPT', 'ITPH');
  return appended;
}

export function appendKmpCheckpoint(document: KmpDocument, position: Vec3, width = 1200): Uint8Array {
  assertCheckpointRoom(document);
  // On 3D tracks the line is built across the sampled up (seedCheckpointGate), so a checkpoint
  // dropped on a wall gets a gate the game can use. It goes after the last checkpoint, so it is
  // seeded from that one and its linked next, the same as inserting after it.
  const count = document.sections.find((section) => section.name === 'CKPT')?.count ?? 0;
  const seed = seedNewCheckpoint(document, position, count - 1, 'next', width);
  const record = seed ? seed.record : createCheckpointRecord(position, width);
  return relinkCheckpoints(document, connectAppendedPathPoint(appendKmpRecord(document, 'CKPT', record, seed?.gate), 'CKPT', 'CKPH'), sameIndex);
}

export function appendKmpPotiRoute(document: KmpDocument, position: Vec3, smooth = false): Uint8Array {
  const section = document.sections.find(candidate => candidate.name === 'POTI');
  if (!section) throw new Error('Cannot add a route without a POTI section.');
  if (section.count >= 0xffff) throw new Error('Too many routes.');
  const last = document.routes.at(-1);
  const insertOffset = last ? last.rawOffset + 4 + last.points.length * 0x10 : section.offset + 8;
  const record = new Uint8Array(0x14);
  const view = new DataView(record.buffer);
  view.setUint16(0x00, 1, false);
  view.setUint8(0x02, smooth ? 1 : 0);
  view.setUint8(0x03, 0);
  view.setFloat32(0x04, position.x, false);
  view.setFloat32(0x08, position.y, false);
  view.setFloat32(0x0c, position.z, false);
  view.setUint16(0x10, 0, false);
  view.setUint16(0x12, 0, false);
  return insertBytesAfterSectionRecord(document, 'POTI', section.offset, insertOffset, record, true);
}

export function appendKmpPotiPoint(document: KmpDocument, routeIndex: number, afterPointIndex: number, position: Vec3): Uint8Array {
  const route = document.routes[routeIndex];
  const section = document.sections.find((candidate) => candidate.name === 'POTI');
  if (!route || !section) throw new Error(`Cannot add POTI node: route ${routeIndex} is missing.`);
  if (route.points.length >= 0xffff) throw new Error(`Cannot add POTI node: route ${routeIndex} already has the maximum number of nodes.`);
  const clampedAfter = Math.max(-1, Math.min(afterPointIndex, route.points.length - 1));
  const insertOffset = route.rawOffset + 4 + (clampedAfter + 1) * 0x10;
  const record = createPotiPointRecord(position);
  const out = insertBytesAfterSectionRecord(document, 'POTI', section.offset, insertOffset, record);
  new DataView(out.buffer).setUint16(route.rawOffset, route.points.length + 1, false);
  return out;
}

export function insertKmpPathPoint(
  document: KmpDocument,
  pointSectionName: InsertableKmpPathPointSection,
  groupIndex: number,
  afterPointIndex: number,
  position: Vec3,
  checkpointWidth = 1200,
): Uint8Array {
  const graph = document.pathGraphs.find((candidate) => candidate.pointSection === pointSectionName);
  const pointSection = document.sections.find((candidate) => candidate.name === pointSectionName);
  if (!graph || !pointSection) throw new Error(`Cannot add ${pointSectionName}: path graph is missing.`);
  const group = graph.groups[groupIndex];
  if (!group) throw new Error(`Cannot add ${pointSectionName}: group ${groupIndex} is missing.`);
  if (group.pointCount >= 0xff) throw new Error(`Cannot add ${pointSectionName}: group ${groupIndex} already has the maximum number of points.`);
  if (pointSectionName === 'CKPT') assertCheckpointRoom(document);

  const clampedAfter = Math.max(-1, Math.min(afterPointIndex, group.pointCount - 1));
  const insertIndex = group.startIndex + clampedAfter + 1;
  // On 3D tracks the new gate is seeded from the checkpoints it goes between, as linked.
  const seed =
    pointSectionName === 'CKPT'
      ? clampedAfter >= 0
        ? seedNewCheckpoint(document, position, group.startIndex + clampedAfter, 'next', checkpointWidth)
        : seedNewCheckpoint(document, position, group.startIndex, 'prev', checkpointWidth)
      : null;
  const record = seed
    ? seed.record
    : pointSectionName === 'CKPT'
      ? createCheckpointRecord(position, checkpointWidth)
      : createKmpPointRecord(pointSectionName, position);
  const insertOffset = pointSection.offset + 8 + insertIndex * record.length;
  const inserted = insertBytesAfterSectionRecord(document, pointSectionName, pointSection.offset, insertOffset, record, true, seed?.gate);
  const groups = graph.groups.map((candidate) => ({
    ...candidate,
    prevGroups: [...candidate.prevGroups],
    nextGroups: [...candidate.nextGroups],
    startIndex: candidate.index === groupIndex ? candidate.startIndex : candidate.startIndex + (candidate.startIndex >= insertIndex ? 1 : 0),
    pointCount: candidate.index === groupIndex ? candidate.pointCount + 1 : candidate.pointCount,
  }));
  const out = replaceKmpSectionPayload(parseKmp(inserted), graph.groupSection, buildPathGroupPayload(groups), groups.length);
  if (pointSectionName !== 'CKPT') return out;
  const moved = (index: number | null) => (index === null ? null : index >= insertIndex ? index + 1 : index);
  const relinked = relinkCheckpoints(document, out, moved);
  // The game link the insert splits (anchor to its linked neighbour) goes through the new checkpoint.
  const anchor = clampedAfter >= 0 ? group.startIndex + clampedAfter : group.startIndex;
  const neighbour = linkedCheckpointOf(document, anchor, clampedAfter >= 0 ? 'next' : 'prev');
  return clampedAfter >= 0
    ? spliceCheckpointBytes(relinked, moved(anchor), insertIndex, moved(neighbour), 'after')
    : spliceCheckpointBytes(relinked, moved(neighbour), insertIndex, moved(anchor), 'before');
}

export function forkKmpPathPoint(
  document: KmpDocument,
  pointSectionName: InsertableKmpPathPointSection,
  groupIndex: number,
  localPointIndex: number,
  position: Vec3,
  checkpointWidth = 1200,
): Uint8Array {
  const initialGraph = document.pathGraphs.find((candidate) => candidate.pointSection === pointSectionName);
  const initialGroup = initialGraph?.groups[groupIndex];
  if (!initialGraph || !initialGroup) throw new Error(`Cannot fork ${pointSectionName}: group ${groupIndex} is missing.`);
  if (localPointIndex < 0 || localPointIndex >= initialGroup.pointCount) throw new Error(`Cannot fork ${pointSectionName}: point ${localPointIndex} is outside group ${groupIndex}.`);
  if (pointSectionName === 'CKPT') assertCheckpointRoom(document);

  let working = document;
  if (localPointIndex < initialGroup.pointCount - 1) working = parseKmp(splitKmpPathGroup(document, pointSectionName, groupIndex, localPointIndex));
  const graph = working.pathGraphs.find((candidate) => candidate.pointSection === pointSectionName);
  if (!graph) throw new Error(`Cannot fork ${pointSectionName}: path graph is missing after split.`);
  if (graph.groups.length >= 0xff) throw new Error(`Cannot fork ${pointSectionName}: maximum group count reached.`);
  const branchGroup = graph.groups[groupIndex];
  if (!branchGroup) throw new Error(`Cannot fork ${pointSectionName}: branch source group ${groupIndex} is missing.`);
  if (branchGroup.nextGroups.length >= 6) throw new Error(`Cannot fork ${pointSectionName}: source group ${groupIndex} already has the maximum number of outgoing links.`);

  const pointSection = working.sections.find((candidate) => candidate.name === pointSectionName);
  if (!pointSection) throw new Error(`Cannot fork ${pointSectionName}: point section is missing.`);
  // On 3D tracks the branch's first gate is seeded from the checkpoint it forks off.
  const seed = pointSectionName === 'CKPT' ? seedNewCheckpoint(working, position, branchGroup.startIndex + branchGroup.pointCount - 1, null, checkpointWidth) : null;
  const record = seed
    ? seed.record
    : pointSectionName === 'CKPT'
      ? createCheckpointRecord(position, checkpointWidth)
      : createKmpPointRecord(pointSectionName, position);
  const appended = appendKmpRecord(working, pointSectionName, record, seed?.gate);
  const appendedDoc = parseKmp(appended);
  const appendedGraph = appendedDoc.pathGraphs.find((candidate) => candidate.pointSection === pointSectionName);
  const appendedPointSection = appendedDoc.sections.find((candidate) => candidate.name === pointSectionName);
  if (!appendedGraph || !appendedPointSection) throw new Error(`Cannot fork ${pointSectionName}: appended path data is missing.`);

  const newPointIndex = appendedPointSection.count - 1;
  const newGroupIndex = appendedGraph.groups.length;
  const groups = appendedGraph.groups.map((candidate) => ({
    ...candidate,
    prevGroups: [...candidate.prevGroups],
    nextGroups: [...candidate.nextGroups],
  }));
  groups[groupIndex] = {
    ...groups[groupIndex],
    nextGroups: [...groups[groupIndex].nextGroups, newGroupIndex],
  };
  groups.push({
    section: appendedGraph.groupSection,
    linkFlags: 0,
    index: newGroupIndex,
    startIndex: newPointIndex,
    pointCount: 1,
    prevGroups: [groupIndex],
    nextGroups: [],
  });
  const out = replaceKmpSectionPayload(appendedDoc, appendedGraph.groupSection, buildPathGroupPayload(groups), groups.length);
  return pointSectionName === 'CKPT' ? relinkCheckpoints(working, out, sameIndex) : out;
}

function appendKmpRecord(document: KmpDocument, sectionName: string, record: Uint8Array, checkpointGate?: CheckpointGate3D): Uint8Array {
  const reader = new BinReader(document.original.slice().buffer);
  const sectionCount = reader.u16(0x08);
  const headerSize = reader.u16(0x0a);
  const offsetsStart = 0x10;
  const offsetSlots = Array.from({ length: sectionCount }, (_, i) => offsetsStart + i * 4);
  const offsets = offsetSlots.map((slot) => headerSize + reader.u32(slot));
  const sectionIndex = offsets.findIndex((offset) => reader.ascii(offset, 4) === sectionName);
  if (sectionIndex < 0) throw new Error(`Cannot add ${sectionName}: section is missing.`);

  const sectionOffset = offsets[sectionIndex];
  const currentCount = reader.u16(sectionOffset + 4);
  const insertOffset = sectionOffset + 8 + currentCount * record.length;
  const out = new Uint8Array(document.original.length + record.length);
  out.set(document.original.slice(0, insertOffset), 0);
  out.set(record, insertOffset);
  out.set(document.original.slice(insertOffset), insertOffset + record.length);

  const view = new DataView(out.buffer);
  view.setUint32(4, out.length, false);
  view.setUint16(sectionOffset + 4, currentCount + 1, false);
  for (let i = 0; i < offsets.length; i++) {
    if (offsets[i] > sectionOffset) view.setUint32(offsetSlots[i], offsets[i] + record.length - headerSize, false);
  }
  if (sectionName === 'CKPT') return rewriteCheckpointTrailer(document, out, (rows) => [...rows, { music: 0, gate: checkpointGate ?? null }]);
  return keepGateBlockInactive(document, out);
}

function createKmpPointRecord(sectionName: AppendableKmpPointSection, position: Vec3): Uint8Array {
  const recordSize = SECTION_RECORD_SIZE[sectionName];
  const positionOffset = POSITION_OFFSETS[sectionName];
  if (!recordSize || positionOffset === undefined) throw new Error(`Cannot add ${sectionName}: unsupported point section.`);
  const record = new Uint8Array(recordSize);
  const view = new DataView(record.buffer);
  view.setFloat32(positionOffset, position.x, false);
  view.setFloat32(positionOffset + 4, position.y, false);
  view.setFloat32(positionOffset + 8, position.z, false);
  if (sectionName === 'ENPT' || sectionName === 'ITPT') view.setFloat32(0x0c, 10, false);
  return record;
}

/** A checkpoint `width` across along X at `position`, or with the given `ends`. */
function createCheckpointRecord(position: Vec3, width = 1200, ends?: { left: Vec3; right: Vec3 }): Uint8Array {
  const record = new Uint8Array(SECTION_RECORD_SIZE.CKPT);
  const view = new DataView(record.buffer);
  const halfWidth = width / 2;
  view.setFloat32(0x00, ends ? ends.left.x : position.x - halfWidth, false);
  view.setFloat32(0x04, ends ? ends.left.z : position.z, false);
  view.setFloat32(0x08, ends ? ends.right.x : position.x + halfWidth, false);
  view.setFloat32(0x0c, ends ? ends.right.z : position.z, false);
  view.setUint8(0x10, 0xff);
  view.setUint8(0x11, 0xff);
  view.setUint8(0x12, 0);
  view.setUint8(0x13, 0);
  return record;
}

function connectAppendedPathPoint(data: Uint8Array, pointSectionName: 'ENPT' | 'ITPT' | 'CKPT', groupSectionName: 'ENPH' | 'ITPH' | 'CKPH'): Uint8Array {
  const document = parseKmp(data);
  const groupSection = document.sections.find((section) => section.name === groupSectionName);
  const pointSection = document.sections.find((section) => section.name === pointSectionName);
  if (!groupSection || !pointSection) return data;
  if (groupSection.count === 0) return createFirstPathGroup(document, pointSectionName, groupSectionName);
  const graph = document.pathGraphs.find((candidate) => candidate.pointSection === pointSectionName);
  const lastGroup = graph?.groups.at(-1);
  if (!lastGroup || lastGroup.pointCount >= 0xff) return data;
  if (lastGroup.startIndex + lastGroup.pointCount !== pointSection.count - 1) return data;
  const out = new Uint8Array(data);
  new DataView(out.buffer).setUint8(groupSection.offset + 8 + lastGroup.index * 0x10 + 1, lastGroup.pointCount + 1);
  return out;
}

function createFirstPathGroup(document: KmpDocument, pointSectionName: 'ENPT' | 'ITPT' | 'CKPT', groupSectionName: 'ENPH' | 'ITPH' | 'CKPH'): Uint8Array {
  const pointSection = document.sections.find((section) => section.name === pointSectionName);
  const groupSection = document.sections.find((section) => section.name === groupSectionName);
  if (!pointSection || !groupSection || pointSection.count === 0 || pointSection.count > 0xff) return document.original;
  const record = new Uint8Array(SECTION_RECORD_SIZE[groupSectionName]);
  record.fill(0xff, 2, 0x0e);
  record[0] = pointSection.count - 1;
  record[1] = 1;
  return appendKmpRecord(document, groupSectionName, record);
}



function insertBytesAfterSectionRecord(
  document: KmpDocument,
  sectionName: string,
  sectionOffset: number,
  insertOffset: number,
  record: Uint8Array,
  incrementCount = false,
  checkpointGate?: CheckpointGate3D,
): Uint8Array {
  const reader = new BinReader(document.original.slice().buffer);
  const sectionCount = reader.u16(0x08);
  const headerSize = reader.u16(0x0a);
  const offsetsStart = 0x10;
  const offsetSlots = Array.from({ length: sectionCount }, (_, i) => offsetsStart + i * 4);
  const offsets = offsetSlots.map((slot) => headerSize + reader.u32(slot));
  if (!offsets.some((offset) => offset === sectionOffset && reader.ascii(offset, 4) === sectionName)) throw new Error(`Cannot edit ${sectionName}: section is missing.`);
  const sortedOffsets = [...offsets].sort((a, b) => a - b);
  const sortedIndex = sortedOffsets.indexOf(sectionOffset);
  const sectionEnd = sortedOffsets[sortedIndex + 1] ?? document.original.length;
  if (insertOffset < sectionOffset + 8 || insertOffset > sectionEnd) throw new Error(`Cannot edit ${sectionName}: insert position is outside the section.`);

  const out = new Uint8Array(document.original.length + record.length);
  out.set(document.original.slice(0, insertOffset), 0);
  out.set(record, insertOffset);
  out.set(document.original.slice(insertOffset), insertOffset + record.length);

  const view = new DataView(out.buffer);
  view.setUint32(4, out.length, false);
  if (incrementCount) view.setUint16(sectionOffset + 4, reader.u16(sectionOffset + 4) + 1, false);
  if (sectionName === 'POTI') {
    const total = document.routes.reduce((sum, route) => sum + route.points.length, 1);
    if (total > 0xffff) throw new Error('Too many route points.');
    view.setUint16(sectionOffset + 6, total);
  }
  for (let i = 0; i < offsets.length; i++) {
    if (offsets[i] > sectionOffset) view.setUint32(offsetSlots[i], offsets[i] + record.length - headerSize, false);
  }
  if (sectionName === 'CKPT') {
    const index = (insertOffset - sectionOffset - 8) / SECTION_RECORD_SIZE.CKPT;
    return rewriteCheckpointTrailer(document, out, (rows) => [...rows.slice(0, index), { music: 0, gate: checkpointGate ?? null }, ...rows.slice(index)]);
  }
  return keepGateBlockInactive(document, out);
}

function deleteKmpFixedRecord(document: KmpDocument, sectionName: string, index: number): Uint8Array {
  const section = document.sections.find((candidate) => candidate.name === sectionName);
  const recordSize = SECTION_RECORD_SIZE[sectionName] || (section && section.count > 0 && section.data.length % section.count === 0 ? section.data.length / section.count : 0);
  if (!section || !recordSize) throw new Error(`Cannot delete ${sectionName}: section is missing or unsupported.`);
  if (index < 0 || index >= section.count) throw new Error(`Cannot delete ${sectionName}: record ${index} is missing.`);
  const deleteOffset = section.offset + 8 + index * recordSize;
  const out = removeBytesFromSection(document, sectionName, section.offset, deleteOffset, recordSize, true);
  if (sectionName === 'CKPT') return rewriteCheckpointTrailer(document, out, (rows) => rows.filter((_, row) => row !== index));
  return out;
}

function moveKmpFixedRecord(document: KmpDocument, sectionName: string, index: number, direction: -1 | 1): Uint8Array {
  const section = document.sections.find((candidate) => candidate.name === sectionName);
  const recordSize = SECTION_RECORD_SIZE[sectionName] || (section && section.count > 0 && section.data.length % section.count === 0 ? section.data.length / section.count : 0);
  if (!section || !recordSize) throw new Error(`Cannot reorder ${sectionName}: section is missing or unsupported.`);
  const swapIndex = index + direction;
  if (index < 0 || index >= section.count || swapIndex < 0 || swapIndex >= section.count) return document.original;
  const a = section.offset + 8 + index * recordSize;
  const b = section.offset + 8 + swapIndex * recordSize;
  const out = swapByteRanges(document.original, a, b, recordSize);
  if (sectionName === 'CKPT') {
    return rewriteCheckpointTrailer(document, out, (rows) => {
      const next = [...rows];
      [next[index], next[swapIndex]] = [next[swapIndex], next[index]];
      return next;
    });
  }
  return out;
}

interface CheckpointTrailerRow {
  music: number;
  gate: CheckpointGate3D | null;
}

/** The bytes after a CKPT section's entries in `data`, and how much of them the game can see (up to the declared file size). */
function sectionCheckpointTail(data: Uint8Array, section: KmpSection): { tail: Uint8Array; visible: number } {
  const entriesLength = Math.min(section.data.length, section.count * SECTION_RECORD_SIZE.CKPT);
  const fileEnd = Math.min(new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(4, false), data.length);
  return { tail: section.data.subarray(entriesLength), visible: fileEnd - (section.offset + 8 + entriesLength) };
}

/** The RR trailer of a CKPT section in `data`, bounded like the game by the declared file size. */
function readSectionCheckpointTrailer(data: Uint8Array, section: KmpSection): CheckpointTrailer | null {
  const { tail, visible } = sectionCheckpointTail(data, section);
  return readCheckpointTrailer(tail, section.count, section.headerData, visible);
}

/** The CKPT section carries a CK3D block the game ignores only because it runs past the declared file end. */
function checkpointBlockHidden(data: Uint8Array, section: KmpSection): boolean {
  const { tail, visible } = sectionCheckpointTail(data, section);
  return gateBlockHidden(tail, section.count, section.headerData, visible);
}

/**
 * CKPT links are bytes and 0xFF means "none", so a 256th checkpoint (index 255) can't be
 * linked to; at a group boundary its rebuilt link reads as 0xFF and the game follows CKPH.
 */
function assertCheckpointRoom(document: KmpDocument): void {
  const section = document.sections.find((candidate) => candidate.name === 'CKPT');
  if (section && section.count >= MAX_PATH_POINTS) {
    throw new Error(`Cannot add a checkpoint: a track can have at most ${MAX_PATH_POINTS} checkpoints (checkpoint links are bytes and 0xFF means none).`);
  }
}

const sameIndex = (index: number) => index;

/**
 * Rewrites the checkpoints' raw prev/next bytes after an edit that adds, removes or reorders
 * checkpoints or moves group boundaries (`bytes` is `before` edited; `remap` takes a
 * checkpoint's index in `before` to its index in `bytes`, null when it was removed). Standard
 * links are recomputed from the CKPH groups (the rule setCheckpointGraph uses); explicit ones,
 * which the game follows, keep pointing at the same checkpoint (relinkCheckpoint).
 */
function relinkCheckpoints(before: KmpDocument, bytes: Uint8Array, remap: (index: number) => number | null): Uint8Array {
  const document = parseKmp(bytes);
  const groupsOf = (doc: KmpDocument) =>
    (doc.pathGraphs.find((candidate) => candidate.pointSection === 'CKPT')?.groups ?? []).map((group) => ({ start: group.startIndex, length: group.pointCount }));
  const oldGroups = groupsOf(before);
  const newGroups = groupsOf(document);
  const oldCount = before.sections.find((candidate) => candidate.name === 'CKPT')?.count ?? 0;
  const moved = (index: number) => (index >= 0 && index < oldCount ? remap(index) : null);
  const previous = new Map<number, KmpEntity>();
  for (const entity of before.entities) {
    if (entity.section !== 'CKPT' || !entity.checkpoint) continue;
    const to = moved(entity.index);
    if (to !== null) previous.set(to, entity);
  }
  const out = new Uint8Array(bytes);
  for (const entity of document.entities) {
    if (entity.section !== 'CKPT' || !entity.checkpoint) continue;
    const old = previous.get(entity.index);
    const links = relinkCheckpoint(old?.checkpoint ?? entity.checkpoint, old ? old.index : null, entity.index, oldGroups, newGroups, moved);
    out[entity.rawOffset + 0x12] = links.prev;
    out[entity.rawOffset + 0x13] = links.next;
  }
  return out;
}

/** The checkpoint `index` links to that way, as the game resolves the links, or null. */
function linkedCheckpointOf(document: KmpDocument, index: number, link: 'next' | 'prev'): number | null {
  const checkpoints = document.entities.filter((entity) => entity.section === 'CKPT' && entity.checkpoint);
  const source = checkpoints.find((entity) => entity.index === index);
  return source ? resolveCheckpointLinks(index, source.checkpoint!, checkpoints.length, checkpointLinkGroups(document))[link] : null;
}

/** Writes spliceInsertedCheckpoint's link bytes into `bytes` (indices are in `bytes`). */
function spliceCheckpointBytes(bytes: Uint8Array, from: number | null, inserted: number, to: number | null, where: 'before' | 'after'): Uint8Array {
  const document = parseKmp(bytes);
  const checkpoints = document.entities.filter((entity) => entity.section === 'CKPT' && entity.checkpoint).sort((a, b) => a.index - b.index);
  const links = spliceInsertedCheckpoint(
    checkpoints.map((entity) => entity.checkpoint!),
    checkpointLinkGroups(document),
    from,
    inserted,
    to,
    where,
  );
  const out = new Uint8Array(bytes);
  checkpoints.forEach((entity, i) => {
    out[entity.rawOffset + 0x12] = links[i].prev;
    out[entity.rawOffset + 0x13] = links[i].next;
  });
  return out;
}

/**
 * On 3D tracks, a new checkpoint at `position` seeded (seedCheckpointGate) from checkpoint
 * `index` and, with `link`, the checkpoint the game links it to that way: the two the new one
 * goes between, in driving order. Null on 2D tracks.
 */
function seedNewCheckpoint(document: KmpDocument, position: Vec3, index: number, link: 'next' | 'prev' | null, width: number): { record: Uint8Array; gate: CheckpointGate3D } | null {
  if (!document.checkpoints3D) return null;
  const checkpoints = document.entities.filter((entity) => entity.section === 'CKPT' && entity.checkpoint);
  const byIndex = new Map(checkpoints.map((entity) => [entity.index, entity]));
  const source = byIndex.get(index);
  const linked = source && link ? resolveCheckpointLinks(index, source.checkpoint!, checkpoints.length, checkpointLinkGroups(document))[link] : null;
  const other = linked === null ? undefined : byIndex.get(linked);
  const ordered = link === 'prev' ? [other, source] : [source, other];
  const sources = ordered.flatMap((entity) => {
    const cp = entity?.checkpoint;
    return cp?.up && cp.heightAbove !== undefined && cp.heightBelow !== undefined ? [{ left: cp.left, right: cp.right, up: cp.up, heightAbove: cp.heightAbove, heightBelow: cp.heightBelow }] : [];
  });
  const seed = seedCheckpointGate(position, sources, kmpGravityFieldUpAt(document, position), width);
  return { record: createCheckpointRecord(position, width, seed), gate: seed.gate };
}

/**
 * Raw edits write the real file size. A CK3D block the game ignores only because it runs past
 * the old declared size would then turn active, so it is dropped (parseKmp warns about it).
 */
function keepGateBlockInactive(before: KmpDocument, out: Uint8Array): Uint8Array {
  const original = before.original;
  if (before.checkpoints3D || new DataView(original.buffer, original.byteOffset, original.byteLength).getUint32(4, false) >= original.length) return out;
  const after = parseKmp(out);
  const section = after.sections.find((candidate) => candidate.name === 'CKPT');
  if (!after.checkpoints3D || !section) return out;
  const entriesLength = section.count * SECTION_RECORD_SIZE.CKPT;
  const tail = withoutActiveGateBlock(section.data.subarray(entriesLength), section.count, section.headerData);
  const payload = new Uint8Array(entriesLength + tail.length);
  payload.set(section.data.subarray(0, entriesLength), 0);
  payload.set(tail, entriesLength);
  return replaceKmpSectionPayload(after, 'CKPT', payload, section.count);
}

/** Absolute offset of checkpoint `index`'s CK3D entry, or null when the track is 2D. */
function checkpointGateOffset(document: KmpDocument, index: number): number | null {
  if (!document.checkpoints3D) return null;
  const section = document.sections.find((candidate) => candidate.name === 'CKPT');
  if (!section || index < 0 || index >= section.count) return null;
  const tail = section.offset + 8 + section.count * SECTION_RECORD_SIZE.CKPT;
  return tail + section.count + checkpointMusicPadding(section.count) + CK3D_HEADER_SIZE + index * CK3D_ENTRY_SIZE;
}

/**
 * The Retro Rewind trailer after the CKPT entries holds one row (music byte, 3D gate) per
 * checkpoint, in checkpoint order. `bytes` is `before` with CKPT records added, removed or
 * swapped; `edit` applies the same change to the rows, and the trailer is rebuilt to match:
 * zero padding, and a stale CK3D block in the opaque suffix is dropped (it could turn active
 * at its new place). Tracks without the trailer come back unchanged.
 */
function rewriteCheckpointTrailer(before: KmpDocument, bytes: Uint8Array, edit: (rows: CheckpointTrailerRow[]) => CheckpointTrailerRow[]): Uint8Array {
  const beforeSection = before.sections.find((candidate) => candidate.name === 'CKPT');
  const trailer = beforeSection ? readSectionCheckpointTrailer(before.original, beforeSection) : null;
  if (!trailer) return bytes;
  const rows = edit(trailer.music.map((music, i) => ({ music, gate: trailer.gates?.[i] ?? null })));
  const after = parseKmp(bytes);
  const section = after.sections.find((candidate) => candidate.name === 'CKPT');
  if (!section || rows.length !== section.count) throw new Error('Cannot edit CKPT: the checkpoint music/3D data went out of sync.');
  const tail = writeCheckpointTrailer({
    music: rows.map((row) => row.music),
    padding: new Uint8Array(checkpointMusicPadding(rows.length)),
    // A block for no checkpoints is one the game ignores.
    gates: trailer.gates && rows.length > 0 ? rows.map((row) => row.gate ?? defaultCheckpointGate(0, 0)) : null,
    rest: relaidCheckpointSuffix(trailer.rest),
  });
  const entriesLength = section.count * SECTION_RECORD_SIZE.CKPT;
  const payload = new Uint8Array(entriesLength + tail.length);
  payload.set(section.data.subarray(0, entriesLength), 0);
  payload.set(tail, entriesLength);
  return replaceKmpSectionPayload(after, 'CKPT', payload, section.count);
}

function deleteKmpPathPoint(document: KmpDocument, entity: KmpEntity, pointSectionName: 'ENPT' | 'ITPT' | 'CKPT', groupSectionName: 'ENPH' | 'ITPH' | 'CKPH'): Uint8Array {
  const graph = document.pathGraphs.find((candidate) => candidate.pointSection === pointSectionName);
  const withoutPoint = parseKmp(deleteKmpFixedRecord(document, pointSectionName, entity.index));
  if (!graph) return withoutPoint.original;

  const keptGroups = graph.groups
    .map((group) => {
      const startIndex = entity.index < group.startIndex ? group.startIndex - 1 : group.startIndex;
      const pointCount = entity.index >= group.startIndex && entity.index < group.startIndex + group.pointCount ? group.pointCount - 1 : group.pointCount;
      return { ...group, startIndex, pointCount };
    })
    .filter((group) => group.pointCount > 0 && group.startIndex >= 0 && group.startIndex + group.pointCount <= (withoutPoint.sections.find((section) => section.name === pointSectionName)?.count ?? 0));
  const remap = new Map<number, number>();
  keptGroups.forEach((group, index) => remap.set(group.index, index));
  const remapLinks = (links: number[]) => links.map((link) => remap.get(link)).filter((link): link is number => link !== undefined);
  const payload = buildPathGroupPayload(keptGroups.map((group) => ({
    ...group,
    prevGroups: remapLinks(group.prevGroups),
    nextGroups: remapLinks(group.nextGroups),
  })));
  return replaceKmpSectionPayload(withoutPoint, groupSectionName, payload, keptGroups.length);
}

function moveKmpPotiPoint(document: KmpDocument, routeIndex: number, pointIndex: number, direction: -1 | 1): Uint8Array {
  const route = document.routes[routeIndex];
  if (!route) throw new Error(`Cannot reorder POTI node: route ${routeIndex} is missing.`);
  const swapIndex = pointIndex + direction;
  if (pointIndex < 0 || pointIndex >= route.points.length || swapIndex < 0 || swapIndex >= route.points.length) return document.original;
  return swapByteRanges(document.original, route.points[pointIndex].rawOffset, route.points[swapIndex].rawOffset, 0x10);
}

function deleteKmpPotiPoint(document: KmpDocument, routeIndex: number, pointIndex: number): Uint8Array {
  const route = document.routes[routeIndex];
  const section = document.sections.find((candidate) => candidate.name === 'POTI');
  if (!route || !section) throw new Error(`Cannot delete POTI node: route ${routeIndex} is missing.`);
  if (pointIndex < 0 || pointIndex >= route.points.length) throw new Error(`Cannot delete POTI node: node ${pointIndex} is missing.`);
  if (route.points.length === 1) {
    const file = readKmpFile(document.original);
    file.routes.splice(routeIndex, 1);
    const remap = (index: number, none = 0xff) => index === none || index < routeIndex ? index : index === routeIndex ? none : index - 1;
    for (const object of file.objects) object.routeIndex = remap(object.routeIndex, 0xffff);
    for (const camera of file.cameras) if (cameraUsesRoute(camera.type)) camera.routeIndex = remap(camera.routeIndex);
    for (const area of file.areas) if (area.type === 3) area.routeIndex = remap(area.routeIndex);
    return writeKmpFile(file);
  }
  const point = route.points[pointIndex];
  const out = removeBytesFromSection(document, 'POTI', section.offset, point.rawOffset, 0x10, false);
  const view = new DataView(out.buffer);
  view.setUint16(route.rawOffset, route.points.length - 1);
  view.setUint16(section.offset + 6, document.routes.reduce((sum, r) => sum + r.points.length, -1));
  return out;
}

function removeBytesFromSection(document: KmpDocument, sectionName: string, sectionOffset: number, deleteOffset: number, byteLength: number, decrementCount: boolean): Uint8Array {
  const reader = new BinReader(document.original.slice().buffer);
  const sectionCount = reader.u16(0x08);
  const headerSize = reader.u16(0x0a);
  const offsetsStart = 0x10;
  const offsetSlots = Array.from({ length: sectionCount }, (_, i) => offsetsStart + i * 4);
  const offsets = offsetSlots.map((slot) => headerSize + reader.u32(slot));
  if (!offsets.some((offset) => offset === sectionOffset && reader.ascii(offset, 4) === sectionName)) throw new Error(`Cannot edit ${sectionName}: section is missing.`);
  const sortedOffsets = [...offsets].sort((a, b) => a - b);
  const sortedIndex = sortedOffsets.indexOf(sectionOffset);
  const sectionEnd = sortedOffsets[sortedIndex + 1] ?? document.original.length;
  if (byteLength < 0 || deleteOffset < sectionOffset + 8 || deleteOffset + byteLength > sectionEnd) throw new Error(`Cannot edit ${sectionName}: delete range is outside the section.`);

  const out = new Uint8Array(document.original.length - byteLength);
  out.set(document.original.slice(0, deleteOffset), 0);
  out.set(document.original.slice(deleteOffset + byteLength), deleteOffset);

  const view = new DataView(out.buffer);
  view.setUint32(4, out.length, false);
  if (decrementCount) view.setUint16(sectionOffset + 4, Math.max(0, reader.u16(sectionOffset + 4) - 1), false);
  for (let i = 0; i < offsets.length; i++) {
    if (offsets[i] > sectionOffset) view.setUint32(offsetSlots[i], offsets[i] - byteLength - headerSize, false);
  }
  return keepGateBlockInactive(document, out);
}

function replaceKmpSectionPayload(document: KmpDocument, sectionName: string, payload: Uint8Array, count: number, guardGateBlock = true): Uint8Array {
  const section = document.sections.find((candidate) => candidate.name === sectionName);
  if (!section) throw new Error(`Cannot replace ${sectionName}: section is missing.`);
  const reader = new BinReader(document.original.slice().buffer);
  const sectionCount = reader.u16(0x08);
  const headerSize = reader.u16(0x0a);
  const offsetsStart = 0x10;
  const offsetSlots = Array.from({ length: sectionCount }, (_, i) => offsetsStart + i * 4);
  const offsets = offsetSlots.map((slot) => headerSize + reader.u32(slot));
  const sortedOffsets = [...offsets].sort((a, b) => a - b);
  const sortedIndex = sortedOffsets.indexOf(section.offset);
  const payloadStart = section.offset + 8;
  const payloadEnd = sortedOffsets[sortedIndex + 1] ?? document.original.length;
  const delta = payload.length - (payloadEnd - payloadStart);

  const out = new Uint8Array(document.original.length + delta);
  out.set(document.original.slice(0, payloadStart), 0);
  out.set(payload, payloadStart);
  out.set(document.original.slice(payloadEnd), payloadStart + payload.length);

  const view = new DataView(out.buffer);
  view.setUint32(4, out.length, false);
  view.setUint16(section.offset + 4, count, false);
  for (let i = 0; i < offsets.length; i++) {
    if (offsets[i] > section.offset) view.setUint32(offsetSlots[i], offsets[i] + delta - headerSize, false);
  }
  return guardGateBlock ? keepGateBlockInactive(document, out) : out;
}

function swapByteRanges(data: Uint8Array, a: number, b: number, byteLength: number): Uint8Array {
  const out = new Uint8Array(data);
  const first = out.slice(a, a + byteLength);
  out.copyWithin(a, b, b + byteLength);
  out.set(first, b);
  return out;
}

function patchKmpVec3(document: KmpDocument, entity: KmpEntity, relativeOffset: number, value: Vec3): Uint8Array {
  const out = new Uint8Array(document.original);
  const view = new DataView(out.buffer);
  const base = entity.rawOffset + relativeOffset;
  view.setFloat32(base, value.x, false);
  view.setFloat32(base + 4, value.y, false);
  view.setFloat32(base + 8, value.z, false);
  return out;
}

function parsePathGraphs(reader: BinReader, sections: KmpSection[], entities: KmpEntity[], warnings: string[]): KmpPathGraph[] {
  return [
    parsePathGraph(reader, sections, entities, 'ENPT', 'ENPH', warnings),
    parsePathGraph(reader, sections, entities, 'ITPT', 'ITPH', warnings),
    parsePathGraph(reader, sections, entities, 'CKPT', 'CKPH', warnings),
  ].filter((graph): graph is KmpPathGraph => graph !== null);
}

function parsePathGraph(
  reader: BinReader,
  sections: KmpSection[],
  entities: KmpEntity[],
  pointSection: KmpPathGraph['pointSection'],
  groupSection: KmpPathGraph['groupSection'],
  warnings: string[],
): KmpPathGraph | null {
  const points = entities.filter((entity) => entity.section === pointSection);
  const pointCount = points.length;
  const section = sections.find((candidate) => candidate.name === groupSection);
  if (!section || section.count === 0) return null;

  const groups: KmpPathGroup[] = [];
  const edges: KmpPathGraph['edges'] = [];
  for (let index = 0; index < section.count; index++) {
    const offset = section.offset + 8 + index * 0x10;
    if ((index + 1) * 0x10 > section.data.length) break;
    const group: KmpPathGroup = {
      section: groupSection,
      index,
      startIndex: reader.u8(offset),
      pointCount: reader.u8(offset + 1),
      prevGroups: readGroupLinks(reader, offset + 2, section.count),
      nextGroups: readGroupLinks(reader, offset + 8, section.count),
      linkFlags: reader.u16(offset + 0x0e),
    };
    groups.push(group);

    const endExclusive = group.startIndex + group.pointCount;
    if (group.startIndex >= pointCount || endExclusive > pointCount) {
      warnings.push(`${groupSection} group ${index} references points outside ${pointSection}.`);
      continue;
    }
    for (let point = group.startIndex; point < endExclusive; point++) {
      if (pointSection !== 'CKPT') points[point].routeGroup = group;
      if (point + 1 < endExclusive) edges.push({ from: point, to: point + 1, kind: 'sequence' });
    }
  }

  for (const group of groups) {
    const lastPoint = group.startIndex + group.pointCount - 1;
    for (const nextGroupIndex of group.nextGroups) {
      const nextGroup = groups[nextGroupIndex];
      if (!nextGroup) continue;
      edges.push({ from: lastPoint, to: nextGroup.startIndex, kind: 'group' });
    }
  }

  return { pointSection, groupSection, groups, edges };
}

function readGroupLinks(reader: BinReader, offset: number, groupCount: number): number[] {
  const links: number[] = [];
  for (let i = 0; i < 6; i++) {
    const value = reader.u8(offset + i);
    if (value !== 0xff && value < groupCount) links.push(value);
  }
  return links;
}

function normalizeGroupLinks(links: number[], groupCount: number): number[] {
  const out: number[] = [];
  for (const link of links) {
    const value = Math.trunc(link);
    if (!Number.isFinite(value) || value < 0 || value >= groupCount || out.includes(value)) continue;
    out.push(value);
    if (out.length >= 6) break;
  }
  return out;
}

function writeGroupLinks(dst: Uint8Array, offset: number, links: number[], groupCount: number): void {
  dst.fill(0xff, offset, offset + 6);
  const normalized = normalizeGroupLinks(links, groupCount);
  for (let i = 0; i < normalized.length; i++) dst[offset + i] = normalized[i];
}

function buildPathGroupPayload(groups: KmpPathGroup[]): Uint8Array {
  const payload = new Uint8Array(groups.length * 0x10);
  const view = new DataView(payload.buffer);
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    payload[i * 0x10] = group.startIndex & 0xff;
    payload[i * 0x10 + 1] = group.pointCount & 0xff;
    writeGroupLinks(payload, i * 0x10 + 2, group.prevGroups, groups.length);
    writeGroupLinks(payload, i * 0x10 + 8, group.nextGroups, groups.length);
    view.setUint16(i * 0x10 + 0x0e, group.linkFlags, false);
  }
  return payload;
}

function parseRoutes(reader: BinReader, sections: KmpSection[], warnings: string[]): KmpRoute[] {
  const section = sections.find((candidate) => candidate.name === 'POTI');
  if (!section) return [];
  const routes: KmpRoute[] = [];
  let offset = section.offset + 8;
  for (let index = 0; index < section.count; index++) {
    if (offset + 4 > reader.buffer.byteLength) break;
    const rawOffset = offset;
    const pointCount = reader.u16(offset);
    const setting1 = reader.u8(offset + 2);
    const setting2 = reader.u8(offset + 3);
    offset += 4;
    const points: KmpRoutePoint[] = [];
    for (let point = 0; point < pointCount; point++) {
      if (offset + 0x10 > reader.buffer.byteLength) {
        warnings.push(`POTI route ${index} is truncated.`);
        break;
      }
      points.push({
        position: readVec3(reader, offset),
        setting1: reader.u16(offset + 0x0c),
        setting2: reader.u16(offset + 0x0e),
        rawOffset: offset,
        routeIndex: index,
        pointIndex: point,
      });
      offset += 0x10;
    }
    routes.push({ index, rawOffset, setting1, setting2, points });
  }
  return routes;
}

export function isMoonviewVehicle(objectId: number): boolean {
  return objectId === 0xd0 || objectId === 0xd1 || objectId === 0xde || objectId === 0xf3;
}

function routePointEntities(routes: KmpRoute[], records: KmpEntity[]): KmpEntity[] {
  const owners = new Map<number, RouteOwner>();
  for (const { objectId, routeIndex, camera, area } of records) {
    if (camera && cameraUsesRoute(camera.type) && camera.routeIndex !== 0xff) owners.set(camera.routeIndex, 'generic');
    if (area?.type === 3 && area.routeIndex !== 0xff) owners.set(area.routeIndex, 'generic');
    if (objectId === undefined || routeIndex === undefined || routeIndex === 0xffff) continue;
    const owner = objectId === 0x191 ? 'goomba' : isMoonviewVehicle(objectId) ? 'traffic' : 'generic';
    const previous = owners.get(routeIndex);
    owners.set(routeIndex, previous && previous !== owner ? 'generic' : owner);
  }
  let globalIndex = 0;
  return routes.flatMap((route) =>
    route.points.map<KmpEntity>((point) => ({
      id: `POTI-${route.index}-${point.pointIndex}`,
      section: 'POTI',
      index: globalIndex++,
      position: point.position,
      routePoint: { routeIndex: route.index, pointIndex: point.pointIndex },
      poti: {
        owner: owners.get(route.index) ?? 'generic',
        routeSetting1: route.setting1,
        routeSetting2: route.setting2,
        pointSetting1: point.setting1,
        pointSetting2: point.setting2,
      },
      rawOffset: point.rawOffset,
      recordSize: 0x10,
    })),
  );
}

function createGobjRecord(objectId: number, position: Vec3, rotation?: Vec3): Uint8Array {
  const out = new Uint8Array(SECTION_RECORD_SIZE.GOBJ);
  const view = new DataView(out.buffer);
  view.setUint16(0x00, objectId & 0xffff, false);
  view.setUint16(0x02, 0, false);
  view.setFloat32(0x04, position.x, false);
  view.setFloat32(0x08, position.y, false);
  view.setFloat32(0x0c, position.z, false);
  view.setFloat32(0x10, rotation?.x ?? 0, false);
  view.setFloat32(0x14, rotation?.y ?? 0, false);
  view.setFloat32(0x18, rotation?.z ?? 0, false);
  view.setFloat32(0x1c, 1, false);
  view.setFloat32(0x20, 1, false);
  view.setFloat32(0x24, 1, false);
  writeGobjBehavior(view, objectId);
  return out;
}

export function objectPlacementSettings(objectId: number): number[] {
  const settings = objectId === 0x191 ? [600, 40, 120] : objectId === 0x194 ? [360] : isMoonviewVehicle(objectId) ? [0, 30, 70] : [];
  return Array.from({ length: 8 }, (_, i) => settings[i] ?? 0);
}

function writeGobjBehavior(view: DataView, objectId: number) {
  const settings = objectPlacementSettings(objectId);
  view.setUint16(0x28, 0xffff, false);
  for (let i = 0; i < 8; i++) view.setUint16(0x2a + i * 2, settings[i] ?? 0, false);
  view.setUint16(0x3a, 0x003f, false);
}

function createAreaRecord(position: Vec3): Uint8Array {
  const out = new Uint8Array(SECTION_RECORD_SIZE.AREA);
  const view = new DataView(out.buffer);
  view.setUint8(0x00, 0);
  view.setUint8(0x01, 0);
  view.setUint8(0x02, 0xff);
  view.setUint8(0x03, 0);
  view.setFloat32(0x04, position.x, false);
  view.setFloat32(0x08, position.y, false);
  view.setFloat32(0x0c, position.z, false);
  view.setFloat32(0x10, 0, false);
  view.setFloat32(0x14, 0, false);
  view.setFloat32(0x18, 0, false);
  view.setFloat32(0x1c, 1, false);
  view.setFloat32(0x20, 1, false);
  view.setFloat32(0x24, 1, false);
  view.setUint16(0x28, 0, false);
  view.setUint16(0x2a, 0, false);
  view.setUint8(0x2c, 0xff);
  view.setUint8(0x2d, 0xff);
  view.setUint16(0x2e, 0, false);
  return out;
}

function createCameraRecord(position: Vec3): Uint8Array {
  const out = new Uint8Array(SECTION_RECORD_SIZE.CAME);
  const view = new DataView(out.buffer);
  view.setUint8(0x00, 0);
  view.setUint8(0x01, 0);
  view.setUint8(0x02, 0);
  view.setUint8(0x03, 0xff);
  view.setUint16(0x04, 0, false);
  view.setUint16(0x06, 0, false);
  view.setUint16(0x08, 0, false);
  view.setUint8(0x0a, 0);
  view.setUint8(0x0b, 0);
  view.setFloat32(0x0c, position.x, false);
  view.setFloat32(0x10, position.y, false);
  view.setFloat32(0x14, position.z, false);
  view.setFloat32(0x18, 0, false);
  view.setFloat32(0x1c, 0, false);
  view.setFloat32(0x20, 0, false);
  view.setFloat32(0x24, 0, false);
  view.setFloat32(0x28, 0, false);
  view.setFloat32(0x2c, 0, false);
  view.setFloat32(0x30, 0, false);
  view.setFloat32(0x34, 0, false);
  view.setFloat32(0x38, 0, false);
  view.setFloat32(0x3c, 0, false);
  view.setFloat32(0x40, 0, false);
  view.setFloat32(0x44, 0, false);
  return out;
}

function createPotiPointRecord(position: Vec3): Uint8Array {
  const out = new Uint8Array(0x10);
  const view = new DataView(out.buffer);
  view.setFloat32(0x00, position.x, false);
  view.setFloat32(0x04, position.y, false);
  view.setFloat32(0x08, position.z, false);
  view.setUint16(0x0c, 0, false);
  view.setUint16(0x0e, 0, false);
  return out;
}
