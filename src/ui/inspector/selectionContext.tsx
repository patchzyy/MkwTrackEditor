import { createContext, useContext, type ReactNode } from 'react';
import type { KmpEntity } from '../../lib/kmp';

const SelectionContext = createContext<readonly KmpEntity[]>([]);

/** Every selected track record, so a property row can tell when they disagree. */
export function SelectionProvider({ entities, children }: { entities: readonly KmpEntity[]; children: ReactNode }) {
  return <SelectionContext.Provider value={entities}>{children}</SelectionContext.Provider>;
}

/** True when the records disagree on the value `read` picks out. */
export function valuesDiffer<T>(entities: readonly T[], read: (entity: T) => unknown): boolean {
  if (entities.length < 2) return false;
  const first = JSON.stringify(read(entities[0]));
  return entities.some((entity) => JSON.stringify(read(entity)) !== first);
}

/**
 * Returns a checker for "mixed" values among the selected records of the same kind as `entity`.
 * Edits apply to all of them (see `useKmpEditActions.patchSelectedEntity`), so a row shows the
 * primary's value and marks it mixed when the others differ.
 */
export function useMixed(entity: KmpEntity): (read: (entity: KmpEntity) => unknown) => boolean {
  const selected = useContext(SelectionContext);
  const peers = selected.filter((candidate) => candidate.section === entity.section);
  if (peers.length < 2) return () => false;
  return (read) => valuesDiffer(peers, read);
}
