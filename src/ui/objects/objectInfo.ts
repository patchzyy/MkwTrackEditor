// What every object is, in plain words: the one place the UI gets an object's name, category
// and description from. Backed by `objectInfoTable.ts` and the retail usage in `objectUsage.json`
// (regenerate with `node scripts/build-object-usage-db.mjs`).
import objectNamesById from '../../generated/mkwObjectNames.json';
import { OBJECT_CATEGORIES, objectInfoRows, type ObjectCategory, type ObjectInfoRow } from './objectInfoTable';
import objectUsage from './objectUsage.json';

export { OBJECT_CATEGORIES, type ObjectCategory } from './objectInfoTable';

export interface ObjectInfo {
  /** Human name, e.g. "Goomba" or "Lens flare". */
  name: string;
  category: ObjectCategory | 'Other';
  /** One sentence on what the object does in the game. */
  summary: string;
  /** Key of the family this object belongs to; objects without variants are their own family. */
  family: string;
  /** Label inside the family ("With collision"), or null when the family has one member. */
  variant: string | null;
  /** False for ids the table does not know (custom or modded objects). */
  known: boolean;
}

export interface ObjectFamily {
  key: string;
  name: string;
  category: ObjectCategory;
  summary: string;
  /** Members in table order; the first is the one placed by default. */
  members: ObjectInfoRow[];
}

/** Family names that are not simply the first member's name minus its variant suffix. */
const FAMILY_NAMES: Record<string, string> = {
  'sound-water': 'Water sound',
  'sound-crowd': 'Crowd sound',
  splash: 'Fall splash',
  'gnd-wave': 'Test wave',
  'highway-traffic': 'Moonview traffic',
  'mall-car': 'Coconut Mall car',
  birds: 'Birds',
  'chain-chomp': 'Chain Chomp',
  'npc-mii': 'Mii spectator',
  screen: 'Video screen',
  'ski-lift': 'Ski lift',
  'mii-obj': 'Mii crowd',
  'mii-obj-shop': 'Coconut Mall Mii group',
  'mii-obj-daisy': 'Daisy Circuit Mii group',
  'mii-statue': 'Mii statue',
  'mii-sign': 'Mii sign',
  'mii-sphinx': 'Mii sphinx',
  'v-stand': 'Viewing stand',
  kanban: 'Tournament barrier',
  cannon: 'Cannon',
  'fire-bar': 'Fire bar',
  'fire-pillar': 'Fire pillar',
  'jump-pad': 'Jump pad',
  belt: 'Conveyor belt',
  crowd: 'Crowd',
  pianta: 'Pianta',
  waterfall: 'Waterfall spray',
  'camera-flash': 'Camera flashes',
  'falling-leaves': 'Leaves',
  'volcano-ground': 'Volcano ground',
  kinoko: 'Bouncy mushroom',
  'dk-tree-gc': 'DK Mountain tree',
  'kinoko-tree': 'Mushroom Gorge tree',
  flag: 'Flag',
  sun: 'Sun',
  noki: 'Noki',
  penguin: 'Penguin',
  bulldozer: 'Bulldozer',
  press: 'Factory press',
  meteor: 'Meteor',
  'ghost-block': 'Ghost Valley falling block',
  woodbox: 'Wooden crate',
};

/** Retail track file names, as players know them. */
const TRACK_NAMES: Record<string, string> = {
  beginner_course: 'Luigi Circuit',
  farm_course: 'Moo Moo Meadows',
  kinoko_course: 'Mushroom Gorge',
  factory_course: "Toad's Factory",
  castle_course: 'Mario Circuit',
  shopping_course: 'Coconut Mall',
  boardcross_course: 'DK Summit',
  truck_course: "Wario's Gold Mine",
  senior_course: 'Daisy Circuit',
  water_course: 'Koopa Cape',
  treehouse_course: 'Maple Treeway',
  volcano_course: 'Grumble Volcano',
  desert_course: 'Dry Dry Ruins',
  ridgehighway_course: 'Moonview Highway',
  koopa_course: "Bowser's Castle",
  rainbow_course: 'Rainbow Road',
  old_peach_gc: 'GCN Peach Beach',
  old_falls_ds: 'DS Yoshi Falls',
  old_obake_sfc: 'SNES Ghost Valley 2',
  old_mario_64: 'N64 Mario Raceway',
  old_sherbet_64: 'N64 Sherbet Land',
  old_heyho_gba: 'GBA Shy Guy Beach',
  old_town_ds: 'DS Delfino Square',
  old_waluigi_gc: 'GCN Waluigi Stadium',
  old_desert_ds: 'DS Desert Hills',
  old_koopa_gba: 'GBA Bowser Castle 3',
  old_donkey_64: "N64 DK's Jungle Parkway",
  old_mario_gc: 'GCN Mario Circuit',
  old_mario_sfc: 'SNES Mario Circuit 3',
  old_garden_ds: 'DS Peach Gardens',
  old_donkey_gc: 'GCN DK Mountain',
  old_koopa_64: "N64 Bowser's Castle",
  block_battle: 'Block Plaza',
  venice_battle: 'Delfino Pier',
  skate_battle: 'Funky Stadium',
  casino_battle: 'Chain Chomp Roulette',
  sand_battle: 'Thwomp Desert',
  old_battle4_sfc: 'SNES Battle Course 4',
  old_battle3_gba: 'GBA Battle Course 3',
  old_matenro_64: 'N64 Skyscraper',
  old_CookieLand_gc: 'GCN Cookie Land',
  old_House_ds: 'DS Twilight House',
  ring_mission: 'Galaxy Colosseum',
  old_mario_gc_b: 'GCN Mario Circuit (credits)',
  ending_demo: 'Credits',
  winningrun_demo: 'Winning run',
  loser_demo: 'Award ceremony',
  draw_demo: 'Award ceremony',
};

const rowsById = new Map<number, ObjectInfoRow>(objectInfoRows.map((row) => [row.id, row]));
const familyKeyOf = (row: ObjectInfoRow) => row.family ?? `id:${row.id}`;

function defaultFamilyName(row: ObjectInfoRow): string {
  return row.name.replace(/\s*\([^)]*\)$/, '').replace(/\s+\d+$/, '');
}

const families: ObjectFamily[] = (() => {
  const byKey = new Map<string, ObjectInfoRow[]>();
  for (const row of objectInfoRows) {
    const key = familyKeyOf(row);
    const list = byKey.get(key);
    if (list) list.push(row);
    else byKey.set(key, [row]);
  }
  return [...byKey].map(([key, members]) => {
    const lead = members.find((member) => member.category !== 'Unused') ?? members[0];
    return {
      key,
      name: members.length === 1 ? lead.name : (FAMILY_NAMES[key] ?? defaultFamilyName(members[0])),
      category: lead.category,
      summary: lead.summary,
      members,
    };
  });
})();
const familiesByKey = new Map(families.map((family) => [family.key, family]));

function humanizeInternalName(raw: string): string {
  return raw
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (first) => first.toUpperCase());
}

/** Name, category and description of an object id. Never throws; unknown ids get a plain fallback. */
export function getObjectInfo(objectId: number): ObjectInfo {
  const row = rowsById.get(objectId);
  if (row) {
    const family = familiesByKey.get(familyKeyOf(row))!;
    return {
      name: row.name,
      category: row.category,
      summary: row.summary,
      family: family.key,
      variant: family.members.length > 1 ? (row.variant ?? row.name) : null,
      known: true,
    };
  }
  const raw = (objectNamesById as Record<string, string>)[String(objectId)];
  return {
    name: raw ? humanizeInternalName(raw) : `Object 0x${objectId.toString(16).toUpperCase()}`,
    category: 'Other',
    summary: 'An object id the game does not define; it may come from a mod.',
    family: `id:${objectId}`,
    variant: null,
    known: false,
  };
}

/** Every object family, in table order. */
export function listObjectFamilies(): readonly ObjectFamily[] {
  return families;
}

export function getObjectFamily(objectId: number): ObjectFamily | null {
  const row = rowsById.get(objectId);
  return row ? (familiesByKey.get(familyKeyOf(row)) ?? null) : null;
}

export function isKnownObjectId(objectId: number): boolean {
  return rowsById.has(objectId);
}

/** Player-facing name of a retail track file name (`castle_course` -> "Mario Circuit"). */
export function retailTrackName(fileName: string): string {
  return TRACK_NAMES[fileName] ?? fileName.replace(/_/g, ' ');
}

/** Retail tracks that place this object, by name, races before battles and scenes. */
export function getObjectUsedIn(objectId: number): string[] {
  const files = (objectUsage as Record<string, string[]>)[String(objectId)] ?? [];
  const names = [...new Set(files.map(retailTrackName))];
  const rank = (name: string) => (name === 'Credits' || name === 'Winning run' || name === 'Award ceremony' || name.endsWith('(credits)') ? 1 : 0);
  return names.sort((a, b) => rank(a) - rank(b));
}

/** "Used in Luigi Circuit, Mario Circuit and 4 more", or null when no retail track uses it. */
export function describeObjectUsage(objectIds: readonly number[], limit = 3): string | null {
  const names = [...new Set(objectIds.flatMap(getObjectUsedIn))];
  if (names.length === 0) return null;
  if (names.length <= limit) return `Used in ${joinNames(names)}`;
  return `Used in ${names.slice(0, limit).join(', ')} and ${names.length - limit} more`;
}

function joinNames(names: string[]): string {
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function isObjectCategory(value: string): value is ObjectCategory {
  return (OBJECT_CATEGORIES as readonly string[]).includes(value);
}
