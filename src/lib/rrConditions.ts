import { patchKmpGobjPresenceFlags, type KmpDocument, type KmpEntity } from './kmp';

export type ObjectConditionField = 'mode' | 'start' | 'end' | 'startPercent' | 'endPercent';

export function readObjectCondition({ presenceFlags = 0, extendedPresence = 0 }: Pick<KmpEntity, 'presenceFlags' | 'extendedPresence'>) {
  const rawMode = (presenceFlags >> 3) & 7;
  // Retail objects often have 0x3f. RR ignores the reserved mode 7.
  const mode = rawMode === 7 ? 0 : rawMode;
  const checkpoint = mode === 2 || mode === 4;
  const progress = mode === 5 || mode === 6;
  return {
    mode,
    checkpoint,
    progress,
    inverted: mode === 3 || mode === 4 || mode === 6,
    start: ((presenceFlags >> 6) & 7) + (checkpoint ? 0 : 1),
    end: ((presenceFlags >> 9) & 7) + (checkpoint ? 0 : 1),
    startPercent: Math.min(100, extendedPresence >> 8),
    endPercent: Math.min(100, extendedPresence & 0xff),
  };
}

/** Retro Rewind evaluates lap and progress ranges on an eight-lap cycle. */
export function lapPreview(document: KmpDocument, requestedLap: number) {
  const { entities } = document;
  const lapCount = Math.min(9, entities.find(e => e.stage)?.stage?.lapCount || 3);
  const lap = Math.min(requestedLap, lapCount);
  const cycleLap = (lap - 1) % Math.min(8, lapCount) + 1;
  const hidden = new Set<string>();
  let hasConditions = false;
  let startRegion: number | undefined;
  for (const entity of entities) {
    if (entity.section !== 'GOBJ') continue;
    const condition = readObjectCondition(entity);
    if (!condition.mode) continue;
    hasConditions = true;
    if (!lap) break;

    let { start, end } = condition;
    let value = cycleLap;
    if (condition.progress) {
      value = (cycleLap - 1) * 100;
      start = Math.min(799, (start - 1) * 100 + condition.startPercent);
      end = Math.min(799, (end - 1) * 100 + condition.endPercent);
    } else if (condition.checkpoint) {
      if (startRegion === undefined) {
        const gates = entities.filter(e => e.checkpoint);
        const finish = gates.find(e => e.checkpoint?.type === 0)?.index ?? 0;
        startRegion = gates.length ? Math.floor(finish * 8 / gates.length) : -1;
      }
      if (startRegion < 0) continue;
      value = startRegion;
    }
    const inside = start <= end ? value >= start && value <= end : value >= start || value <= end;
    if (inside === condition.inverted) hidden.add(entity.id);
  }
  return hasConditions ? { lapCount, lap, hidden } : null;
}

export function patchObjectCondition(document: KmpDocument, entity: KmpEntity, field: ObjectConditionField, value: number): Uint8Array {
  if (entity.section !== 'GOBJ' || entity.recordSize < 0x3c || !Number.isFinite(value)) return document.original;
  const flags = new DataView(document.original.buffer, document.original.byteOffset).getUint16(entity.rawOffset + 0x3a);
  const { mode, progress, checkpoint } = readObjectCondition({ presenceFlags: flags });
  const input = Math.round(value);
  if (field === 'mode') return patchKmpGobjPresenceFlags(document, entity, Math.max(0, Math.min(6, input)) << 3, 0x38);
  if (field === 'startPercent' || field === 'endPercent') {
    const out = patchKmpGobjPresenceFlags(document, entity, (progress ? mode : 5) << 3, 0x38);
    out[entity.rawOffset + (field === 'startPercent' ? 2 : 3)] = Math.max(0, Math.min(100, input));
    return out;
  }
  const shift = field === 'start' ? 6 : 9;
  const index = Math.max(0, Math.min(7, input - (checkpoint ? 0 : 1)));
  return patchKmpGobjPresenceFlags(document, entity, ((mode || 1) << 3) | (index << shift), 0x38 | (7 << shift));
}

export const GROUP_LAPS = 0x1fe;
export const GROUP_INVERT = 0x200;

export function patchRouteCondition(document: KmpDocument, entity: KmpEntity, mask: number, checked: boolean): Uint8Array {
  const group = entity.routeGroup;
  if (!group || !((entity.section === 'ENPT' && group.section === 'ENPH') || (entity.section === 'ITPT' && group.section === 'ITPH'))) return document.original;
  const section = document.sections.find((candidate) => candidate.name === group.section);
  if (!section || group.index < 0 || group.index >= section.count || (group.index + 1) * 0x10 > section.data.length) return document.original;
  const offset = section.offset + 8 + group.index * 0x10 + 0x0e;
  const current = new DataView(document.original.buffer, document.original.byteOffset).getUint16(offset);
  const bits = mask & (GROUP_LAPS | GROUP_INVERT);
  const next = checked ? current | bits : current & ~bits;
  // Multiple selected points may belong to the same group.
  if (current === next) return document.original;
  const out = new Uint8Array(document.original);
  new DataView(out.buffer).setUint16(offset, next, false);
  return out;
}
