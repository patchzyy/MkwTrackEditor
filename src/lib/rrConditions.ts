import { patchKmpGobjPresenceFlags, type KmpDocument, type KmpEntity } from './kmp';
import type { TrackIssue } from './kmpValidation';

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

type Condition = ReturnType<typeof readObjectCondition>;
type Rules = { objects: boolean; routes: boolean };
const objectRules = { objects: true, routes: false };

function progressStep(lap: number, percent: number) {
  return Math.min(799, (lap - 1) * 100 + percent);
}

function activeAt(rule: Condition, lap: number, percent: number, region: number) {
  if (!rule.mode || (rule.checkpoint && region < 0)) return true;
  let { start, end } = rule;
  let value = rule.checkpoint ? region : lap;
  if (rule.progress) {
    value = progressStep(lap, percent);
    start = progressStep(start, rule.startPercent);
    end = progressStep(end, rule.endPercent);
  }
  const inside = start <= end ? value >= start && value <= end : value >= start || value <= end;
  return inside !== rule.inverted;
}

function routeEnabled(flags: number, lap: number) {
  return !(flags & GROUP_LAPS) || !!(flags & (1 << lap)) === !!(flags & GROUP_INVERT);
}

export function previewRanges(document: KmpDocument, rules: Rules) {
  const regions = new Set<number>();
  const gates = document.entities.filter(e => e.checkpoint);
  let progress = false, checkpoints = false;
  if (rules.objects) {
    for (const entity of document.entities) {
      if (entity.section !== 'GOBJ') continue;
      const rule = readObjectCondition(entity);
      progress ||= rule.progress;
      checkpoints ||= rule.checkpoint;
    }
  }
  if (checkpoints) for (const gate of gates) regions.add(Math.floor(gate.index * 8 / gates.length));
  const finish = gates.find(e => e.checkpoint?.type === 0)?.index ?? 0;
  return { progress, regions: [...regions], initial: gates.length ? Math.floor(finish * 8 / gates.length) : -1 };
}

export function lapPreview(document: KmpDocument, requestedLap: number, rules: Rules = objectRules, percent = 0, region?: number) {
  const { entities } = document;
  const lapCount = Math.min(9, entities.find(e => e.stage)?.stage?.lapCount || 3);
  const lap = Math.min(requestedLap, lapCount);
  const cycleLap = (lap - 1) % Math.min(8, lapCount) + 1;
  const hidden = new Set<string>();
  let hasConditions = false;
  for (const entity of entities) {
    if (rules.objects && entity.section === 'GOBJ') {
      const rule = readObjectCondition(entity);
      if (!rule.mode) continue;
      hasConditions = true;
      if (!lap) break;
      if (rule.checkpoint) region ??= previewRanges(document, rules).initial;
      if (!activeAt(rule, cycleLap, percent, region ?? -1)) hidden.add(entity.id);
    } else if (rules.routes && (entity.section === 'ENPT' || entity.section === 'ITPT')) {
      const flags = entity.routeGroup?.linkFlags ?? 0;
      if (!(flags & GROUP_LAPS)) continue;
      hasConditions = true;
      if (!lap) break;
      if (!routeEnabled(flags, cycleLap)) hidden.add(entity.id);
    }
  }
  return hasConditions ? { lapCount, lap, hidden } : null;
}

export function conditionIssues(document: KmpDocument, rules: Rules): TrackIssue[] {
  const issues: TrackIssue[] = [];
  if (!rules.objects && !rules.routes) return issues;
  const { entities } = document;
  const count = Math.min(8, entities.find(e => e.stage)?.stage?.lapCount || 3);
  const laps = Array.from({ length: count }, (_, i) => i + 1);
  const { regions } = previewRanges(document, rules);
  const overlaps = new Map<string, { rule: Condition; entity: KmpEntity }[]>();
  const warn = (entity: KmpEntity, code: string, message: string) =>
    issues.push({ level: 'warning', code, entityId: entity.id, message });
  for (const entity of entities) {
    if (entity.section !== 'GOBJ' || !rules.objects) continue;
    const rule = readObjectCondition(entity);
    if (!rule.mode) continue;
    const anyMatch = (other?: Condition) => {
      const points = [0];
      for (const range of [rule, other]) {
        if (range?.progress) points.push(range.startPercent % 100, (range.endPercent + 1) % 100);
      }
      const zones = rule.checkpoint || other?.checkpoint ? regions : [-1];
      return laps.some(lap => points.some(percent => zones.some(region =>
        activeAt(rule, lap, percent, region) && (!other || activeAt(other, lap, percent, region)))));
    };
    if (!anyMatch() || !(entity.presenceFlags! & 7)) {
      warn(entity, 'rr.object-unreachable', `Object ${entity.index + 1} cannot appear with these lap, checkpoint and player settings.`);
      continue;
    }
    const { x, y, z } = entity.position;
    const key = [entity.objectId, x, y, z, entity.routeIndex, entity.rotation?.x, entity.rotation?.y, entity.rotation?.z].join('/');
    const siblings = overlaps.get(key) ?? [];
    const conflict = siblings.find(other => (other.entity.presenceFlags! & entity.presenceFlags! & 7) && anyMatch(other.rule));
    if (conflict) warn(entity, 'rr.object-overlap', `Objects ${conflict.entity.index + 1} and ${entity.index + 1} can appear in the same spot at the same time.`);
    siblings.push({ entity, rule });
    overlaps.set(key, siblings);
  }
  if (rules.routes) for (const graph of document.pathGraphs) {
    if (graph.pointSection !== 'ENPT' && graph.pointSection !== 'ITPT') continue;
    const points = entities.filter(e => e.section === graph.pointSection);
    const flags = graph.groups.map(group => points[group.startIndex]?.routeGroup?.linkFlags ?? 0);
    for (const group of graph.groups) {
      const entity = points[group.startIndex];
      if (!entity) continue;
      const label = (graph.pointSection === 'ENPT' ? 'Driver' : 'Item') + ' route ' + (group.index + 1);
      const enabled = laps.filter(lap => routeEnabled(flags[group.index], lap));
      if (!enabled.length) warn(entity, 'rr.route-unreachable', label + ' is disabled on every lap.');
      const next = group.nextGroups.filter(i => i < flags.length);
      const blocked = enabled.filter(lap => next.length && !next.some(i => routeEnabled(flags[i], lap)));
      if (blocked.length) warn(entity, 'rr.route-blocked', label + ' has no enabled exit on lap ' + blocked.join(', ') + '.');
    }
  }
  return issues;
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
