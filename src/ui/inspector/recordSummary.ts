/**
 * Plain names and one-line descriptions for every kind of track record, for the Details header.
 * Names match the Outliner's folders.
 */
import { GRAVITY_AREA_TYPE } from '../../lib/gravityField';
import type { KmpEntity } from '../../lib/kmp';

/** The kinds of record the Details panel knows how to describe, keyed off the KMP section. */
export type KmpRecordKind =
  | 'object'
  | 'checkpoint'
  | 'enemyPoint'
  | 'itemPoint'
  | 'routePoint'
  | 'area'
  | 'camera'
  | 'respawn'
  | 'cannon'
  | 'startPoint'
  | 'battleFinish'
  | 'stage'
  | 'unknown';

interface RecordKindText {
  /** Singular, sentence case. */
  typeName: string;
  plural: string;
  /** What it does in the game, one sentence. */
  description: string;
}

const RECORD_TEXT: Record<KmpRecordKind, RecordKindText> = {
  object: { typeName: 'Object', plural: 'Objects', description: 'A prop, hazard or pickup placed on the track.' },
  checkpoint: { typeName: 'Checkpoint', plural: 'Checkpoints', description: 'A line across the road that tracks race position and counts laps.' },
  enemyPoint: { typeName: 'Driver route point', plural: 'Driver route points', description: 'A point on the line the computer drivers follow.' },
  itemPoint: { typeName: 'Item route point', plural: 'Item route points', description: 'A point on the path red shells and Bullet Bills follow.' },
  routePoint: { typeName: 'Object route point', plural: 'Object route points', description: 'A point on a path that a moving object or camera follows.' },
  area: { typeName: 'Area', plural: 'Areas', description: 'A volume that changes something while a driver is inside it.' },
  camera: { typeName: 'Camera', plural: 'Cameras', description: 'A camera shot for the opening flyover, replays or the finish.' },
  respawn: { typeName: 'Respawn point', plural: 'Respawn points', description: 'Where Lakitu puts a driver back on the road after a fall.' },
  cannon: { typeName: 'Cannon target', plural: 'Cannon targets', description: 'Where a cannon fires drivers to, and how the flight looks.' },
  startPoint: { typeName: 'Start position', plural: 'Start positions', description: 'Where the drivers line up on the starting grid.' },
  battleFinish: { typeName: 'Battle point', plural: 'Battle points', description: 'Where drivers stand at the end of a battle or mission.' },
  stage: { typeName: 'Track settings', plural: 'Track settings', description: 'Track-wide rules: laps, the starting grid and the sun flare.' },
  unknown: { typeName: 'Record', plural: 'Records', description: 'A record in the track layout.' },
};

/** Which record kind a KMP section belongs to. */
export function kmpRecordKind(section: string): KmpRecordKind {
  switch (section) {
    case 'GOBJ':
      return 'object';
    case 'CKPT':
      return 'checkpoint';
    case 'ENPT':
      return 'enemyPoint';
    case 'ITPT':
      return 'itemPoint';
    case 'POTI':
      return 'routePoint';
    case 'AREA':
      return 'area';
    case 'CAME':
      return 'camera';
    case 'JGPT':
      return 'respawn';
    case 'CNPT':
      return 'cannon';
    case 'KTPT':
      return 'startPoint';
    case 'MSPT':
      return 'battleFinish';
    case 'STGI':
      return 'stage';
    default:
      return 'unknown';
  }
}

export interface KmpRecordSummary {
  kind: KmpRecordKind;
  /** Plain-language record type, e.g. "Object" or "Driver route point". */
  typeName: string;
  /** One-line explanation of what the record does. */
  description: string;
  /** Human index, 1-based, matching how the Outliner counts. */
  ordinal: number;
}

const GRAVITY_FIELD_DESCRIPTION = 'A volume with its own gravity: karts drive on walls, ceilings or through loops inside it.';

/** What the Details header needs to introduce a record. */
export function describeKmpRecord(entity: Pick<KmpEntity, 'section' | 'index'> & { area?: { type: number } }): KmpRecordSummary {
  const kind = kmpRecordKind(entity.section);
  const text = RECORD_TEXT[kind];
  const gravity = kind === 'area' && entity.area?.type === GRAVITY_AREA_TYPE;
  return {
    kind,
    typeName: gravity ? 'Gravity field' : text.typeName,
    description: gravity ? GRAVITY_FIELD_DESCRIPTION : text.description,
    ordinal: entity.index + 1,
  };
}

export interface MultiSelectionSummary {
  /** The shared kind, or 'unknown' when the selection mixes kinds. */
  kind: KmpRecordKind;
  /** "12 objects", "3 checkpoints", "5 items". */
  title: string;
  /** "Objects", or the kinds in the selection when mixed: "Objects and checkpoints". */
  typeName: string;
}

/** Header text for several selected records. */
export function describeMultiSelection(entities: readonly Pick<KmpEntity, 'section'>[]): MultiSelectionSummary {
  const kinds = Array.from(new Set(entities.map((entity) => kmpRecordKind(entity.section))));
  const count = entities.length;
  if (kinds.length === 1) {
    const text = RECORD_TEXT[kinds[0]];
    return { kind: kinds[0], title: `${count} ${(count === 1 ? text.typeName : text.plural).toLowerCase()}`, typeName: text.plural };
  }
  const names = kinds.map((kind) => RECORD_TEXT[kind].plural.toLowerCase());
  const joined = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  return { kind: 'unknown', title: `${count} items`, typeName: joined.charAt(0).toUpperCase() + joined.slice(1) };
}

export const KMP_RECORD_KINDS = Object.keys(RECORD_TEXT) as KmpRecordKind[];
