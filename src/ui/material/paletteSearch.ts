// The add-node menu's search: one ranked list across node types, recipes and the user's own
// snippets ("My nodes"), matched on titles, Unreal names and other aliases ("1-x" finds One minus,
// "Constant3Vector" finds Constant colour). Pure; tested in `paletteSearch.test.ts`.

import type { PaletteGroupId } from './nodes/uiRegistry';

export interface PaletteEntry {
  /** `node:<type>`, `recipe:<id>`, `snippet:<id>`. Also what Recent remembers. */
  key: string;
  kind: 'node' | 'recipe' | 'snippet';
  title: string;
  summary: string;
  description?: string;
  keywords: readonly string[];
  /** The heading it is listed under when nothing is typed. */
  group: PaletteGroupId | 'mine';
  groupTitle: string;
  /** Order within the heading. */
  order: number;
  /** The id of the node type, recipe or snippet. */
  ref: string;
}

export interface PaletteSection {
  title: string;
  entries: PaletteEntry[];
}

/** Lower case, accents and punctuation folded: "One-minus" and "oneminus" compare equal. */
function compact(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
}

function words(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/**
 * How well an entry matches a query; 0 when it does not. Exact title, then title prefix, exact
 * alias, word start, a match ignoring spaces and punctuation, then substrings, then the summary.
 * A query of several words matches when every word does, and scores the weakest of them.
 */
export function scoreEntry(entry: PaletteEntry, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const whole = scoreTerm(entry, q);
  if (whole > 0) return whole;
  const parts = q.split(/\s+/).filter(Boolean);
  if (parts.length < 2) return 0;
  let weakest = Infinity;
  for (const part of parts) {
    const score = scoreTerm(entry, part);
    if (score === 0) return 0;
    weakest = Math.min(weakest, score);
  }
  return Math.floor(weakest / 2);
}

function scoreTerm(entry: PaletteEntry, term: string): number {
  const title = entry.title.toLowerCase();
  const compactTerm = compact(term);
  const keywords = entry.keywords.map((keyword) => keyword.toLowerCase());
  if (title === term) return 1000;
  if (keywords.includes(term)) return 900;
  if (title.startsWith(term)) return 800;
  if (compactTerm && keywords.some((keyword) => compact(keyword) === compactTerm)) return 750;
  if (compactTerm && compact(entry.title) === compactTerm) return 740;
  if (words(entry.title).some((word) => word.startsWith(term))) return 600;
  if (compactTerm && compact(entry.title).startsWith(compactTerm)) return 550;
  if (keywords.some((keyword) => keyword.startsWith(term))) return 500;
  if (title.includes(term)) return 400;
  if (keywords.some((keyword) => keyword.includes(term))) return 300;
  if (compactTerm.length >= 3 && keywords.some((keyword) => compact(keyword).includes(compactTerm))) return 250;
  if (entry.summary.toLowerCase().includes(term)) return 100;
  return 0;
}

/** What the menu leads with when nothing is typed: the nodes most graphs are made of. */
export const COMMON_PALETTE_KEYS: readonly string[] = [
  'node:texture',
  'node:constant',
  'node:multiply',
  'node:add',
  'node:lerp',
  'node:panner',
  'node:texCoord',
  'node:vertexColor',
];

/**
 * What the menu shows. Nothing typed: "Common" first (the everyday nodes), then "Recent" (the
 * last few entries used that are still on offer), then every heading in order. Something typed:
 * one ranked list, best match first.
 */
export function searchPalette(
  entries: readonly PaletteEntry[],
  query: string,
  recent: readonly string[] = [],
  groupOrder: readonly string[] = [],
  common: readonly string[] = [],
): PaletteSection[] {
  const q = query.trim();
  if (q) {
    const ranked = entries
      .map((entry, index) => ({ entry, index, score: scoreEntry(entry, q) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map((item) => item.entry);
    return ranked.length > 0 ? [{ title: 'Results', entries: ranked }] : [];
  }
  const sections: PaletteSection[] = [];
  const byKey = new Map(entries.map((entry) => [entry.key, entry]));
  const commonEntries = common.map((key) => byKey.get(key)).filter((entry): entry is PaletteEntry => entry !== undefined);
  if (commonEntries.length > 0) sections.push({ title: 'Common', entries: commonEntries });
  const recentEntries = recent
    .filter((key) => !common.includes(key))
    .map((key) => byKey.get(key))
    .filter((entry): entry is PaletteEntry => entry !== undefined);
  if (recentEntries.length > 0) sections.push({ title: 'Recent', entries: recentEntries });
  const groups = new Map<string, PaletteSection>();
  for (const entry of entries) {
    let section = groups.get(entry.group);
    if (!section) {
      section = { title: entry.groupTitle, entries: [] };
      groups.set(entry.group, section);
    }
    section.entries.push(entry);
  }
  const rank = (group: string) => {
    const index = groupOrder.indexOf(group);
    return index < 0 ? groupOrder.length : index;
  };
  for (const [group, section] of [...groups].sort((a, b) => rank(a[0]) - rank(b[0]))) {
    void group;
    section.entries.sort((a, b) => a.order - b.order);
    sections.push(section);
  }
  return sections;
}

// ---------------------------------------------------------------------------- recent

export const RECENT_LIMIT = 6;
const RECENT_KEY = 'mkw.graph.recentNodes';

/** `key` moved to the front of the list, which stays at most `RECENT_LIMIT` long. */
export function pushRecent(recent: readonly string[], key: string): string[] {
  return [key, ...recent.filter((entry) => entry !== key)].slice(0, RECENT_LIMIT);
}

export function loadRecent(storage: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): string[] {
  try {
    const parsed = JSON.parse(storage?.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string').slice(0, RECENT_LIMIT) : [];
  } catch {
    return [];
  }
}

export function saveRecent(recent: readonly string[], storage: Pick<Storage, 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): void {
  try {
    storage?.setItem(RECENT_KEY, JSON.stringify(recent));
  } catch {
    // A full or private storage loses the list, nothing more.
  }
}
