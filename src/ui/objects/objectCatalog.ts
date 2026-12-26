import type { ObjFlowEntry } from '../../lib/objflow';
import { getKnownObjectName } from '../labels';
import { getObjectInfo } from './objectInfo';

export const featuredObjectIds = [0x65, 0x191, 0x192, 0x194, 0x148, 0xe5, 0xce, 0x197, 0x1a5, 0x162, 0x261] as const;

/** The objects used before ObjFlow.bin is loaded; names come from `objectInfo`. */
export const objectCatalog: Array<{ id: number; label: string; category: string }> = featuredObjectIds.map((id) => ({
  id,
  label: getObjectInfo(id).name,
  category: getObjectInfo(id).category,
}));
export interface ObjectOption {
  id: number;
  label: string;
  detail: string;
}

export function browserObjectTitle(object: (typeof objectCatalog)[number] | ObjFlowEntry): string {
  return getObjectInfo('id' in object ? object.id : object.objectId).name;
}

export function isBrowsableObjectChoice(id: number, label: string, detail: string): boolean {
  const text = `${getKnownObjectName(id) ?? ''} ${label} ${detail}`.toLowerCase();
  return !/(^|\s)(dummy|escalator_group|sound_lift|truckchimsmk|truckchimsmkw)(\s|$)/.test(text);
}
