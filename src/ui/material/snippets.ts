// "My nodes": a selection saved by the user and offered in the add-node menu, Unreal's material
// function library without the linking — inserting one pastes plain nodes, values included (the
// same clipboard as Ctrl+C), so editing a snippet's copy never changes another material. Kept in
// localStorage; tested in `graphTools.test.ts`.

import type { GraphClipboard } from './graphModel';

export interface GraphSnippet {
  id: string;
  name: string;
  savedAt: number;
  clipboard: GraphClipboard;
}

const SNIPPETS_KEY = 'mkw.graph.snippets';
/** Enough for a personal library; the oldest go first past it. */
export const SNIPPET_LIMIT = 40;

type ReadStorage = Pick<Storage, 'getItem'> | null;
type WriteStorage = Pick<Storage, 'setItem'> | null;
const browserStorage = (): Storage | null => (typeof localStorage === 'undefined' ? null : localStorage);

export function loadSnippets(storage: ReadStorage = browserStorage()): GraphSnippet[] {
  try {
    const parsed = JSON.parse(storage?.getItem(SNIPPETS_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is GraphSnippet =>
      typeof entry?.id === 'string' && typeof entry?.name === 'string' && entry?.clipboard?.kind === 'mkw-shader-graph' && Array.isArray(entry.clipboard.nodes));
  } catch {
    return [];
  }
}

export function saveSnippets(snippets: readonly GraphSnippet[], storage: WriteStorage = browserStorage()): void {
  try {
    storage?.setItem(SNIPPETS_KEY, JSON.stringify(snippets));
  } catch {
    // A full or private storage just keeps the library for this session.
  }
}

/** The list with a new snippet first; a snippet with the same name is replaced. */
export function addSnippet(snippets: readonly GraphSnippet[], name: string, clipboard: GraphClipboard, now = Date.now()): GraphSnippet[] {
  const snippet: GraphSnippet = { id: `snip-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`, name, savedAt: now, clipboard };
  return [snippet, ...snippets.filter((entry) => entry.name !== name)].slice(0, SNIPPET_LIMIT);
}

export function removeSnippet(snippets: readonly GraphSnippet[], id: string): GraphSnippet[] {
  return snippets.filter((entry) => entry.id !== id);
}

/** "Texture 1 + 3 nodes": a name for a selection, from its first node's title. */
export function snippetName(titles: readonly string[], existing: readonly GraphSnippet[]): string {
  const base = titles.length === 0 ? 'Snippet' : titles.length === 1 ? titles[0] : `${titles[0]} + ${titles.length - 1} node${titles.length === 2 ? '' : 's'}`;
  const taken = new Set(existing.map((entry) => entry.name));
  if (!taken.has(base)) return base;
  for (let index = 2; ; index++) if (!taken.has(`${base} (${index})`)) return `${base} (${index})`;
}
