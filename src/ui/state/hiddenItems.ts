// What the Outliner eye and H have hidden in the viewport. View state only: it never changes the
// track. Kept per track name in sessionStorage, so it survives a reload but not a new session.

const STORAGE_PREFIX = 'mkw.hidden.';

/** `keys` hidden (or shown again) on top of `current`; the same set back when nothing changes. */
export function setKeysHidden(current: ReadonlySet<string>, keys: readonly string[], hidden: boolean): ReadonlySet<string> {
  if (keys.every((key) => current.has(key) === hidden)) return current;
  const next = new Set(current);
  for (const key of keys) {
    if (hidden) next.add(key);
    else next.delete(key);
  }
  return next;
}

export function readHiddenKeys(trackKey: string | null): ReadonlySet<string> {
  if (!trackKey || typeof sessionStorage === 'undefined') return new Set();
  try {
    const raw = sessionStorage.getItem(STORAGE_PREFIX + trackKey);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string') : []);
  } catch {
    return new Set();
  }
}

export function writeHiddenKeys(trackKey: string | null, keys: ReadonlySet<string>): void {
  if (!trackKey || typeof sessionStorage === 'undefined') return;
  try {
    if (keys.size === 0) sessionStorage.removeItem(STORAGE_PREFIX + trackKey);
    else sessionStorage.setItem(STORAGE_PREFIX + trackKey, JSON.stringify([...keys]));
  } catch {
    // Storage full or blocked: hiding still works for this page.
  }
}
