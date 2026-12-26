import { getObjectFamily, getObjectInfo, type ObjectInfo } from '../objects/objectInfo';
import type { ChoiceOption } from './fields/rows';

const CATEGORY_SINGULAR: Record<ObjectInfo['category'], string> = {
  'Item boxes': 'Item box',
  Enemies: 'Enemy',
  Hazards: 'Hazard',
  Obstacles: 'Obstacle',
  Vehicles: 'Vehicle',
  'Moving platforms': 'Moving platform',
  'Boosts and cannons': 'Boost',
  Scenery: 'Scenery',
  'Crowds and signs': 'Crowd',
  Effects: 'Effect',
  Sound: 'Sound',
  Helpers: 'Helper',
  Unused: 'Unused',
  Other: 'Other',
};

export interface ObjectIdentity {
  /** Human name, e.g. "Lens flare". */
  name: string;
  /** "Object · Effect". */
  typeName: string;
  /** One sentence on what it does in the game. */
  summary: string;
}

/** What the Details header says about a placed object. */
export function objectIdentity(objectId: number): ObjectIdentity {
  const info = getObjectInfo(objectId);
  const category = CATEGORY_SINGULAR[info.category] ?? info.category;
  return {
    name: info.name,
    typeName: category === 'Other' ? 'Object' : `Object · ${category}`,
    summary: info.summary,
  };
}

/** The other members of an object's family ("Large", "With collision"), for the variant picker. */
export function objectFamilyOptions(objectId: number): ChoiceOption[] {
  const family = getObjectFamily(objectId);
  if (!family || family.members.length < 2) return [];
  return family.members.map((member) => ({ value: member.id, label: member.variant ?? member.name }));
}
